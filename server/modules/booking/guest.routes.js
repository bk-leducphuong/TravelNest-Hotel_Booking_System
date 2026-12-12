const express = require('express');
const { authenticate } = require('@platform/auth/auth.middleware');
const validate = require('@platform/http/validate.middleware');
const bookingSchema = require('./guest.schema');
const {
  getUserBookings,
  getReviewableBookings,
  createBooking,
  createBookingPaymentIntent,
  getBookingById,
  getBookingByCode,
  cancelBooking,
  cancellationQuote,
  cancellationStatus,
} = require('./booking.controller');
const router = express.Router();

// root route: /api/bookings
router.use(authenticate);

/**
 * POST /api/bookings
 * Create a pending-payment booking from an active hold.
 */
router.post('/', validate(bookingSchema.createBooking), createBooking);

/**
 * GET /api/bookings
 * Get all bookings for authenticated user
 */
router.get('/', validate(bookingSchema.getUserBookings), getUserBookings);

/**
 * GET /api/bookings/reviewable
 * Completed, unreviewed bookings the guest can still review.
 * Registered before `/:bookingId` so the literal path wins.
 */
router.get('/reviewable', validate(bookingSchema.getReviewableBookings), getReviewableBookings);

/**
 * GET /api/bookings/code/:bookingCode
 * Get booking by booking code
 */
router.get('/code/:bookingCode', validate(bookingSchema.getBookingByCode), getBookingByCode);

/**
 * POST /api/bookings/:bookingId/payment-intent
 * Create a Stripe PaymentIntent for a pending-payment booking.
 */
router.post(
  '/:bookingId/payment-intent',
  validate(bookingSchema.createBookingPaymentIntent),
  createBookingPaymentIntent
);

/**
 * GET /api/bookings/:bookingId
 * Get a specific booking by ID
 */
router.get(
  '/:bookingId/cancellation-quote',
  validate(bookingSchema.getBookingById),
  cancellationQuote
);
router.get('/:bookingId/refund', validate(bookingSchema.getBookingById), cancellationStatus);

router.get('/:bookingId', validate(bookingSchema.getBookingById), getBookingById);

/**
 * DELETE /api/bookings/:bookingId
 * Cancel a booking
 */
router.delete('/:bookingId', validate(bookingSchema.cancelBooking), cancelBooking);

module.exports = router;
