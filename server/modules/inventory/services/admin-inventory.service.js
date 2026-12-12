const ApiError = require('@shared/ApiError');
const catalog = require('@modules/catalog');
const inventoryRepository = require('../repositories/inventory-admin.repository');
const { resolveDateRange } = require('../rules/inventory-rules');
const { num, round2 } = require('./format');

/**
 * Occupancy / performance summary for a hotel over a range.
 */
async function getHotelOccupancy(hotelId, range = {}) {
  const { startDate, endDate } = resolveDateRange(range);

  const raw = await inventoryRepository.getHotelOccupancy(hotelId, startDate, endDate);

  const totalRooms = num(raw.totalRooms);
  const bookedRooms = num(raw.bookedRooms);
  const heldRooms = num(raw.heldRooms);

  return {
    hotelId,
    startDate,
    endDate,
    totalRooms,
    bookedRooms,
    heldRooms,
    availableRooms: num(raw.availableRooms),
    unavailableRooms: Math.max(0, totalRooms - bookedRooms - heldRooms - num(raw.availableRooms)),
    avgPrice: round2(num(raw.avgPrice)),
    occupancyRate: totalRooms > 0 ? round2((bookedRooms / totalRooms) * 100) : 0,
    dayCount: num(raw.dayCount),
    roomCount: num(raw.roomCount),
  };
}

/**
 * Raw per-day inventory for a room over a range (calendar cells).
 */
async function getRoomInventory(roomId, range = {}) {
  const room = await catalog.getRoomById(roomId);

  if (!room) {
    throw new ApiError(404, 'ROOM_NOT_FOUND', 'Room not found');
  }

  const { startDate, endDate } = resolveDateRange(range);
  const rows = await inventoryRepository.findByRoomAndRange(roomId, startDate, endDate);

  return {
    roomId,
    roomName: room.room_name,
    hotelId: room.hotel_id,
    startDate,
    endDate,
    days: rows.map((row) => ({
      date: row.date,
      totalRooms: row.total_rooms,
      bookedRooms: row.booked_rooms,
      heldRooms: row.held_rooms,
      availableRooms:
        row.status === 'open' && room.status === 'active'
          ? Math.max(0, row.total_rooms - row.booked_rooms - row.held_rooms)
          : 0,
      status: row.status,
      pricePerNight: num(row.price_per_night),
      currency: row.currency,
    })),
  };
}

/**
 * Rooms for a hotel plus an aggregated inventory summary per room for the
 * requested range. This is the "availability list" the admin calendar loads.
 */
async function listRoomInventory(hotelId, range = {}) {
  const { startDate, endDate } = resolveDateRange(range);

  const [rooms, summaries] = await Promise.all([
    catalog.getRoomsForHotel(hotelId),
    inventoryRepository.getRoomSummaries(hotelId, startDate, endDate),
  ]);

  const summaryByRoom = new Map(
    summaries.map((summary) => [
      summary.room_id,
      {
        totalRooms: num(summary.totalRooms),
        bookedRooms: num(summary.bookedRooms),
        heldRooms: num(summary.heldRooms),
        availableRooms: num(summary.availableRooms),
        avgPrice: round2(num(summary.avgPrice)),
        minPrice: round2(num(summary.minPrice)),
        maxPrice: round2(num(summary.maxPrice)),
        dayCount: num(summary.dayCount),
      },
    ])
  );

  return {
    hotelId,
    startDate,
    endDate,
    rooms: rooms.map((room) => ({
      roomId: room.id,
      roomName: room.room_name,
      roomType: room.room_type,
      roomStatus: room.status,
      quantity: room.quantity,
      hasInventory: summaryByRoom.has(room.id),
      inventory: summaryByRoom.get(room.id) || null,
    })),
  };
}

module.exports = { getHotelOccupancy, getRoomInventory, listRoomInventory };
