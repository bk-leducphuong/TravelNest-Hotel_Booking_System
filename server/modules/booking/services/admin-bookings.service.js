const ApiError = require('@shared/ApiError');
const { Op } = require('sequelize');
const bookingRepository = require('../repositories/booking-admin.repository');

/**
 * Paginated booking list for a hotel.
 */
async function listBookings(filters = {}) {
  const result = await bookingRepository.findForHotel(filters);

  return {
    bookings: result.rows,
    page: Math.max(parseInt(filters.page, 10) || 1, 1),
    limit: Math.min(Math.max(parseInt(filters.limit, 10) || 20, 1), 100),
    total: result.count,
  };
}

async function getBooking(bookingId) {
  const booking = await bookingRepository.findByIdWithRelations(bookingId);

  if (!booking) {
    throw new ApiError(404, 'BOOKING_NOT_FOUND', 'Booking not found');
  }

  return booking;
}

/**
 * Booking status breakdown plus today's arrivals/departures for a hotel.
 */
async function getBookingStats(hotelId) {
  const rows = await bookingRepository.getStatusCounts(hotelId);

  const byStatus = {};
  let total = 0;

  for (const row of rows) {
    const count = parseInt(row.count, 10) || 0;
    byStatus[row.status] = count;
    total += count;
  }

  const today = new Date().toISOString().slice(0, 10);

  const [arrivalsToday, departuresToday] = await Promise.all([
    bookingRepository.countWhere(hotelId, {
      status: { [Op.in]: ['confirmed', 'checked_in'] },
      check_in_date: today,
    }),
    bookingRepository.countWhere(hotelId, {
      status: { [Op.in]: ['checked_in', 'completed'] },
      check_out_date: today,
    }),
  ]);

  return {
    hotelId,
    total,
    byStatus,
    arrivalsToday,
    departuresToday,
  };
}

/**
 * Bookings created per day for a hotel, over the last `days` days. Missing days
 * are filled with zero so the chart axis is continuous.
 */
async function getBookingTrend(hotelId, { days = 14 } = {}) {
  const safeDays = Math.min(Math.max(parseInt(days, 10) || 14, 1), 90);

  const rows = await bookingRepository.getDailyCounts(hotelId, { days: safeDays });
  const countsByDate = new Map(rows.map((row) => [String(row.date), parseInt(row.count, 10) || 0]));

  const points = [];
  const cursor = new Date();
  cursor.setUTCHours(0, 0, 0, 0);
  cursor.setUTCDate(cursor.getUTCDate() - (safeDays - 1));

  for (let i = 0; i < safeDays; i += 1) {
    const date = cursor.toISOString().slice(0, 10);
    points.push({ date, count: countsByDate.get(date) ?? 0 });
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  return { hotelId, days: safeDays, points };
}

/**
 * Front-desk board for a single day: arrivals, departures and in-house.
 * Defaults to today (UTC) when no date is given.
 */
async function getReservationBoard(hotelId, { date } = {}) {
  const day = date || new Date().toISOString().slice(0, 10);
  const { arrivals, departures, inHouse } = await bookingRepository.findBoard({
    hotelId,
    date: day,
  });

  return { hotelId, date: day, arrivals, departures, inHouse };
}

/**
 * Bookings overlapping a date range, for the reservations calendar grid.
 */
async function getReservationCalendar(hotelId, { startDate, endDate } = {}) {
  if (!startDate || !endDate) {
    throw new ApiError(400, 'DATE_RANGE_REQUIRED', 'startDate and endDate are required');
  }

  const bookings = await bookingRepository.findCalendar({ hotelId, startDate, endDate });
  return { hotelId, startDate, endDate, bookings };
}

module.exports = {
  listBookings,
  getBooking,
  getBookingStats,
  getBookingTrend,
  getReservationBoard,
  getReservationCalendar,
};
