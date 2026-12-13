const bookingRepository = require('./repositories/booking.repository');
const holdService = require('./services/hold.service');
const { generateBookingCode } = require('./rules/booking-code');

const adminRoutes = require('./admin.routes');
const guestRoutes = require('./guest.routes');
const holdRoutes = require('./hold.routes');
const jobs = require('./jobs');
const { getUserBookings } = require('./services/getUserBookings');
const { getBookingById, getBookingByCode } = require('./services/booking-details.service');

const { cancelBooking } = require('./services/cancelBooking');
const { createBookingFromHold } = require('./services/createBookingFromHold');
const { previewPromotion } = require('./services/previewPromotion');
const { createPaymentIntentForBooking } = require('./services/createPaymentIntentForBooking');
const { expirePendingBookings } = require('./services/expiry/expirePendingBookings');
const { publishBookingCreated } = require('./services/booking-events');

/**
 * Booking module - public interface.
 *
 * Other modules may only use the use-cases exported here. They must never
 * import Booking's models or repositories directly. This keeps the boundary
 * intact now and makes extracting Booking into its own service mechanical.
 */

/**
 * Resolve a completed booking that a user wants to review.
 * @returns {Promise<object|null>}
 */
async function getCompletedBookingForReview({ bookingCode, buyerId, hotelId }) {
  return await bookingRepository.findCompletedByCodeAndBuyer({
    bookingCode,
    buyerId,
    hotelId,
  });
}

// --- Persistence API used by the payment module (booking owns these tables) ---

async function getBookingsByCode(bookingCode, options = {}) {
  return await bookingRepository.findAllByBookingCode(bookingCode, options);
}

async function findBookingByCode(bookingCode, options = {}) {
  return await bookingRepository.findByBookingCode(bookingCode, options);
}

async function createBooking(bookingData, options = {}) {
  return await bookingRepository.create(bookingData, options);
}

async function updateBookingsByCode(bookingCode, updateData, options = {}) {
  return await bookingRepository.updateByBookingCode(bookingCode, updateData, options);
}

module.exports = {
  adminRoutes,
  guestRoutes,
  holdRoutes,
  getCompletedBookingForReview,

  // Persistence API for cross-module callers (payment).
  getBookingsByCode,
  getBookingForPayment: (id, options) => bookingRepository.findById(id, options),
  updateBookingForPayment: (id, data, options) => bookingRepository.update(id, data, options),
  findBookingByCode,
  createBooking,
  updateBookingsByCode,

  // Hold lifecycle (booking owns holds); used by the hold controller/worker and
  // payment's createPaymentIntent.
  hold: holdService,

  // Guest channel (migrated out of services/booking.service.js).
  getUserBookings,
  getBookingById,
  getBookingByCode,
  cancelBooking,
  createBookingFromHold,
  previewPromotion,
  createPaymentIntentForBooking,

  // Realtime hint for property consoles (best-effort; notifications are durable).
  publishBookingCreated,

  // Background expiry (worker entrypoint).
  expirePendingBookings,

  // Background jobs (queues + worker factories) owned by booking.
  jobs,

  // Domain helpers other contexts may need (payment generates booking codes).
  generateBookingCode,
};
