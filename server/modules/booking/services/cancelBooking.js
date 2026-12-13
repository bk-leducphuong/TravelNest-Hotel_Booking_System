const ApiError = require('@shared/ApiError');
const sequelize = require('@platform/database/connection');
const inventory = require('@modules/inventory');
const promotionModule = require('@modules/promotion');
const bookings = require('../repositories/booking.repository');
const { paymentModule } = require('../adapters/payment.client');
const { assertTransition, requiresInventoryRelease } = require('../rules/booking-status');
const { cancellationContext, calculateQuote } = require('./cancellationQuote');

/** Booking lock serializes guest/admin cancellation with payment confirmation and expiry. */
const DEADLOCK_RETRY_LIMIT = 3;

function isRetryableTransactionError(error) {
  const code = error?.original?.code;
  return (
    code === 'ER_LOCK_DEADLOCK' ||
    code === 'ER_LOCK_WAIT_TIMEOUT' ||
    error?.original?.errno === 1213 ||
    error?.original?.errno === 1205
  );
}

function retryDelayMs() {
  return 50 + Math.floor(Math.random() * 150);
}

async function cancelBooking(bookingId, userId, options = {}) {
  let attempt = 0;
  for (;;) {
    attempt += 1;
    try {
      const result = await sequelize.transaction((transaction) =>
        cancelBookingInTransaction(bookingId, userId, options, transaction)
      );
      return { ...result, transactionAttempts: attempt };
    } catch (error) {
      // A deadlock/lock-wait rolls the transaction back completely. Retrying is
      // safe and keeps one intended cancellation from surfacing as a 500 under
      // concurrent cancellations that share a hotel balance.
      if (attempt >= DEADLOCK_RETRY_LIMIT || !isRetryableTransactionError(error)) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs()));
    }
  }
}

async function cancelBookingInTransaction(
  bookingId,
  userId,
  { quoteId, admin = false, reason, refundAmount, actorUserId = userId, requestId } = {},
  transaction
) {
  const booking = await cancellationContext(bookingId, userId, transaction);
  if (booking.status === 'cancelled') {
    if (!booking.cancellation_decision)
      throw new ApiError(409, 'BOOKING_ALREADY_CANCELLED', 'Booking is already cancelled');
    const decision = booking.cancellation_decision;
    const refund = decision.refundId
      ? await paymentModule().getCancellationRefund(decision.refundId, { transaction })
      : null;
    return {
      bookingId,
      bookingCode: booking.booking_code,
      status: 'cancelled',
      refundProcessed: false,
      refund,
      cancellationPolicy: decision.quote,
      decision,
      idempotentReplay: true,
    };
  }
  assertTransition(booking.status, 'cancelled');
  const { quote, policy, payment, remaining } = await calculateQuote(booking, transaction);
  const issued = booking.cancellation_quote;
  if (
    !admin &&
    (!quoteId ||
      issued?.quoteId !== quoteId ||
      !Number.isFinite(Date.parse(issued.expiresAt)) ||
      Date.parse(issued.expiresAt) <= Date.now() ||
      ['refundAmount', 'currency', 'eligibility', 'reason', 'amountPaid'].some(
        (key) => issued[key] !== quote[key]
      ))
  ) {
    throw new ApiError(
      409,
      'CANCELLATION_QUOTE_EXPIRED',
      'Please review a fresh cancellation quote'
    );
  }
  if (admin) {
    refundAmount = refundAmount === undefined || refundAmount === null ? remaining : refundAmount;
    quote.refundAmount = refundAmount;
    quote.eligibility = refundAmount > 0 ? 'eligible' : 'ineligible';
    quote.reason = 'admin_override';
    quote.cancellationFee = Math.max(0, quote.amountPaid - refundAmount);
  }
  if (
    admin &&
    quote.refundAmount > 0 &&
    (!payment?.stripe_charge_id || payment.currency.toUpperCase() !== 'USD')
  ) {
    quote.refundAmount = 0;
    quote.eligibility = 'manual_review';
    quote.reason = 'provider_data_requires_review';
  }
  const refund =
    quote.refundAmount > 0
      ? await paymentModule().createCancellationRefund(
          payment,
          {
            amount: quote.refundAmount,
            reason: admin ? 'hotel_cancelled' : policy.reason,
            key: `booking-cancellation-${bookingId}`,
            source: admin ? 'admin_cancellation' : 'guest_cancellation',
            actorUserId,
            quote,
          },
          { transaction }
        )
      : quote.eligibility === 'manual_review'
        ? await paymentModule().recordCancellationReview(payment, quote, { transaction })
        : null;
  const decision = {
    quoteId: issued?.quoteId || null,
    quote,
    refundId: refund?.refundId || null,
    approvedRefundAmount: quote.eligibility === 'manual_review' ? 0 : refund?.amount || 0,
    outcome:
      quote.eligibility === 'manual_review'
        ? 'manual_review'
        : refund
          ? 'refund_required'
          : 'no_refund',
    actorUserId,
    reason: reason || quote.reason,
    decidedAt: new Date().toISOString(),
    requestId: requestId || null,
  };
  const [updated] = await bookings.update(
    bookingId,
    { status: 'cancelled', cancelled_at: new Date(), cancellation_decision: decision },
    { transaction, where: { id: bookingId, status: booking.status } }
  );
  if (updated !== 1) throw new ApiError(409, 'BOOKING_STATUS_CHANGED', 'Booking status changed');
  if (requiresInventoryRelease(booking.status)) {
    const rooms = booking.bookingRooms?.length
      ? booking.bookingRooms.map((room) => ({
          room_id: room.room_id,
          roomQuantity: room.quantity,
        }))
      : booking.room_id
        ? [{ room_id: booking.room_id, roomQuantity: booking.quantity || 1 }]
        : [];
    if (rooms.length)
      await inventory.releaseRooms(
        {
          bookedRooms: rooms,
          checkInDate: booking.check_in_date,
          checkOutDate: booking.check_out_date,
        },
        { transaction }
      );
    if (rooms.length) {
      inventory.publishAvailabilityChangedAfterCommit(transaction, {
        hotelId: booking.hotel_id,
        roomIds: rooms.map((room) => room.room_id),
        dates: [booking.check_in_date, booking.check_out_date],
        reason: 'booking_cancelled',
      });
    }
  }
  await promotionModule.releasePromotionInTransaction(bookingId, {
    reason: 'booking_cancelled',
    transaction,
  });
  await paymentModule().recordCancellationEvent(
    { bookingId, hotelId: booking.hotel_id, buyerId: userId, decision },
    { transaction }
  );
  // Durable notification fact recorded in the same transaction as the
  // cancellation. The worker consumes it after commit.
  const notificationModule = require('@modules/notification');
  await notificationModule.recordDomainEvent(
    `booking-cancelled-${bookingId}`,
    'booking.cancelled',
    { bookingId, hotelId: booking.hotel_id, buyerId: booking.buyer_id, decision, reason },
    { transaction }
  );
  return {
    bookingId,
    bookingCode: booking.booking_code,
    status: 'cancelled',
    refundProcessed: false,
    refund,
    cancellationPolicy: quote,
    decision,
    message: 'Booking cancelled; any eligible refund is queued',
  };
}

module.exports = { cancelBooking };
