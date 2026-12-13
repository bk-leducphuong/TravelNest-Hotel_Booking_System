const ApiError = require('@shared/ApiError');
const sequelize = require('@platform/database/connection');
const { auditService } = require('@platform/audit');
const { publish, DOMAIN_EVENTS } = require('@platform/events');
const inventoryModule = require('@modules/inventory');
const catalog = require('@modules/catalog');
const identity = require('@modules/identity');

const bookingRepository = require('../repositories/booking.repository');
const bookingAdminRepository = require('../repositories/booking-admin.repository');
const pricingService = require('./pricing.service');
const { generateBookingCode } = require('../rules/booking-code');
const { publishBookingCreated } = require('./booking-events');

const roundMoney = (value) => Math.round(parseFloat(value || 0) * 100) / 100;
const toDateOnly = (value) => (value instanceof Date ? value.toISOString().slice(0, 10) : value);

/**
 * Create a booking on behalf of a guest (phone / walk-in).
 *
 * The guest must already have an account: pass `buyerId` or `guestEmail`.
 * Reserves inventory, prices the stay (with an optional manual total override)
 * and creates the booking as `confirmed` (payment is handled out of band).
 */
async function createManualBooking(hotelId, payload = {}, { actorUserId, requestId } = {}) {
  const {
    roomId,
    checkInDate: rawCheckInDate,
    checkOutDate: rawCheckOutDate,
    quantity = 1,
    numberOfGuests = 1,
    buyerId,
    guestEmail,
    specialRequests,
    guestDetails,
    totalPrice,
  } = payload;
  // The Joi schema converts ISO dates to Date objects; normalize them before
  // inventory, persistence and notification payloads.
  const checkInDate = toDateOnly(rawCheckInDate);
  const checkOutDate = toDateOnly(rawCheckOutDate);

  const room = await catalog.getRoomForHotel(roomId, hotelId);
  if (!room) {
    throw new ApiError(400, 'ROOM_NOT_IN_HOTEL', 'Room does not belong to this hotel');
  }

  let buyer = null;
  if (buyerId) {
    buyer = { id: buyerId };
  } else if (guestEmail) {
    buyer = await identity.findUserByEmail(guestEmail);
  }
  if (!buyer) {
    throw new ApiError(
      404,
      'BUYER_NOT_FOUND',
      'No account exists for the guest. Provide an existing buyerId or guestEmail.'
    );
  }

  const available = await inventoryModule.checkAvailability({
    roomIds: [roomId],
    checkInDate,
    checkOutDate,
    quantity,
  });
  if (!available) {
    throw new ApiError(409, 'ROOM_NOT_AVAILABLE', 'The room is not available for those dates.');
  }

  const quote = await pricingService.quote({
    hotelId,
    rooms: [{ roomId, quantity }],
    checkInDate,
    checkOutDate,
    applyPromotions: false,
  });

  const hasOverride = totalPrice !== undefined && totalPrice !== null;
  const finalTotal = hasOverride ? roundMoney(totalPrice) : quote.totalPrice;

  let bookingId;
  let liveBooking = null;
  await sequelize.transaction(async (transaction) => {
    await inventoryModule.reserveRooms(
      {
        bookedRooms: [{ room_id: roomId, roomQuantity: quantity }],
        checkInDate,
        checkOutDate,
      },
      { transaction }
    );

    inventoryModule.publishAvailabilityChangedAfterCommit(transaction, {
      hotelId,
      roomIds: [roomId],
      dates: [checkInDate, checkOutDate],
      reason: 'manual_booking',
    });

    const booking = await bookingRepository.create(
      {
        buyer_id: buyer.id,
        hotel_id: hotelId,
        room_id: roomId,
        booking_code: generateBookingCode(),
        check_in_date: checkInDate,
        check_out_date: checkOutDate,
        number_of_guests: numberOfGuests,
        quantity,
        subtotal: quote.subtotal,
        tax_amount: quote.taxAmount,
        service_fee_amount: quote.serviceFeeAmount,
        platform_commission_amount: quote.platformCommissionAmount,
        total_price: finalTotal,
        currency: quote.currency,
        status: 'confirmed',
        special_requests: specialRequests || null,
        guest_details: guestDetails || null,
        price_breakdown: { ...quote, manual: true, overrideTotalPrice: hasOverride },
        cancellation_policy_snapshot: quote.cancellationPolicy,
        // Phone/walk-in bookings are collected out of band, so they behave like
        // a pay-at-property booking even when the hotel's default is prepay.
        payment_policy: 'pay_at_property',
        payment_due_at: new Date(quote.paymentPolicy?.checkInAt || Date.now()),
        confirmed_at: new Date(),
      },
      { transaction }
    );

    await bookingRepository.bulkCreateBookingRooms(
      quote.rooms.map((roomQuote) => ({
        bookingId: booking.id,
        roomId: roomQuote.roomId,
        quantity: roomQuote.quantity,
        nightlyPriceSnapshot: roomQuote.nightly,
        subtotal: roomQuote.subtotal,
        totalPrice: roomQuote.totalPrice,
      })),
      { transaction }
    );

    // Phone/walk-in bookings are confirmed immediately. Record the owner
    // notification fact with the booking so the worker can deliver it after
    // commit; the actor is excluded in the handler.
    const notificationModule = require('@modules/notification');
    await notificationModule.recordDomainEvent(
      `booking-created-${booking.id}`,
      'booking.created',
      {
        bookingId: booking.id,
        hotelId,
        bookingCode: booking.booking_code,
        checkInDate,
        checkOutDate,
        numberOfGuests,
        buyerName: guestDetails?.fullName || null,
        actorUserId: actorUserId || null,
        source: 'admin',
      },
      { transaction }
    );

    liveBooking = {
      bookingId: booking.id,
      hotelId,
      bookingCode: booking.booking_code,
      status: 'confirmed',
      checkInDate,
      checkOutDate,
      source: 'admin',
    };

    bookingId = booking.id;
  });

  await auditService.record({
    actorUserId,
    actorType: actorUserId ? 'user' : 'system',
    action: 'booking.created_manual',
    entityType: 'booking',
    entityId: bookingId,
    hotelId,
    after: {
      roomId,
      checkInDate,
      checkOutDate,
      quantity,
      buyerId: buyer.id,
      totalPrice: finalTotal,
    },
    requestId,
  });

  await publish(DOMAIN_EVENTS.BOOKING_CREATED, { bookingId, hotelId, source: 'admin' });
  if (liveBooking) {
    await publishBookingCreated(liveBooking);
  }

  const booking = await bookingAdminRepository.findByIdWithRelations(bookingId);
  return { booking };
}

module.exports = { createManualBooking };
