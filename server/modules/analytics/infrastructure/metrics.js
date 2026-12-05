const logger = require('@config/logger.config');

/**
 * Analytics ingestion metrics. Labels are bounded enums (event/source/outcome);
 * no user, hotel or event ids.
 */
function metrics() {
  return require('@platform/metrics').getMetrics();
}

function recordLocationEvent(event, source, outcome) {
  try {
    metrics().analyticsLocationEvents.inc({
      event: String(event || 'unknown'),
      source: String(source || 'unknown'),
      outcome,
    });
  } catch (error) {
    logger.debug({ error: error.message }, 'Failed to record location event metric');
  }
}

function recordDirectionsClick(mode, source, outcome) {
  try {
    metrics().analyticsDirectionsClicks.inc({
      mode: String(mode || 'unknown'),
      source: String(source || 'unknown'),
      outcome,
    });
  } catch (error) {
    logger.debug({ error: error.message }, 'Failed to record directions click metric');
  }
}

module.exports = { recordDirectionsClick, recordLocationEvent };
