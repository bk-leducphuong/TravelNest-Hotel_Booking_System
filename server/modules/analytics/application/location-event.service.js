const { v4: uuidv4 } = require('uuid');

const logger = require('@config/logger.config');
const { recordLocationEvent } = require('../infrastructure/metrics');

const LOCATION_EVENTS = new Set([
  'permission_prompted',
  'granted',
  'denied',
  'error',
  'approximate_used',
  'approximate_unavailable',
]);

/**
 * Record a geolocation funnel event.
 *
 * The browser owns the permission prompt; this event lets the product measure
 * the drop-off between requesting a location, granting it, and falling back to
 * the network-level hint. Best-effort: returns null on failure. There is no
 * storage table for these events (by design): they are structured logs plus a
 * Prometheus counter.
 */
async function publishLocationEvent({
  event,
  source = 'browser',
  errorCode = null,
  userId = null,
}) {
  if (!LOCATION_EVENTS.has(event)) return null;

  try {
    const eventId = uuidv4();

    logger.info(
      { eventId, event, source, errorCode: errorCode || null, userId },
      'analytics.location'
    );
    recordLocationEvent(event, source, 'accepted');

    return { eventId };
  } catch (error) {
    recordLocationEvent(event, source, 'failed');
    logger.error(
      { err: error?.message, event, source },
      'Failed to record geolocation funnel event'
    );
    return null;
  }
}

module.exports = { publishLocationEvent, LOCATION_EVENTS };
