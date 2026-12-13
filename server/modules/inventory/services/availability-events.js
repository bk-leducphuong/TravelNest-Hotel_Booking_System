const logger = require('@platform/logging');
const { publish } = require('@platform/realtime/publisher');
const { NAMESPACES, rooms } = require('@platform/realtime/targets');

/**
 * Best-effort hint that a hotel's room availability changed.
 *
 * The payload intentionally carries no remaining-room counts for the public
 * namespace: guests refetch the authoritative availability endpoint, while
 * property consoles can also refetch their inventory view.
 *
 * @param {object} params
 * @param {string|number} params.hotelId
 * @param {Array<string|number>} [params.roomIds]
 * @param {Array<string>} [params.dates]
 * @param {string} [params.reason]
 */
async function publishAvailabilityChanged({ hotelId, roomIds, dates, reason }) {
  if (!hotelId) {
    return { published: false, reason: 'missing_target' };
  }

  const result = await publish({
    targets: [
      { namespace: NAMESPACES.PROPERTY, room: rooms.hotel(hotelId) },
      { namespace: NAMESPACES.PUBLIC, room: rooms.hotelPage(hotelId) },
    ],
    event: 'availability:changed',
    payload: {
      hotelId,
      roomIds: Array.isArray(roomIds) ? roomIds : null,
      dates: Array.isArray(dates) ? dates : null,
      reason: reason || null,
      changedAt: new Date().toISOString(),
    },
  });

  if (!result.published) {
    logger.warn(
      { hotelId, reason: result.reason, inventoryReason: reason },
      'Availability realtime hint dropped'
    );
  }

  return result;
}

/**
 * Schedule the hint for after the caller's transaction commits. Falls back to
 * publishing immediately when a transaction mock/connection does not expose
 * Sequelize's `afterCommit`.
 */
function publishAvailabilityChangedAfterCommit(transaction, event) {
  if (transaction && typeof transaction.afterCommit === 'function') {
    transaction.afterCommit(() => publishAvailabilityChanged(event));
    return;
  }
  return publishAvailabilityChanged(event);
}

module.exports = { publishAvailabilityChanged, publishAvailabilityChangedAfterCommit };
