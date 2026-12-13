const ApiError = require('@shared/ApiError');

const sequelize = require('@platform/database/connection');
const inventoryModule = require('@modules/inventory');
const promotionModule = require('@modules/promotion');
const { recordBookingCheckout } = require('@platform/metrics');
const { generateBookingCode } = require('../rules/booking-code');
const holdService = require('./hold.service');
const pricingService = require('./pricing.service');
const holdRepository = require('../repositories/hold.repository');
const bookingRepository = require('../repositories/booking.repository');
const { paymentModule } = require('../adapters/payment.client');

const { hashRequest } = require('../rules/request-hash');
const { formatBookingResponse } = require('./formatters');
const { publishBookingCreated } = require('./booking-events');

const PAYMENT_WINDOW_MINUTES = 15;
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
// How long an in-flight "processing" record is treated as active before a retry
// may take it over — recovery from a request that crashed mid-flight.
const IDEMPOTENCY_LEASE_MS = 2 * 60 * 1000;

/**
 * @returns the replayed response when the key already holds a completed result
 * for the same request; throws when the key was reused with a different body.
 */
function replayOrThrowOnMismatch(record, requestHash) {
  if (record.request_hash !== requestHash) {
    throw new ApiError(
      409,
      'IDEMPOTENCY_KEY_REUSED',
      'Idempotency-Key was already used with a different request'
    );
  }
  if (record.status === 'completed') {
    return { ...(record.response_body || {}), idempotentReplay: true };
  }
  return null;
}

/**
 * Look up or claim an idempotency record for this request.
 *
 * @returns {Promise<{ replay?: object, record?: object }>} `replay` short-circuits
 * the request; `record` is the claimed row to complete later.
 */
async function acquireIdempotencyRecord(userId, idempotencyKey, requestHash) {
  const existing = await paymentModule().findIdempotencyRecord(userId, idempotencyKey);

  if (existing) {
    const replay = replayOrThrowOnMismatch(existing, requestHash);
    if (replay) {
      return { replay };
    }

    // 'processing' (in flight) or 'failed' (a previous attempt). Claim the row
    // only once its lease has lapsed, so a crashed request can be retried
    // instead of blocking the key for the full TTL.
    const lastTouch = new Date(existing.updated_at || existing.created_at || 0).getTime();
    const leaseActive =
      existing.status === 'processing' && Date.now() - lastTouch < IDEMPOTENCY_LEASE_MS;
    if (leaseActive) {
      throw new ApiError(409, 'REQUEST_IN_PROGRESS', 'This idempotent request is still processing');
    }

    await paymentModule().touchIdempotencyRecord(existing.id, {
      requestHash,
      expiresAt: new Date(Date.now() + IDEMPOTENCY_TTL_MS),
    });
    return { record: existing };
  }

  try {
    const record = await paymentModule().createIdempotencyRecord({
      userId,
      idempotencyKey,
      requestHash,
      status: 'processing',
      expiresAt: new Date(Date.now() + IDEMPOTENCY_TTL_MS),
    });
    return { record };
  } catch (err) {
    // Two identical requests can race between the lookup and the insert; the
    // unique (user_id, idempotency_key) constraint resolves the winner. Re-read
    // and replay/conflict exactly like the sequential path instead of 500ing.
    if (err && err.name === 'SequelizeUniqueConstraintError') {
      const raced = await paymentModule().findIdempotencyRecord(userId, idempotencyKey);
      if (raced) {
        const replay = replayOrThrowOnMismatch(raced, requestHash);
        if (replay) {
          return { replay };
        }
        throw new ApiError(
          409,
          'REQUEST_IN_PROGRESS',
          'This idempotent request is still processing'
        );
      }
    }
    throw err;
  }
}

/**
 * Create a pending-payment booking from an active hold.
 *
 * Idempotent: the same Idempotency-Key + request body replays the stored
 * response; a different body under the same key is rejected. The hold is
 * released, inventory reserved, booking + room rows + pending transaction
 * created, all inside one DB transaction.
 *
 * @param {number} userId
 * @param {{ holdId: string, specialRequests?: string, guestDetails?: object }} data
 * @param {string} idempotencyKey
 * @returns {Promise<object>} booking creation response
 */
async function createBookingFromHold(userId, data, idempotencyKey) {
  if (!idempotencyKey) {
    throw new ApiError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key header is required');
  }

  const requestHash = hashRequest(data);
  const acquired = await acquireIdempotencyRecord(userId, idempotencyKey, requestHash);
  if (acquired.replay) {
    return acquired.replay;
  }
  const idempotencyRecord = acquired.record;

  try {
    let checkoutTiming = null;
    let liveBooking = null;

    const result = await sequelize.transaction(async (transaction) => {
      const hold = await holdRepository.findByIdWithRooms(data.holdId, {
        transaction,
        lock: transaction.LOCK?.UPDATE,
      });

      if (!hold) {
        throw new ApiError(404, 'HOLD_NOT_FOUND', 'Hold not found');
      }
      if (hold.user_id !== userId) {
        throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to use this hold');
      }
      if (hold.status !== 'active') {
        throw new ApiError(400, 'HOLD_NOT_ACTIVE', `Hold is ${hold.status}`);
      }
      if (new Date(hold.expires_at) <= new Date()) {
        throw new ApiError(400, 'HOLD_EXPIRED', 'Your room hold has expired');
      }

      const holdRooms = (hold.holdRooms || []).map((room) => ({
        roomId: room.room_id,
        quantity: room.quantity,
      }));

      const quote = await pricingService.quote({
        hotelId: hold.hotel_id,
        rooms: holdRooms,
        checkInDate: hold.check_in_date,
        checkOutDate: hold.check_out_date,
        promotionCode: data.promotionCode || null,
        buyerId: userId,
      });

      // The accepted fingerprint lets us detect a changed sale/code price and
      // force a review instead of silently charging a different total.
      if (data.pricingFingerprint && data.pricingFingerprint !== quote.priceFingerprint) {
        throw new ApiError(
          409,
          'PRICE_CHANGED',
          'The price or applied offer changed. Please review the updated quote.',
          { quote, priceFingerprint: quote.priceFingerprint }
        );
      }

      await holdService.releaseHold(hold.id, userId, 'completed', { transaction });

      await inventoryModule.reserveRooms(
        {
          bookedRooms: holdRooms.map((room) => ({
            room_id: room.roomId,
            roomQuantity: room.quantity,
          })),
          checkInDate: hold.check_in_date,
          checkOutDate: hold.check_out_date,
        },
        { transaction }
      );

      inventoryModule.publishAvailabilityChangedAfterCommit(transaction, {
        hotelId: hold.hotel_id,
        roomIds: holdRooms.map((room) => room.roomId),
        dates: [hold.check_in_date, hold.check_out_date],
        reason: 'booking_confirmed',
      });

      // `quote` re-reads live booking terms; never trust the hold snapshot here.
      const paymentPolicy = quote.paymentPolicy?.mode || 'prepay';
      const payAtProperty = paymentPolicy === 'pay_at_property';
      const prepayDueAt = new Date(Date.now() + PAYMENT_WINDOW_MINUTES * 60 * 1000);
      const paymentDueAt = payAtProperty ? new Date(quote.paymentPolicy.checkInAt) : prepayDueAt;

      const booking = await bookingRepository.create(
        {
          buyer_id: userId,
          hotel_id: hold.hotel_id,
          room_id: holdRooms[0]?.roomId || null,
          hold_id: hold.id,
          booking_code: generateBookingCode(),
          check_in_date: hold.check_in_date,
          check_out_date: hold.check_out_date,
          number_of_guests: hold.number_of_guests,
          quantity: hold.quantity,
          subtotal: quote.subtotal,
          tax_amount: quote.taxAmount,
          service_fee_amount: quote.serviceFeeAmount,
          platform_commission_amount: quote.platformCommissionAmount,
          discount_amount: quote.discountAmount,
          promotion_id: quote.promotion?.id || null,
          pricing_fingerprint: quote.priceFingerprint,
          total_price: quote.totalPrice,
          currency: quote.currency,
          status: payAtProperty ? 'confirmed' : 'pending_payment',
          confirmed_at: payAtProperty ? new Date() : null,
          special_requests: data.specialRequests || null,
          guest_details: data.guestDetails || null,
          price_breakdown: quote,
          cancellation_policy_snapshot: quote.cancellationPolicy,
          payment_policy: paymentPolicy,
          payment_due_at: paymentDueAt,
          expires_at: payAtProperty ? null : prepayDueAt,
        },
        { transaction }
      );

      await bookingRepository.bulkCreateBookingRooms(
        quote.rooms.map((room) => ({
          bookingId: booking.id,
          roomId: room.roomId,
          quantity: room.quantity,
          nightlyPriceSnapshot: room.nightly,
          subtotal: room.subtotal,
          totalPrice: room.totalPrice,
        })),
        { transaction }
      );

      // Pay-at-property bookings are confirmed without a payment webhook, so
      // record the durable owner notification fact in the same transaction.
      // Prepay bookings are announced by `payment.succeeded` instead.
      if (payAtProperty) {
        const notificationModule = require('@modules/notification');
        await notificationModule.recordDomainEvent(
          `booking-created-${booking.id}`,
          'booking.created',
          {
            bookingId: booking.id,
            hotelId: hold.hotel_id,
            bookingCode: booking.booking_code,
            checkInDate: hold.check_in_date,
            checkOutDate: hold.check_out_date,
            numberOfGuests: hold.number_of_guests,
            buyerName: data.guestDetails?.fullName || null,
            source: 'guest_pay_at_property',
          },
          { transaction }
        );

        liveBooking = {
          bookingId: booking.id,
          hotelId: hold.hotel_id,
          bookingCode: booking.booking_code,
          status: 'confirmed',
          checkInDate: hold.check_in_date,
          checkOutDate: hold.check_out_date,
          source: 'guest_pay_at_property',
        };
      }

      if (quote.promotion?.id) {
        await promotionModule.reservePromotion(
          {
            promotion: quote.promotion,
            promotionId: quote.promotion.id,
            bookingId: booking.id,
            buyerId: userId,
            hotelId: hold.hotel_id,
            discountAmount: quote.discountAmount,
            currency: quote.currency,
            reservationExpiresAt: payAtProperty
              ? new Date(quote.paymentPolicy.checkInAt)
              : booking.expires_at,
            promotionSnapshot: {
              ...quote.promotion,
              subtotal: quote.subtotal,
              discountedSubtotal: quote.discountedSubtotal,
              discountAmount: quote.discountAmount,
              allocation: quote.discountAllocation,
            },
          },
          { transaction }
        );

        // A pay-at-property booking is confirmed immediately, so redeem the
        // promotion now instead of waiting for a payment webhook that never
        // arrives.
        if (payAtProperty) {
          await promotionModule.redeemPromotion(booking.id, { transaction });
        }
      }

      const dbTransaction = await paymentModule().createTransaction(
        {
          bookingId: booking.id,
          buyerId: userId,
          hotelId: hold.hotel_id,
          amount: quote.totalPrice,
          currency: quote.currency,
          status: 'pending',
          transactionType: 'payment',
          paymentMethod: payAtProperty ? 'pay_at_property' : undefined,
          metadata: {
            booking_code: booking.booking_code,
            hold_id: hold.id,
            // Carried into the payment webhook so hold -> confirmed can be
            // measured without an extra query at confirmation time.
            hold_created_at: hold.created_at,
            payment_policy: paymentPolicy,
          },
        },
        { transaction }
      );

      const result = formatBookingResponse({
        booking,
        transaction: dbTransaction,
        quote,
      });

      await paymentModule().completeIdempotencyRecord(
        idempotencyRecord.id,
        {
          resourceType: 'booking',
          resourceId: booking.id,
          responseBody: result,
        },
        { transaction }
      );

      checkoutTiming = {
        flow: payAtProperty ? 'pay_at_property' : 'prepay',
        holdCreatedAt: hold.created_at,
        bookingCreatedAt: booking.created_at || new Date(),
      };

      return result;
    });

    // Only after the transaction commits: a rolled-back attempt is not a
    // completed checkout.
    if (checkoutTiming) {
      recordBookingCheckout(checkoutTiming);
    }
    if (liveBooking) {
      await publishBookingCreated(liveBooking);
    }

    return result;
  } catch (error) {
    await paymentModule()
      .failIdempotencyRecord(idempotencyRecord.id)
      .catch(() => {});
    throw error;
  }
}

module.exports = { createBookingFromHold };
