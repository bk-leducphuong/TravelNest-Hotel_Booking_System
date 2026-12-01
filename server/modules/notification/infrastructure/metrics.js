const logger = require('@config/logger.config');

/**
 * Notification metrics. Labels stay bounded (consumer/channel/outcome); no user
 * IDs, booking IDs, addresses or event IDs are used as labels.
 */
function metrics() {
  // Lazy to avoid pulling prom-client into scripts that only render templates.
  return require('@platform/metrics').getMetrics();
}

function recordEvent(consumer, outcome) {
  try {
    metrics().notificationEvents.inc({ consumer: String(consumer || 'unknown'), outcome });
  } catch (error) {
    logger.debug({ error: error.message }, 'Failed to record notification event metric');
  }
}

function recordDelivery(channel, status) {
  try {
    metrics().notificationDeliveries.inc({ channel: String(channel || 'unknown'), status });
  } catch (error) {
    logger.debug({ error: error.message }, 'Failed to record notification delivery metric');
  }
}

function setOutstanding(count) {
  try {
    metrics().notificationOutstanding.set(Number(count) || 0);
  } catch (error) {
    logger.debug({ error: error.message }, 'Failed to record notification outstanding metric');
  }
}

module.exports = { recordDelivery, recordEvent, setOutstanding };
