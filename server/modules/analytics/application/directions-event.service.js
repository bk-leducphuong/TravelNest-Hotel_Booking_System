const { v4: uuidv4 } = require('uuid');

const logger = require('@config/logger.config');
const { recordDirectionsClick } = require('../infrastructure/metrics');

const MODES = new Set(['walking', 'driving', 'transit']);
const SOURCES = new Set(['gps', 'ip', 'none']);

/**
 * Record a "directions clicked" event. Coordinates are intentionally not
 * included: the destination is derivable from the hotel id and we never log
 * the guest's origin. There is no storage table (by design): structured log
 * plus a Prometheus counter.
 */
async function publishDirectionsClick({
  hotelId,
  mode = 'walking',
  source = 'none',
  userId = null,
}) {
  if (!hotelId) return null;

  try {
    const eventId = uuidv4();
    const safeMode = MODES.has(mode) ? mode : 'walking';
    const safeSource = SOURCES.has(source) ? source : 'none';

    logger.info(
      { eventId, hotelId, mode: safeMode, source: safeSource, userId },
      'analytics.directions'
    );
    recordDirectionsClick(safeMode, safeSource, 'accepted');

    return { eventId };
  } catch (error) {
    recordDirectionsClick(mode, source, 'failed');
    logger.error(
      { err: error?.message, hotelId, mode, source },
      'Failed to record directions click'
    );
    return null;
  }
}

module.exports = { publishDirectionsClick };
