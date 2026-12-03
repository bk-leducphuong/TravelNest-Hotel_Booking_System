/**
 * Booking funnel workflow: search → rooms → hold → pending booking.
 *
 * Extracted from booking-funnel.js so a future contention suite can reuse the
 * hold/booking calls with different pacing and expectations. This module does
 * not decide how often to run; the entry point does.
 */

import { sleep } from 'k6';
import exec from 'k6/execution';
import { isoDate } from '../../lib/dates.mjs';
import { expectStatus, json, pick } from '../lib/http.js';
import { funnelBroken } from '../lib/metrics.js';

/** A guest-shaped search for one city/date pair. */
export function hotelsFor(client, { city, checkIn, checkOut, name }) {
  const response = client.get(
    `/search/hotels?city=${encodeURIComponent(city)}` +
      `&checkIn=${checkIn}&checkOut=${checkOut}&adults=1&rooms=1`,
    name
  );
  if (response.status !== 200) return [];
  return json(response)?.data?.hotels ?? [];
}

/**
 * POST /hold. The hold id lives at one of several paths depending on the
 * response wrapper, hence `pick`.
 */
export function createHold(client, { hotelId, checkIn, checkOut, roomId }) {
  const response = client.post('/hold', 'create-hold', {
    hotelId,
    checkInDate: checkIn,
    checkOutDate: checkOut,
    numberOfGuests: 1,
    rooms: [{ roomId, quantity: 1 }],
    currency: 'USD',
  });

  expectStatus(response, 'create-hold', [200, 201]);

  return pick(json(response), ['data.holdId', 'data.hold.holdId', 'data.hold.id', 'data.id']);
}

/** POST /bookings. The hold id is a unique per-iteration idempotency key. */
export function createBooking(client, { holdId, note = 'k6 load test — safe to cancel' }) {
  const response = client.post(
    '/bookings',
    'create-booking',
    {
      holdId,
      guestDetails: {
        fullName: 'Load Test Guest',
        email: 'loadtest@example.com',
        phoneNumber: '+10000000000',
        country: 'VN',
        bookingFor: 'self',
        travellingForWork: false,
      },
      // The `k6 load test` prefix is what cleanup-bookings.sql matches; the run
      // id after it scopes a run without breaking that marker.
      specialRequests: note,
    },
    // The endpoint rejects writes without one. The hold id is already unique per
    // iteration, so retrying the same booking stays idempotent.
    { 'Idempotency-Key': holdId }
  );

  expectStatus(response, 'create-booking', [200, 201]);

  return pick(json(response), [
    'data.bookingId',
    'data.booking.bookingId',
    'data.booking.id',
    'data.id',
  ]);
}

/**
 * One guest journey. Returns `{ bookingId }` when a booking was created, or
 * `null` when the iteration could not proceed (counted as `funnel_broken`).
 */
export function runBookingFunnelIteration({ client, offsets, city, runId, onBooking }) {
  const iteration = exec.scenario.iterationInTest;

  // Rotate over the dates that had inventory at setup time.
  const offset = offsets[iteration % offsets.length];
  const checkIn = isoDate(offset);
  const checkOut = isoDate(offset + 2);

  const hotels = hotelsFor(client, { city, checkIn, checkOut, name: 'funnel-search' });
  if (hotels.length === 0) {
    // Inventory can be consumed between setup and now; skip this date.
    funnelBroken.add(1);
    return null;
  }

  const hotel = hotels[iteration % hotels.length];

  const rooms = client.get(
    `/hotels/${hotel.hotel_id}/rooms?checkInDate=${checkIn}&checkOutDate=${checkOut}` +
      '&numberOfRooms=1&numberOfGuests=1',
    'funnel-rooms'
  );
  const available = json(rooms)?.data ?? [];
  if (rooms.status !== 200 || available.length === 0) {
    funnelBroken.add(1);
    return null;
  }

  const room = available[iteration % available.length];

  const holdId = createHold(client, {
    hotelId: hotel.hotel_id,
    checkIn,
    checkOut,
    roomId: room.roomId,
  });
  if (!holdId) {
    funnelBroken.add(1);
    return null;
  }

  const bookingId = createBooking(client, {
    holdId,
    note: `k6 load test${runId ? ` ${runId}` : ''} — safe to cancel`,
  });
  if (!bookingId) {
    funnelBroken.add(1);
    return null;
  }

  if (onBooking) onBooking(bookingId);
  return { bookingId, hotelId: hotel.hotel_id, checkIn, checkOut };
}

/** Back-off used when an iteration cannot proceed, to respect the write limiter. */
export function backoff() {
  sleep(15);
}
