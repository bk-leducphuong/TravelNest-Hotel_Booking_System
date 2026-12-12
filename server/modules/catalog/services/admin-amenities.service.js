const ApiError = require('@shared/ApiError');
const sequelize = require('@platform/database/connection');
const { auditService } = require('@platform/audit');
const hotelRepository = require('../repositories/hotel.repository');
const roomRepository = require('../repositories/room-admin.repository');

/**
 * Paginated amenity catalog for the back-office (used by the hotel/room
 * amenity pickers).
 */
async function listAmenities(filters = {}) {
  const page = Math.max(parseInt(filters.page, 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(filters.limit, 10) || 100, 1), 200);

  const result = await hotelRepository.findAmenitiesForAdmin({
    search: filters.search,
    category: filters.category,
    applicableTo: filters.applicableTo,
    limit,
    offset: (page - 1) * limit,
  });

  return { amenities: result.rows, page, limit, total: result.count };
}

/** The amenity ids assigned to a hotel. */
async function getHotelAmenities(hotelId) {
  const hotel = await hotelRepository.findByIdForAdmin(hotelId);

  if (!hotel) {
    throw new ApiError(404, 'HOTEL_NOT_FOUND', 'Hotel not found');
  }

  const amenityIds = await hotelRepository.findHotelAmenityIds(hotelId);
  return { hotelId, amenityIds };
}

/**
 * Replace the hotel's amenity assignments. Audited; runs in a transaction so a
 * failed bulk insert does not leave the hotel without amenities.
 */
async function setHotelAmenities(
  hotelId,
  { amenityIds = [] } = {},
  { actorUserId, requestId } = {}
) {
  const hotel = await hotelRepository.findByIdForAdmin(hotelId);

  if (!hotel) {
    throw new ApiError(404, 'HOTEL_NOT_FOUND', 'Hotel not found');
  }

  const before = await hotelRepository.findHotelAmenityIds(hotelId);

  await sequelize.transaction(async (transaction) => {
    await hotelRepository.setHotelAmenities(hotelId, amenityIds, { transaction });
  });

  await auditService.record({
    actorUserId,
    actorType: actorUserId ? 'user' : 'system',
    action: 'hotel.amenities_updated',
    entityType: 'hotel',
    entityId: hotelId,
    hotelId,
    before: { amenityIds: before },
    after: { amenityIds },
    requestId,
  });

  return { hotelId, amenityIds };
}

/** The amenity ids assigned to a room (scoped to the hotel). */
async function getRoomAmenities(hotelId, roomId) {
  const room = await roomRepository.findByIdAndHotelId(roomId, hotelId);

  if (!room) {
    throw new ApiError(404, 'ROOM_NOT_FOUND', 'Room not found');
  }

  const amenityIds = await hotelRepository.findRoomAmenityIds(roomId);
  return { hotelId, roomId, amenityIds };
}

/**
 * Replace a room's amenity assignments. Scoped to the hotel; audited and
 * transactional.
 */
async function setRoomAmenities(
  hotelId,
  roomId,
  { amenityIds = [] } = {},
  { actorUserId, requestId } = {}
) {
  const room = await roomRepository.findByIdAndHotelId(roomId, hotelId);

  if (!room) {
    throw new ApiError(404, 'ROOM_NOT_FOUND', 'Room not found');
  }

  const before = await hotelRepository.findRoomAmenityIds(roomId);

  await sequelize.transaction(async (transaction) => {
    await hotelRepository.setRoomAmenities(roomId, amenityIds, { transaction });
  });

  await auditService.record({
    actorUserId,
    actorType: actorUserId ? 'user' : 'system',
    action: 'room.amenities_updated',
    entityType: 'room',
    entityId: roomId,
    hotelId,
    before: { amenityIds: before },
    after: { amenityIds },
    requestId,
  });

  return { hotelId, roomId, amenityIds };
}

module.exports = {
  listAmenities,
  getHotelAmenities,
  setHotelAmenities,
  getRoomAmenities,
  setRoomAmenities,
};
