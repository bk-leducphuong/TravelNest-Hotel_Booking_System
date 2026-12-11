const logger = require('@config/logger.config');
const { publish: publishRealtime } = require('@platform/realtime/publisher');

const { NOTIFICATION_CHANNELS } = require('@constants/notifications');

const deliveryRepository = require('../infrastructure/delivery.repository');
const notificationRepository = require('../infrastructure/notification.repository');
const { sendEmail } = require('../infrastructure/email-adapter');
const { resolveSocketTargets } = require('../infrastructure/recipient-lookups');
const { recordDelivery, setOutstanding } = require('../infrastructure/metrics');

const publicFields = notificationRepository.publicFields;

function isDeliveryEnabled() {
  return String(process.env.NOTIFICATION_DELIVERY_ENABLED || 'true').toLowerCase() !== 'false';
}

async function dispatchRealtime(row) {
  const notification = await notificationRepository.findById(row.notification_id, {
    includeAssociations: false,
  });

  // A deleted notification has no inbox content left to announce.
  if (!notification) return { skipped: true };

  const targets = row.recipient_id ? await resolveSocketTargets(row.recipient_id) : [];
  if (!targets.length) return { skipped: true };

  const unreadCount = row.recipient_id
    ? await notificationRepository.countUnreadByUserId(row.recipient_id)
    : 0;

  const notificationPayload = publicFields(notification);
  const meta = {
    eventId: `notification-dispatch-${row.id}`,
    correlationId: row.notification_id,
    idempotencyKey: row.id,
  };

  const notificationResult = await publishRealtime({
    targets,
    event: 'notification:new',
    payload: notificationPayload,
    meta,
  });

  // Broker acceptance is the completion boundary. A no-op publish must never
  // mark the row completed; the inbox is durable, the socket hint is not.
  if (!notificationResult.published) {
    throw new Error('Realtime notification dispatch was not accepted by the publisher');
  }

  const unreadResult = await publishRealtime({
    targets,
    event: 'notifications:unreadCountUpdate',
    payload: { count: unreadCount },
    meta: { ...meta, eventId: `notification-unread-${row.id}` },
  });

  if (!unreadResult.published) {
    throw new Error('Realtime unread-count dispatch was not accepted by the publisher');
  }

  await notificationRepository.markAsSentById(row.notification_id);
  return { accepted: true };
}

async function dispatchEmail(row) {
  const payload = row.payload || {};
  await sendEmail({
    to: row.recipient_address,
    subject: payload.subject,
    html: payload.html,
    text: payload.text,
    deliveryKey: row.delivery_key,
  });
}

/**
 * Deliver one claimed batch. Each channel is independent: an email failure does
 * not recreate or cancel an already accepted realtime delivery.
 */
async function deliverPending({ limit = 20, workerId = `worker-${process.pid}` } = {}) {
  if (!isDeliveryEnabled()) {
    return { disabled: true, claimed: 0, completed: 0, failed: 0, dead: 0 };
  }

  const rows = await deliveryRepository.claimBatch({ limit, workerId });
  const stats = { claimed: rows.length, completed: 0, failed: 0, dead: 0 };

  await Promise.all(
    rows.map(async (row) => {
      try {
        if (row.channel === NOTIFICATION_CHANNELS.IN_APP) {
          await dispatchRealtime(row);
        } else if (row.channel === NOTIFICATION_CHANNELS.EMAIL) {
          await dispatchEmail(row);
        } else {
          throw new Error(`Unknown notification channel: ${row.channel}`);
        }

        const completed = await deliveryRepository.complete(row.id, { workerId });
        if (completed) {
          stats.completed += 1;
          recordDelivery(row.channel, 'completed');
        }
      } catch (error) {
        const outcome = await deliveryRepository.fail(row, { error, workerId });
        if (outcome.dead) stats.dead += 1;
        else stats.failed += 1;
        recordDelivery(row.channel, outcome.dead ? 'dead' : 'failed');

        logger.warn(
          {
            deliveryId: row.id,
            channel: row.channel,
            attempt: row.attempt_count,
            dead: outcome.dead,
            error: error.message,
          },
          'Notification delivery attempt failed'
        );
      }
    })
  );

  try {
    setOutstanding(await deliveryRepository.countOutstanding());
  } catch (error) {
    // Metrics must never fail delivery processing.
  }

  return stats;
}

module.exports = { deliverPending, dispatchEmail, dispatchRealtime, isDeliveryEnabled };
