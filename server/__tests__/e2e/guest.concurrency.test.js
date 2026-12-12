/**
 * Guest flow — concurrency & idempotency under parallel load.
 *
 * These are the races a naive book-and-pay flow gets wrong: overselling the last
 * room, duplicate submissions, and double cancels.
 */
const {
  getToken,
  api,
  discoverHotelRoom,
  createHold,
  createBooking,
  freshHold,
  getCancellationQuote,
  uuid,
} = require('./helpers');

jest.setTimeout(120000);

let guest;
let ctx;

beforeAll(async () => {
  guest = await getToken();
  ctx = await discoverHotelRoom(guest);
});

describe('E8. Oversell race', () => {
  test('E8 parallel holds on the same room never 500 and leave inventory usable', async () => {
    const client = api(guest);
    const roomParams = {
      checkInDate: ctx.checkIn,
      checkOutDate: ctx.checkOut,
      numberOfRooms: 1,
      numberOfGuests: 1,
    };
    const availableBefore = async () => {
      const res = await client.get(`/hotels/${ctx.hotelId}/rooms`, { params: roomParams });
      expect(res.status).toBe(200);
      const room = (res.data.data || []).find(
        (item) => (item.roomId || item.room_id) === ctx.roomId
      );
      return Number(room?.availableRooms ?? room?.available_rooms ?? 0);
    };

    const initialAvailable = await availableBefore();
    expect(initialAvailable).toBeGreaterThan(0);

    const N = 6;
    const attempts = await Promise.all(Array.from({ length: N }, () => createHold(client, ctx)));

    // No request may blow up; the outcome must be a clean success or conflict.
    for (const res of attempts) {
      expect(res.status).toBeLessThan(500);
      expect([201, 409, 400]).toContain(res.status);
    }

    const created = attempts.filter((r) => r.status === 201);
    expect(created.length).toBeGreaterThanOrEqual(1);

    // The single-room contention case: accepted quantities can never exceed
    // the availability observed before the race, and availability must never
    // go negative while the holds are live.
    const acceptedQuantity = created.reduce(
      (total, res) => total + Number(res.data.data.quantity || 1),
      0
    );
    expect(acceptedQuantity).toBeLessThanOrEqual(initialAvailable);
    const duringRace = await availableBefore();
    expect(duringRace).toBeGreaterThanOrEqual(0);
    expect(duringRace).toBe(initialAvailable - acceptedQuantity);

    // Release everything we created and confirm the exact availability returns.
    await Promise.all(created.map((r) => client.delete(`/hold/${r.data.data.holdId}`)));
    expect(await availableBefore()).toBe(initialAvailable);

    // Inventory must be usable afterwards (no leaked/negative held count).
    const after = await createHold(client, ctx);
    expect(after.status).toBe(201);
    await client.delete(`/hold/${after.data.data.holdId}`);
    expect(await availableBefore()).toBe(initialAvailable);
  });
});

describe('F5. Parallel identical booking submissions', () => {
  test('same Idempotency-Key in parallel yields a single booking', async () => {
    const fresh = await freshHold(guest);
    const holdId = fresh.holdId;
    const key = uuid();

    const [a, b] = await Promise.all([
      createBooking(api(guest), holdId, { idempotencyKey: key }),
      createBooking(api(guest), holdId, { idempotencyKey: key }),
    ]);

    for (const res of [a, b]) {
      expect(res.status).toBeLessThan(500);
      expect([200, 201, 409]).toContain(res.status);
    }

    const ids = [a, b]
      .filter((r) => r.status === 201 || r.status === 200)
      .map((r) => r.data.data && r.data.data.bookingId)
      .filter(Boolean);
    if (ids.length === 2) {
      expect(ids[0]).toBe(ids[1]);
    }
  });
});

describe('F9. Double cancel', () => {
  test('two cancels of one booking do not 500 (no double release)', async () => {
    const fresh = await freshHold(guest);
    const booking = await createBooking(api(guest), fresh.holdId, {
      idempotencyKey: uuid(),
    });
    const bookingId = booking.data.data.bookingId;

    const quote = await getCancellationQuote(api(guest), bookingId);
    expect(quote.status).toBe(200);
    const quoteId = quote.data.data.quoteId;
    expect(quoteId).toBeTruthy();

    const cancel = () =>
      api(guest).delete(`/bookings/${bookingId}`, {
        data: { quoteId },
        headers: { 'Idempotency-Key': quoteId },
      });
    const [a, b] = await Promise.all([cancel(), cancel()]);

    for (const res of [a, b]) {
      expect(res.status).toBeLessThan(500);
      expect([200, 204, 409]).toContain(res.status);
    }
    // At least one cancel must have succeeded.
    expect([a.status, b.status].some((s) => s === 200 || s === 204)).toBe(true);

    const detail = await api(guest).get(`/bookings/${bookingId}`);
    expect(detail.data.data.status).toBe('cancelled');
  });
});

describe('F3. Idempotent replay (sequential)', () => {
  test('replaying the same key+body returns one stable booking', async () => {
    const fresh = await freshHold(guest);
    const holdId = fresh.holdId;
    const key = uuid();

    const first = await createBooking(api(guest), holdId, { idempotencyKey: key });
    const second = await createBooking(api(guest), holdId, { idempotencyKey: key });
    const third = await createBooking(api(guest), holdId, { idempotencyKey: key });

    expect(first.status).toBe(201);
    expect(second.data.data.bookingId).toBe(first.data.data.bookingId);
    expect(third.data.data.bookingId).toBe(first.data.data.bookingId);
  });
});
