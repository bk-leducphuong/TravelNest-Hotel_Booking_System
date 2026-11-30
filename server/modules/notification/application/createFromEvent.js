const { sequelize } = require('@platform/database');
const logger = require('@config/logger.config');

const { NOTIFICATION_CHANNELS } = require('@constants/notifications');

const eventReceiptRepository = require('../infrastructure/event-receipt.repository');
const deliveryRepository = require('../infrastructure/delivery.repository');
const notificationRepository = require('../infrastructure/notification.repository');
const preferenceRepository = require('../infrastructure/preference.repository');
const { recordEvent: recordEventMetric } = require('../infrastructure/metrics');
const { getTemplateDefinition } = require('../domain/template-registry');
const { renderEmail, renderInApp, TemplateError } = require('../domain/render-template');
const { PermanentEventError } = require('../domain/errors');

function toJsDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Best-effort wake-up for the delivery worker. The DB row is the durable work item. */
function wakeDeliveryWorker() {
  try {
    require('../jobs').wakeDelivery();
  } catch (error) {
    logger.debug({ error: error.message }, 'Notification delivery worker not available to wake');
  }
}

/**
 * Create notification intent for a durable source event.
 *
 * One transaction inserts the event receipt, every inbox row and every delivery
 * row. The caller acknowledges the source event only after this resolves.
 *
 * @param {{consumerKey: string, eventId: string, eventType?: string, occurredAt?: string|Date}} event
 * @param {Array<{
 *   templateKey: string,
 *   recipient: {userId: string, email?: string, locale?: string},
 *   variables: object,
 *   deduplicationKey: string,
 *   relatedEntityType?: string,
 *   relatedEntityId?: string,
 *   senderId?: string,
 *   expiresAt?: string|Date
 * }>} intents
 */
async function createFromEvent(event, intents) {
  if (!event?.eventId) {
    throw new PermanentEventError('Notification event has no eventId');
  }
  if (!Array.isArray(intents) || intents.length === 0) {
    throw new PermanentEventError('Notification event produced no intents');
  }

  let result;
  try {
    result = await sequelize.transaction(async (transaction) => {
      const claim = await eventReceiptRepository.claim({
        consumerKey: event.consumerKey,
        sourceEventId: event.eventId,
        eventType: event.eventType,
        occurredAt: event.occurredAt,
        transaction,
      });

      if (!claim.created) {
        return { duplicate: true, notifications: [], deliveryCount: 0 };
      }

      const notifications = [];
      let deliveryCount = 0;

      for (const intent of intents) {
        const definition = getTemplateDefinition(intent.templateKey);
        if (!definition) {
          throw new PermanentEventError(`Unknown template ${intent.templateKey}`);
        }
        if (!intent.recipient?.userId) {
          throw new PermanentEventError(
            `Template ${intent.templateKey} has no resolvable recipient`
          );
        }

        const locale = intent.recipient.locale || 'en';
        const rendered = renderInApp(intent.templateKey, {
          locale,
          variables: intent.variables,
          timeZone: intent.timeZone,
        });

        const created = await notificationRepository.createIfAbsent(
          {
            receiver_id: intent.recipient.userId,
            sender_id: intent.senderId || null,
            notification_type: rendered.notificationType,
            category: rendered.category,
            priority: rendered.priority,
            title: rendered.title,
            message: rendered.message,
            metadata: {
              ...rendered.metadata,
              eventId: event.eventId,
              templateKey: rendered.templateKey,
            },
            related_entity_type: intent.relatedEntityType || null,
            related_entity_id: intent.relatedEntityId || null,
            action_url: rendered.actionUrl,
            action_label: rendered.actionLabel,
            template_key: rendered.templateKey,
            template_version: rendered.templateVersion,
            locale: rendered.locale,
            deduplication_key: `${intent.deduplicationKey}:in_app`,
            expires_at: toJsDate(intent.expiresAt),
          },
          { transaction, transactional: true }
        );

        const notification = created.notification;
        const notificationCreated = created.created;

        if (created.created) {
          const [delivery] = await deliveryRepository.createMany(
            [
              {
                delivery_key: `${intent.deduplicationKey}:in_app`,
                notification_id: notification.id,
                recipient_id: intent.recipient.userId,
                channel: NOTIFICATION_CHANNELS.IN_APP,
                template_key: rendered.templateKey,
                template_version: rendered.templateVersion,
                locale: rendered.locale,
                status: 'pending',
                available_at: new Date(),
                payload: { notificationId: notification.id },
              },
            ],
            { transaction }
          );
          if (delivery) deliveryCount += 1;
        }

        notifications.push(notification);

        if (
          definition.channels.includes('email') &&
          notificationCreated &&
          intent.recipient.email
        ) {
          const emailAllowed = await preferenceRepository.shouldSendEmail({
            userId: intent.recipient.userId,
            templateKey: intent.templateKey,
            definition,
            transaction,
          });

          if (emailAllowed) {
            const email = renderEmail(intent.templateKey, { locale, variables: intent.variables });
            const deliveries = await deliveryRepository.createMany(
              [
                {
                  delivery_key: `${intent.emailDeduplicationKey || intent.deduplicationKey}:email`,
                  notification_id: notification.id,
                  recipient_id: intent.recipient.userId,
                  recipient_address: intent.recipient.email,
                  channel: NOTIFICATION_CHANNELS.EMAIL,
                  template_key: email.templateKey,
                  template_version: email.templateVersion,
                  locale: email.locale,
                  status: 'pending',
                  available_at: new Date(),
                  payload: { subject: email.subject, html: email.html, text: email.text },
                },
              ],
              { transaction }
            );
            deliveryCount += deliveries.length;
          }
        }
      }

      return { duplicate: false, notifications, deliveryCount };
    });
  } catch (error) {
    recordEventMetric(event.consumerKey, 'rejected');
    throw error;
  }

  recordEventMetric(event.consumerKey, result.duplicate ? 'duplicate' : 'created');

  if (!result.duplicate && result.deliveryCount > 0) {
    wakeDeliveryWorker();
  }

  return result;
}

module.exports = {
  PermanentEventError,
  TemplateError,
  createFromEvent,
  wakeDeliveryWorker,
};
