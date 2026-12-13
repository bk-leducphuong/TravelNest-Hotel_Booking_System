const logger = require('@platform/logging');
const { toUser } = require('@platform/realtime/publisher');

/**
 * Best-effort realtime hint that a booking's payment/status changed.
 *
 * The booking row and the durable notification inbox stay authoritative; a
 * missed socket hint is recovered by the client refetching on reconnect.
 *
 * @param {object} params
 * @param {string|number} params.bookingId
 * @param {string|number} [params.buyerId]
 * @param {string} [params.bookingCode]
 * @param {string} params.status
 * @param {string} params.paymentStatus
 * @param {string} [params.eventId]
 */
async function publishBookingUpdated({
  bookingId,
  buyerId,
  bookingCode,
  status,
  paymentStatus,
  eventId,
}) {
  if (!bookingId || !buyerId) {
    return { published: false, reason: 'missing_target' };
  }

  const payload = {
    bookingId,
    bookingCode: bookingCode || null,
    status,
    paymentStatus,
    updatedAt: new Date().toISOString(),
  };

  try {
    const result = await toUser(buyerId, 'booking:updated', payload, eventId ? { eventId } : {});
    if (!result.published) {
      logger.warn(
        { bookingId, buyerId, reason: result.reason },
        'Booking update realtime hint dropped'
      );
    }
    return result;
  } catch (error) {
    logger.warn(
      { bookingId, buyerId, error: error.message },
      'Booking update realtime publish failed'
    );
    return { published: false, reason: 'publish_error' };
  }
}

module.exports = { publishBookingUpdated };
