const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Map producer-side analytics events to database rows.
 *
 * Ported from the Go analytics consumer (services/analytics/internal/service
 * and internal/events): date-only columns accept `YYYY-MM-DD` and full ISO
 * strings, nights are computed on UTC day boundaries and clamped to >= 0, and
 * missing values become null/defaults instead of invalid SQL parameters.
 */

function toDateOnly(value) {
  if (value === null || value === undefined || value === '') return null;

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
  }

  const text = String(value).trim();
  if (!text) return null;

  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(text);
  if (dateOnlyMatch) {
    const date = new Date(`${dateOnlyMatch[1]}-${dateOnlyMatch[2]}-${dateOnlyMatch[3]}T00:00:00Z`);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Date(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate()));
}

function calculateNights(checkIn, checkOut) {
  if (!checkIn || !checkOut) return 0;

  const nights = Math.round((checkOut.getTime() - checkIn.getTime()) / DAY_MS);
  return nights < 0 ? 0 : nights;
}

function toNullableNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? numberValue : null;
}

function toInteger(value, fallback = 0) {
  const numberValue = Number.parseInt(value, 10);
  return Number.isFinite(numberValue) ? numberValue : fallback;
}

function search({
  eventId,
  occurredAt = new Date(),
  userId = null,
  destinationId = null,
  destinationType = '',
  latitude = null,
  longitude = null,
  radius = null,
  checkInDate = null,
  checkOutDate = null,
  adults,
  children,
  rooms,
  now = new Date(),
}) {
  const checkIn = toDateOnly(checkInDate);
  const checkOut = toDateOnly(checkOutDate);

  return {
    search_id: eventId,
    user_id: userId || null,
    destination_id: destinationId || null,
    destination_type: destinationType || '',
    latitude: toNullableNumber(latitude),
    longitude: toNullableNumber(longitude),
    radius: toNullableNumber(radius),
    search_time: occurredAt,
    adults: toInteger(adults),
    children: toInteger(children),
    rooms: toInteger(rooms, 1),
    check_in_date: checkIn,
    check_out_date: checkOut,
    nights: calculateNights(checkIn, checkOut),
    is_deleted: false,
    created_at: now,
    updated_at: now,
  };
}

function view({
  eventId,
  occurredAt = new Date(),
  hotelId,
  userId = null,
  sessionId = '',
  ipAddress = '',
  userAgent = '',
  now = new Date(),
}) {
  return {
    event_id: eventId,
    hotel_id: hotelId,
    user_id: userId || null,
    session_id: sessionId || '',
    viewed_at: occurredAt,
    ip_address: ipAddress || '',
    user_agent: userAgent || '',
    created_at: now,
    updated_at: now,
  };
}

module.exports = {
  calculateNights,
  search,
  toDateOnly,
  view,
};
