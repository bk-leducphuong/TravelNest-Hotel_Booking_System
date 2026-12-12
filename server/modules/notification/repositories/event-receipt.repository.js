const { notification_event_receipts: Receipt } = require('@platform/database');

/**
 * Durable ingestion receipt. The unique `(consumer_key, source_event_id)`
 * constraint is the idempotency boundary: receipt insertion and notification
 * creation share one transaction.
 */
async function claim({ consumerKey, sourceEventId, eventType, occurredAt, transaction }) {
  try {
    const receipt = await Receipt.create(
      {
        consumer_key: consumerKey,
        source_event_id: sourceEventId,
        event_type: eventType || null,
        occurred_at: occurredAt ? new Date(occurredAt) : null,
      },
      { transaction }
    );
    return { receipt, created: true };
  } catch (error) {
    if (error.name !== 'SequelizeUniqueConstraintError') throw error;
    const receipt = await Receipt.findOne({
      where: { consumer_key: consumerKey, source_event_id: sourceEventId },
      transaction,
    });
    return { receipt, created: false };
  }
}

async function has({ consumerKey, sourceEventId, transaction }) {
  const receipt = await Receipt.findOne({
    where: { consumer_key: consumerKey, source_event_id: sourceEventId },
    attributes: ['id'],
    transaction,
  });
  return Boolean(receipt);
}

module.exports = { claim, has };
