const adminRoutes = require('./admin.routes');
const roomInventoryRepository = require('./repositories/room_inventory.repository');
const { reserveRooms } = require('./services/reserveRooms');
const { releaseRooms } = require('./services/releaseRooms');
const { checkAvailability } = require('./services/checkAvailability');
const { getInventoryDetails } = require('./services/getInventoryDetails');
const { checkAvailabilityForHold } = require('./services/checkAvailabilityForHold');
const { holdRooms } = require('./services/holdRooms');
const { releaseHoldRooms } = require('./services/releaseHoldRooms');
const {
  publishAvailabilityChanged,
  publishAvailabilityChangedAfterCommit,
} = require('./services/availability-events');

/**
 * Read raw inventory rows for rooms over a date range (used by pricing).
 */
async function getInventoryForDateRange(roomIds, startDate, endDate) {
  return await roomInventoryRepository.findByRoomsAndDateRange(roomIds, startDate, endDate);
}

/** Bulk-create inventory rows (used by partner onboarding). */
async function createRoomInventories(entries, options = {}) {
  return await roomInventoryRepository.bulkCreate(entries, options);
}

/**
 * Inventory module - public interface.
 *
 * Owns room inventory: reservation/release, held-room bookkeeping and
 * availability. Other modules and the legacy services call it through here,
 * never its repositories directly.
 */
module.exports = {
  adminRoutes,
  reserveRooms,
  releaseRooms,
  checkAvailability,
  getInventoryDetails,
  checkAvailabilityForHold,
  holdRooms,
  releaseHoldRooms,
  publishAvailabilityChanged,
  publishAvailabilityChangedAfterCommit,
  getInventoryForDateRange,
  createRoomInventories,
};
