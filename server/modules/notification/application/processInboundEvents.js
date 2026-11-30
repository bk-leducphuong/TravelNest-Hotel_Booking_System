const logger = require('@config/logger.config');

const inboundEventRepository = require('../infrastructure/inbound-event.repository');
const { recordEvent } = require('../infrastructure/metrics');
const { handleDomainEvent } = require('../events/domain-handlers');

/**
 * Process durable local domain events (booking/review/payment facts recorded in
 * the owner's transaction). Lease + receipt keys make repeated runs and
 * multiple workers idempotent.
 */
async function processInboundEvents({ limit = 20, workerId = `worker-${process.pid}` } = {}) {
  const rows = await inboundEventRepository.claimBatch({ limit, workerId });
  const stats = { claimed: rows.length, processed: 0, skipped: 0, failed: 0 };

  for (const row of rows) {
    try {
      const result = await handleDomainEvent(row);
      await inboundEventRepository.complete(row.id, workerId);
      if (result.skipped) {
        stats.skipped += 1;
        recordEvent(`inbound-${row.event_type}`, 'skipped');
      } else {
        stats.processed += 1;
        recordEvent(`inbound-${row.event_type}`, 'processed');
      }
    } catch (error) {
      await inboundEventRepository.fail(row, { error, workerId });
      stats.failed += 1;
      recordEvent(`inbound-${row.event_type}`, 'failed');
      logger.warn(
        {
          eventKey: row.event_key,
          eventType: row.event_type,
          attempt: row.attempt_count,
          error: error.message,
        },
        'Notification inbound event processing failed'
      );
    }
  }

  return stats;
}

module.exports = { processInboundEvents };
