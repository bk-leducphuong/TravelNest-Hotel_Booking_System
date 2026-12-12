/**
 * Worker-driven hold expiry against the live stack.
 *
 * Creates a real hold, moves only that hold's expiry into the past (test-owned
 * row), then polls until the BullMQ worker releases it and inventory returns.
 * This exercises the scan without waiting for a production-length TTL.
 */
const { execFileSync } = require('node:child_process');
const { getToken, api, discoverHotelRoom, createHold } = require('./helpers');

jest.setTimeout(150000);

let guest;

function mysql(sql) {
  return execFileSync(
    'docker',
    [
      'exec',
      'travelnest-mysql',
      'sh',
      '-c',
      `mysql -uroot -p"$MYSQL_ROOT_PASSWORD" travelnest -N -e "${sql}"`,
    ],
    { encoding: 'utf8' }
  ).trim();
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

beforeAll(async () => {
  guest = await getToken();
});

describe('M. Worker hold expiry', () => {
  test('an expired hold is released by the worker and inventory is restored', async () => {
    const client = api(guest);
    const ctx = await discoverHotelRoom(guest);
    const roomParams = {
      checkInDate: ctx.checkIn,
      checkOutDate: ctx.checkOut,
      numberOfRooms: 1,
      numberOfGuests: 1,
    };
    const available = async () => {
      const res = await client.get(`/hotels/${ctx.hotelId}/rooms`, { params: roomParams });
      expect(res.status).toBe(200);
      const room = (res.data.data || []).find(
        (item) => (item.roomId || item.room_id) === ctx.roomId
      );
      return Number(room?.availableRooms ?? room?.available_rooms ?? 0);
    };

    const before = await available();
    const hold = await createHold(client, ctx);
    expect(hold.status).toBe(201);
    const holdId = hold.data.data.holdId;
    expect(await available()).toBe(before - 1);

    mysql(`UPDATE holds SET expires_at = NOW() - INTERVAL 2 MINUTE WHERE id = '${holdId}';`);

    let status;
    const deadline = Date.now() + 120000;
    while (Date.now() < deadline) {
      const res = await client.get(`/hold/${holdId}`);
      status = res.data?.data?.status;
      if (status && status !== 'active') break;
      await sleep(2000);
    }
    expect(status).toBe('expired');

    // The worker must return the held room to availability exactly once.
    let restored = -1;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      restored = await available();
      if (restored === before) break;
      await sleep(1000);
    }
    expect(restored).toBe(before);
  });
});
