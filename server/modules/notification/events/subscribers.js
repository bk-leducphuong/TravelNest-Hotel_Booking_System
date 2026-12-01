const { subscribe, DOMAIN_EVENTS } = require('@platform/events');
const logger = require('@config/logger.config');

const inboundEventRepository = require('../infrastructure/inbound-event.repository');

let registered = false;

/**
 * Durable handoff for events whose owner already has a transactional outbox.
 *
 * The payment refund outbox retries publication until every listener succeeds,
 * so a failure here leaves the source event pending instead of losing the
 * notification. Terminal refund failures only are published by the owner.
 */
async function handleRefundFailed(payload = {}) {
  if (!payload.refundId) return true;

  await inboundEventRepository.record(
    `refund-failed-${payload.refundId}`,
    'payment.refund_failed',
    {
      refundId: payload.refundId,
      bookingId: payload.bookingId,
      hotelId: payload.hotelId,
      buyerId: payload.buyerId,
      amount: payload.amount,
      currency: payload.currency,
      reason: payload.reason || payload.failureMessage,
    }
  );

  logger.info({ refundId: payload.refundId }, 'Refund failure queued for notification');
  return true;
}

function registerNotificationSubscribers() {
  if (registered) return;
  registered = true;

  subscribe(DOMAIN_EVENTS.PAYMENT_REFUND_FAILED, handleRefundFailed);
  logger.info('Notification module event subscribers registered');
}

module.exports = { handleRefundFailed, registerNotificationSubscribers };
