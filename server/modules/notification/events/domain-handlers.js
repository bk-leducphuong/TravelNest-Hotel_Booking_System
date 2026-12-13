const { createFromEvent } = require('../services/createFromEvent');
const lookups = require('../repositories/recipient-lookups');
const { PermanentEventError } = require('../rules/errors');
const {
  PAYABLE_BOOKING_STATUSES,
  hotelRecipients,
  recipient,
  truncate,
} = require('./handlers-helpers');

async function bookingCancelled(payload) {
  const booking = await lookups.getBookingContext(payload.bookingId);
  if (!booking) return [];

  const hotel = await lookups.getHotelContext(booking.hotel_id);
  const reason = payload.reason || payload.decision?.quote?.reason || null;
  const intents = [];

  const guest = await recipient(booking.buyer_id);
  if (guest) {
    intents.push({
      templateKey: 'booking.cancelled.guest',
      recipient: guest,
      variables: { bookingCode: booking.booking_code, reason },
      deduplicationKey: `booking-cancelled:${booking.id}:${guest.userId}`,
      relatedEntityType: 'booking',
      relatedEntityId: booking.id,
      timeZone: hotel?.timezone,
    });
  }

  for (const propertyRecipient of await hotelRecipients(booking.hotel_id)) {
    intents.push({
      templateKey: 'booking.cancelled.property',
      recipient: propertyRecipient,
      variables: { bookingCode: booking.booking_code, bookingId: booking.id, reason },
      deduplicationKey: `booking-cancelled:${booking.id}:${propertyRecipient.userId}`,
      relatedEntityType: 'booking',
      relatedEntityId: booking.id,
      timeZone: hotel?.timezone,
    });
  }

  return intents;
}

async function bookingCompleted(payload) {
  const booking = await lookups.getBookingContext(payload.bookingId);
  if (!booking) return [];

  const guest = await recipient(booking.buyer_id);
  if (!guest) return [];

  const hotel = await lookups.getHotelContext(booking.hotel_id);
  const reviewExists = await lookups.hasReviewForBooking(booking.id);

  return [
    {
      templateKey: 'booking.completed.guest',
      recipient: guest,
      variables: {
        bookingCode: booking.booking_code,
        hotelName: hotel?.name || 'the hotel',
        reviewEligible: !reviewExists,
      },
      deduplicationKey: `booking-completed:${booking.id}:${guest.userId}`,
      relatedEntityType: 'booking',
      relatedEntityId: booking.id,
      timeZone: hotel?.timezone,
    },
  ];
}

/**
 * Property-facing notification for bookings that are confirmed without a
 * payment webhook (pay-at-property and walk-in/phone bookings created by staff).
 *
 * Prepay bookings deliberately do not publish this event: their owner
 * notification is created by the `payment.succeeded` handler instead, which
 * avoids announcing bookings that may still expire unpaid.
 */
async function bookingCreated(payload) {
  const booking = await lookups.getBookingContext(payload.bookingId);
  if (!booking) return [];

  const hotelId = payload.hotelId || booking.hotel_id;
  const hotel = await lookups.getHotelContext(hotelId);
  const bookingId = booking.id || payload.bookingId;
  const bookingCode = booking.booking_code || payload.bookingCode;
  const checkInDate = payload.checkInDate || booking.check_in_date;
  const numberOfGuests = Number(payload.numberOfGuests || 1);
  const intents = [];

  for (const owner of await hotelRecipients(hotelId)) {
    if (payload.actorUserId && String(owner.userId) === String(payload.actorUserId)) {
      continue;
    }

    intents.push({
      templateKey: 'booking.new.property',
      recipient: owner,
      variables: {
        bookingCode,
        bookingId,
        checkInDate,
        guestName: payload.buyerName || 'Guest',
        numberOfGuests,
      },
      deduplicationKey: `booking-created:${bookingId || bookingCode}:${owner.userId}`,
      relatedEntityType: 'booking',
      relatedEntityId: bookingId || null,
      timeZone: hotel?.timezone,
    });
  }

  return intents;
}

async function reviewCreated(payload) {
  const context = await lookups.getReviewContext(payload.reviewId);
  if (!context) return [];

  const intents = [];
  for (const propertyRecipient of await hotelRecipients(context.review.hotel_id)) {
    intents.push({
      templateKey: 'review.new.property',
      recipient: propertyRecipient,
      variables: {
        reviewId: context.review.id,
        reviewerName: context.reviewerName,
        rating: Number(context.review.rating_overall),
        reviewText: truncate(context.review.comment),
        hotelName: context.hotelName,
      },
      deduplicationKey: `review-new:${context.review.id}:${propertyRecipient.userId}`,
      relatedEntityType: 'review',
      relatedEntityId: context.review.id,
      timeZone: context.hotelTimezone,
    });
  }
  return intents;
}

async function reviewReplied(payload) {
  const context = await lookups.getReviewContext(payload.reviewId);
  if (!context || !context.reply) return [];

  const guest = await recipient(context.review.user_id);
  if (!guest) return [];

  return [
    {
      templateKey: 'review.response.guest',
      recipient: guest,
      variables: {
        hotelName: context.hotelName || 'The property',
        responseText: truncate(context.reply.reply_text),
        reviewId: context.review.id,
      },
      deduplicationKey: `review-response:${context.review.id}:${context.reply.id}`,
      relatedEntityType: 'review',
      relatedEntityId: context.review.id,
    },
  ];
}

async function paymentFailed(payload) {
  const booking = payload.bookingId
    ? await lookups.getBookingContext(payload.bookingId)
    : await lookups.getBookingByCode(payload.bookingCode);

  // Only notify while the booking can still be paid; a definitive expiry or
  // cancellation has its own message.
  if (booking && !PAYABLE_BOOKING_STATUSES.has(booking.status)) return [];
  if (!booking && !payload.bookingCode) return [];

  const guest = await recipient(payload.buyerId || booking?.buyer_id);
  if (!guest) return [];

  const hotel = booking ? await lookups.getHotelContext(booking.hotel_id) : null;

  return [
    {
      templateKey: 'payment.failed.guest',
      recipient: guest,
      variables: {
        bookingCode: booking?.booking_code || payload.bookingCode,
        reason: payload.reason,
        failureMessage: payload.reason || 'Payment processing failed. Please try again.',
        buyerName: guest.name || 'Guest',
      },
      deduplicationKey: `payment-failed:${payload.paymentIntentId || booking?.id || payload.bookingCode}:${guest.userId}`,
      relatedEntityType: 'booking',
      relatedEntityId: booking?.id || null,
      timeZone: hotel?.timezone,
    },
  ];
}

async function refundFailed(payload) {
  if (!payload?.refundId) return [];
  const booking = await lookups.getBookingContext(payload.bookingId);
  const hotel = booking ? await lookups.getHotelContext(booking.hotel_id) : null;
  const amount = Number(payload.amount);
  const currency = payload.currency || 'USD';
  const bookingCode = booking?.booking_code || payload.bookingCode || '';
  const reason = payload.reason || payload.failureMessage || null;
  const intents = [];

  for (const propertyRecipient of booking ? await hotelRecipients(booking.hotel_id) : []) {
    intents.push({
      templateKey: 'refund.failed.property',
      recipient: propertyRecipient,
      variables: { amount, currency, bookingCode, reason },
      deduplicationKey: `refund-failed:${payload.refundId}:${propertyRecipient.userId}`,
      relatedEntityType: 'refund',
      relatedEntityId: payload.refundId,
      timeZone: hotel?.timezone,
    });
  }

  const guest = await recipient(payload.buyerId || booking?.buyer_id);
  if (guest) {
    intents.push({
      templateKey: 'refund.failed.guest',
      recipient: guest,
      variables: { amount, currency, bookingCode },
      deduplicationKey: `refund-failed:${payload.refundId}:${guest.userId}`,
      relatedEntityType: 'refund',
      relatedEntityId: payload.refundId,
      timeZone: hotel?.timezone,
    });
  }

  return intents;
}

/** All live inputs use local, major-unit domain payloads. */
async function paymentSucceeded(payload) {
  const booking = payload.bookingId
    ? await lookups.getBookingContext(payload.bookingId)
    : await lookups.getBookingByCode(payload.bookingCode);
  // A delayed payment after expiry/cancellation must not announce confirmation.
  if (booking && ['expired', 'cancelled', 'no_show'].includes(booking.status)) return [];
  const hotelId = payload.hotelId || booking?.hotel_id;
  const hotel = await lookups.getHotelContext(hotelId);
  const bookingId = booking?.id || payload.bookingId;
  const bookingCode = booking?.booking_code || payload.bookingCode;
  const checkInDate = payload.checkInDate || booking?.check_in_date;
  const checkOutDate = payload.checkOutDate || booking?.check_out_date;
  const intents = [];

  for (const owner of await hotelRecipients(hotelId)) {
    intents.push({
      templateKey: 'booking.new.property',
      recipient: owner,
      variables: {
        bookingCode,
        bookingId,
        checkInDate,
        guestName: payload.buyerName || 'Guest',
        numberOfGuests: Number(payload.numberOfGuests || 1),
      },
      deduplicationKey: `booking-new:${bookingId || bookingCode}:${owner.userId}`,
      relatedEntityType: 'booking',
      relatedEntityId: bookingId || null,
      timeZone: hotel?.timezone,
    });
  }

  const buyer = await recipient(payload.buyerId || booking?.buyer_id);
  if (buyer) {
    intents.push({
      templateKey: 'booking.confirmed.guest',
      recipient: { ...buyer, email: payload.receiptEmail || buyer.email },
      variables: {
        bookingCode,
        checkInDate,
        checkOutDate,
        hotelName: hotel?.name || payload.hotelName || 'the hotel',
        buyerName: buyer.name || payload.buyerName || 'Guest',
        roomType: payload.roomType || 'Standard Room',
        numberOfGuests: Number(payload.numberOfGuests || 1),
        amount: Number(payload.amount ?? booking?.total_price),
        currency: payload.currency || booking?.currency || 'USD',
      },
      deduplicationKey: `booking-confirmed:${bookingId || bookingCode}:${buyer.userId}`,
      // Stable per-booking/email identity also covers a changed recipient user ID.
      emailDeduplicationKey: `email:booking-confirmation:${bookingCode}:${String(payload.receiptEmail || buyer.email).toLowerCase()}`,
      relatedEntityType: 'booking',
      relatedEntityId: bookingId || null,
      timeZone: hotel?.timezone,
    });
  }
  return intents;
}

async function refundSucceeded(payload, event) {
  const buyer = await recipient(payload.buyerId);
  if (!buyer) return [];
  return [
    {
      templateKey: 'payment.refund.guest',
      recipient: buyer,
      variables: {
        amount: Number(payload.amount),
        currency: payload.currency,
        bookingCode: payload.bookingCode,
      },
      deduplicationKey: `refund-created:${payload.bookingCode}:${event.event_key}`,
      relatedEntityType: 'refund',
      relatedEntityId: payload.refundId || null,
    },
  ];
}

async function payoutStatus(payload) {
  const ownerId = payload.ownerId || (await lookups.resolvePrimaryOwner(payload.hotelId));
  const owner = await recipient(ownerId);
  if (!owner) return [];
  if (!['completed', 'failed'].includes(payload.status)) {
    throw new PermanentEventError('Unsupported payout notification status');
  }
  return [
    {
      templateKey:
        payload.status === 'failed' ? 'payout.failed.property' : 'payout.completed.property',
      recipient: owner,
      variables: {
        amount: Number(payload.amount),
        currency: payload.currency || 'USD',
        payoutId: payload.payoutId || payload.transactionId || '',
        reason: payload.reason,
      },
      deduplicationKey: `payout:${payload.payoutId || payload.transactionId}:${payload.status}:${owner.userId}`,
      relatedEntityType: 'payout',
      relatedEntityId: payload.payoutId || payload.transactionId || null,
    },
  ];
}

async function bookingExpired(payload) {
  const buyer = await recipient(payload.buyerId);
  if (!buyer) return [];
  const hotel = await lookups.getHotelContext(payload.hotelId);
  return [
    {
      templateKey: 'booking.expired.guest',
      recipient: buyer,
      variables: { bookingCode: payload.bookingCode, paymentDueAt: payload.paymentDueAt },
      deduplicationKey: `booking-expired:${payload.bookingId || payload.bookingCode}:${buyer.userId}`,
      relatedEntityType: 'booking',
      relatedEntityId: payload.bookingId || null,
      timeZone: hotel?.timezone,
    },
  ];
}

const DOMAIN_HANDLERS = {
  'payment.succeeded': paymentSucceeded,
  'payment.refund_succeeded': refundSucceeded,
  'payout.completed': payoutStatus,
  'payout.failed': payoutStatus,
  'booking.expired': bookingExpired,
  'booking.cancelled': bookingCancelled,
  'booking.completed': bookingCompleted,
  'booking.created': bookingCreated,
  'review.created': reviewCreated,
  'review.replied': reviewReplied,
  'payment.failed': paymentFailed,
  'payment.refund_failed': refundFailed,
};

/**
 * Handle a durable local domain event (already committed by its owner).
 */
async function handleDomainEvent(event) {
  const handler = DOMAIN_HANDLERS[event.event_type];
  if (!handler) throw new Error(`No notification handler for ${event.event_type}`);

  const intents = await handler(event.payload || {}, event);
  if (!intents.length) {
    return { skipped: true, notifications: [], deliveryCount: 0 };
  }

  return createFromEvent(
    {
      consumerKey: `domain-${event.event_type}`,
      eventId: event.event_key,
      eventType: event.event_type,
      occurredAt: event.created_at,
    },
    intents
  );
}

module.exports = { DOMAIN_HANDLERS, handleDomainEvent };
