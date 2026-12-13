const logger = require('@platform/logging');
const { toHotel } = require('@platform/realtime/publisher');

/**
 * Best-effort realtime hint that a booking was created.
 *
 * Property consoles use it to refresh their reservation board without waiting
 * for the durable in-app notification. The notification pipeline remains the
 * authoritative owner-facing signal.
 *
 * @param {object} params
 * @param {string|number} params.bookingId
 * @param {string|number} params.hotelId
 * @param {string} [params.bookingCode]
 * @param {string} [params.status]
 * @param {string|Date} [params.checkInDate]
 * @param {string|Date} [params.checkOutDate]
 * @param {string} [params.source]
 */
async function publishBookingCreated({
  bookingId,
  hotelId,
  bookingCode,
  status = 'confirmed',
  checkInDate,
  checkOutDate,
  source,
}) {
  if (!bookingId || !hotelId) {
    return { published: false, reason: 'missing_target' };
  }

  const payload = {
    bookingId,
    hotelId,
    bookingCode: bookingCode || null,
    status,
    checkInDate: checkInDate || null,
    checkOutDate: checkOutDate || null,
    source: source || null,
  };

  try {
    const result = await toHotel(hotelId, 'booking:new', payload, {
      eventId: `booking-new-${bookingId}`,
    });
    if (!result.published) {
      logger.warn(
        { bookingId, hotelId, reason: result.reason },
        'Booking created realtime hint dropped'
      );
    }
    return result;
  } catch (error) {
    logger.warn(
      { bookingId, hotelId, error: error.message },
      'Booking created realtime publish failed'
    );
    return { published: false, reason: 'publish_error' };
  }
}

module.exports = { publishBookingCreated };
