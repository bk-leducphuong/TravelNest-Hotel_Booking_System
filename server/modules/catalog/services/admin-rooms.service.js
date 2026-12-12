const ApiError = require('@shared/ApiError');
const { auditService } = require('@platform/audit');
const hotelRepository = require('../repositories/hotel.repository');
const roomRepository = require('../repositories/room-admin.repository');

/**
 * Rooms for a hotel (back-office). Includes inactive rooms so the owner can see
 * soft-deleted ones; the UI surfaces `status`.
 */
async function listRooms(hotelId) {
  const hotel = await hotelRepository.findByIdForAdmin(hotelId);

  if (!hotel) {
    throw new ApiError(404, 'HOTEL_NOT_FOUND', 'Hotel not found');
  }

  const rooms = await roomRepository.findByHotelId(hotelId);
  return { rooms };
}

/**
 * Create a room for a hotel. Audited.
 */
async function createRoom(hotelId, payload = {}, { actorUserId, requestId } = {}) {
  const hotel = await hotelRepository.findByIdForAdmin(hotelId);

  if (!hotel) {
    throw new ApiError(404, 'HOTEL_NOT_FOUND', 'Hotel not found');
  }

  const room = await roomRepository.create({
    hotelId,
    roomName: payload.roomName,
    roomType: payload.roomType,
    bedType: payload.bedType,
    maxGuests: payload.maxGuests,
    quantity: payload.quantity,
    roomSize: payload.roomSize,
    status: payload.status,
  });

  await auditService.record({
    actorUserId,
    actorType: actorUserId ? 'user' : 'system',
    action: 'room.created',
    entityType: 'room',
    entityId: room.id,
    hotelId,
    after: room.toJSON ? room.toJSON() : room,
    requestId,
  });

  return { room };
}

/** Input field -> rooms column. Only these are editable through the back-office. */
const EDITABLE_FIELDS = {
  roomName: 'room_name',
  roomType: 'room_type',
  bedType: 'bed_type',
  maxGuests: 'max_guests',
  quantity: 'quantity',
  roomSize: 'room_size',
  status: 'status',
};

/**
 * Update a room's editable fields. Scoped to the hotel. Audited.
 */
async function updateRoom(hotelId, roomId, payload = {}, { actorUserId, requestId } = {}) {
  const existing = await roomRepository.findByIdAndHotelId(roomId, hotelId);

  if (!existing) {
    throw new ApiError(404, 'ROOM_NOT_FOUND', 'Room not found');
  }

  const values = {};
  for (const [input, column] of Object.entries(EDITABLE_FIELDS)) {
    if (payload[input] !== undefined) {
      values[column] = payload[input];
    }
  }

  if (Object.keys(values).length === 0) {
    throw new ApiError(
      400,
      'NO_ROOM_CHANGES',
      `No editable fields provided (${Object.keys(EDITABLE_FIELDS).join(', ')})`
    );
  }

  await roomRepository.update(roomId, values);

  await auditService.record({
    actorUserId,
    actorType: actorUserId ? 'user' : 'system',
    action: 'room.updated',
    entityType: 'room',
    entityId: roomId,
    hotelId,
    before: existing.toJSON ? existing.toJSON() : existing,
    after: values,
    requestId,
  });

  const room = await roomRepository.findByIdAndHotelId(roomId, hotelId);
  return { room };
}

/**
 * Soft-delete a room (mark inactive). Rooms are referenced by inventory and
 * booking rows, so we never hard-delete. Scoped to the hotel. Audited.
 */
async function deleteRoom(hotelId, roomId, { actorUserId, requestId } = {}) {
  const existing = await roomRepository.findByIdAndHotelId(roomId, hotelId);

  if (!existing) {
    throw new ApiError(404, 'ROOM_NOT_FOUND', 'Room not found');
  }

  await roomRepository.deactivate(roomId);

  await auditService.record({
    actorUserId,
    actorType: actorUserId ? 'user' : 'system',
    action: 'room.deleted',
    entityType: 'room',
    entityId: roomId,
    hotelId,
    before: existing.toJSON ? existing.toJSON() : existing,
    after: { status: 'inactive' },
    requestId,
  });

  return { roomId, hotelId };
}

module.exports = { listRooms, createRoom, updateRoom, EDITABLE_FIELDS, deleteRoom };
