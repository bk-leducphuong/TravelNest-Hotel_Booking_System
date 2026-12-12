const webhookEventLogRepository = require('../repositories/webhook_event_log.repository');

/**
 * Webhook event log facade used by the Stripe webhook edge (idempotency +
 * audit trail) and re-exported by the payment module's public interface.
 */
module.exports = {
  claim: (event) => webhookEventLogRepository.claim(event),
  findByEventId: (eventId) => webhookEventLogRepository.findByEventId(eventId),
  create: (data) => webhookEventLogRepository.create(data),
  updateStatus: (eventId, status, errorMessage) =>
    webhookEventLogRepository.updateStatus(eventId, status, errorMessage),
};
