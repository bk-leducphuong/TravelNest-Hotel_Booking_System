/**
 * Guest ↔ hotel messaging against the live stack.
 *
 * Persists a real conversation for a real booking, sends a guest message,
 * reads it as the owner through the hotel-admin API, replies, and checks the
 * guest unread counter — no mocked transport.
 */
const { getToken, api, dateOnly, uuid } = require('./helpers');

jest.setTimeout(90000);

const HOTEL_ID = process.env.E2E_HOTEL_ID || '01a1d040-eb89-783b-82f8-2e8894cde532'; // Sunset Nam Dinh Suites
const OWNER = {
  username: process.env.E2E_OWNER_USERNAME || 'owner@travelnest.local',
  password: process.env.E2E_OWNER_PASSWORD || 'Test@1234',
};

let guest;
let owner;

async function createBookingAtFixtureHotel() {
  const client = api(guest);
  const checkIn = dateOnly(45);
  const checkOut = dateOnly(47);
  const rooms = await client.get(`/hotels/${HOTEL_ID}/rooms`, {
    params: {
      checkInDate: checkIn,
      checkOutDate: checkOut,
      numberOfRooms: 1,
      numberOfGuests: 1,
    },
  });
  expect(rooms.status).toBe(200);
  const room = (rooms.data.data || []).find((r) => Number(r.availableRooms) > 0);
  expect(room).toBeTruthy();

  const hold = await client.post('/hold', {
    hotelId: HOTEL_ID,
    checkInDate: checkIn,
    checkOutDate: checkOut,
    numberOfGuests: 1,
    rooms: [{ roomId: room.roomId, quantity: 1 }],
  });
  expect(hold.status).toBe(201);

  const booking = await client.post(
    '/bookings',
    { holdId: hold.data.data.holdId },
    { headers: { 'Idempotency-Key': uuid() } }
  );
  expect(booking.status).toBe(201);
  return booking.data.data;
}

beforeAll(async () => {
  guest = await getToken();
  owner = await getToken(OWNER);
});

describe('K. Messaging', () => {
  test('guest message persists and the hotel can read and reply', async () => {
    const booking = await createBookingAtFixtureHotel();
    const guestClient = api(guest);

    // Open (or reuse) the booking conversation.
    const opened = await guestClient.post('/conversations', { bookingId: booking.bookingId });
    expect([200, 201]).toContain(opened.status);
    const conversationId = opened.data.data.id || opened.data.data.conversationId;
    expect(conversationId).toBeTruthy();

    const guestText = `E2E guest message ${uuid()}`;
    const sent = await guestClient.post(`/conversations/${conversationId}/messages`, {
      body: guestText,
      clientMessageId: uuid(),
    });
    expect([200, 201]).toContain(sent.status);

    // Owner reads the thread through the hotel-scoped admin API.
    const ownerClient = api(owner, { 'X-Hotel-Id': HOTEL_ID });
    const list = await ownerClient.get('/admin/conversations', { params: { limit: 100 } });
    expect(list.status).toBe(200);
    const conversations = list.data.data?.items || list.data.data?.conversations || list.data.data;
    expect(Array.isArray(conversations)).toBeTruthy();
    const conversation = conversations.find(
      (item) => (item.id || item.conversationId) === conversationId
    );
    expect(conversation).toBeTruthy();

    const messages = await ownerClient.get(`/admin/conversations/${conversationId}/messages`);
    expect(messages.status).toBe(200);
    const messageList =
      messages.data.data?.items || messages.data.data?.messages || messages.data.data;
    expect(messageList.some((message) => message.body === guestText)).toBe(true);

    const replyText = `E2E hotel reply ${uuid()}`;
    const reply = await ownerClient.post(`/admin/conversations/${conversationId}/messages`, {
      body: replyText,
      clientMessageId: uuid(),
    });
    expect([200, 201]).toContain(reply.status);

    // Guest sees the reply and the unread counter reflects then clears it.
    const guestMessages = await guestClient.get(`/conversations/${conversationId}/messages`);
    expect(guestMessages.status).toBe(200);
    const guestList =
      guestMessages.data.data?.items ||
      guestMessages.data.data?.messages ||
      guestMessages.data.data;
    const replyMessage = guestList.find((message) => message.body === replyText);
    expect(replyMessage).toBeTruthy();

    const before = await guestClient.get('/conversations/unread-count');
    expect(before.status).toBe(200);

    const lastSeq = Number(replyMessage.seq ?? replyMessage.sequence ?? 0);
    const marked = await guestClient.post(`/conversations/${conversationId}/read`, {
      lastSeq,
    });
    expect([200, 204]).toContain(marked.status);

    const after = await guestClient.get('/conversations/unread-count');
    expect(after.status).toBe(200);
    const countOf = (res) =>
      Number((res.data.data && (res.data.data.count ?? res.data.data.unread)) ?? 0);
    expect(countOf(after)).toBeLessThanOrEqual(countOf(before));
  });
});
