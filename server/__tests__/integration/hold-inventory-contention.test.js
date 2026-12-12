/**
 * Inventory contention with real MySQL transactions and locks.
 *
 * These tests exist because a load-test run found a real oversell: ten guests
 * could all hold the last room, because availability was a read-then-write check.
 * The fix moved the guard into the UPDATE's WHERE clause; these tests prove the
 * guard holds under genuine concurrent transactions, not just sequential calls.
 */

const db = require('@platform/database');
const { uuidv7 } = require('uuidv7');
const holdService = require('@modules/booking/services/hold.service');

const CHECK_IN = '2999-03-01';
const CHECK_OUT = '2999-03-03';

let hotel;
let room;

async function seedInventory(totalRooms) {
  hotel = await db.hotels.create({
    name: `Hold contention hotel ${uuidv7()}`,
    latitude: 1,
    longitude: 1,
    status: 'active',
  });
  room = await db.rooms.create({
    hotel_id: hotel.id,
    room_name: 'Hold contention room',
    quantity: totalRooms,
    status: 'active',
  });

  for (const date of ['2999-03-01', '2999-03-02']) {
    await db.room_inventory.create({
      room_id: room.id,
      date,
      total_rooms: totalRooms,
      booked_rooms: 0,
      held_rooms: 0,
      status: 'open',
      price_per_night: 100,
      currency: 'USD',
    });
  }
}

async function createUsers(count) {
  return Promise.all(
    Array.from({ length: count }, () =>
      db.users.create({
        email: `${uuidv7()}@example.com`,
        first_name: 'Contention',
        last_name: 'Guest',
        status: 'active',
      })
    )
  );
}

function hold(userId) {
  return holdService.createHold({
    userId,
    hotelId: hotel.id,
    checkInDate: CHECK_IN,
    checkOutDate: CHECK_OUT,
    numberOfGuests: 1,
    rooms: [{ roomId: room.id, quantity: 1 }],
    currency: 'USD',
  });
}

async function inventoryRows() {
  return db.room_inventory.findAll({ where: { room_id: room.id }, order: [['date', 'ASC']] });
}

afterAll(async () => {});

it('ten concurrent guests cannot hold the last room', async () => {
  await seedInventory(1);
  const users = await createUsers(10);

  const results = await Promise.allSettled(users.map((user) => hold(user.id)));

  const accepted = results.filter((result) => result.status === 'fulfilled');
  const rejected = results.filter((result) => result.status === 'rejected');

  expect(accepted).toHaveLength(1);
  expect(rejected).toHaveLength(9);
  for (const rejection of rejected) {
    expect(rejection.reason.code).toBe('ROOMS_NOT_AVAILABLE');
    expect(rejection.reason.statusCode).toBe(409);
  }

  const rows = await inventoryRows();
  expect(rows.map((row) => row.held_rooms)).toEqual([1, 1]);
  expect(await db.holds.count({ where: { hotel_id: hotel.id, status: 'active' } })).toBe(1);
});

it('twenty concurrent guests cannot take more than the five rooms for sale', async () => {
  await seedInventory(5);
  const users = await createUsers(20);

  const results = await Promise.allSettled(users.map((user) => hold(user.id)));
  const accepted = results.filter((result) => result.status === 'fulfilled');
  const rejected = results.filter((result) => result.status === 'rejected');

  expect(accepted).toHaveLength(5);
  expect(rejected).toHaveLength(15);
  expect(rejected.every((result) => result.reason.code === 'ROOMS_NOT_AVAILABLE')).toBe(true);

  const rows = await inventoryRows();
  expect(rows.map((row) => row.held_rooms)).toEqual([5, 5]);
  expect(await db.holds.count({ where: { hotel_id: hotel.id, status: 'active' } })).toBe(5);
});

it('releasing a hold twice decrements held inventory exactly once', async () => {
  await seedInventory(1);
  const [user] = await createUsers(1);
  const created = await hold(user.id);

  const results = await Promise.allSettled([
    holdService.releaseHold(created.holdId, user.id, 'released'),
    holdService.releaseHold(created.holdId, user.id, 'released'),
  ]);

  const fulfilled = results.filter((result) => result.status === 'fulfilled');
  expect(fulfilled).toHaveLength(1);

  const rows = await inventoryRows();
  expect(rows.map((row) => row.held_rooms)).toEqual([0, 0]);

  const stored = await db.holds.findByPk(created.holdId);
  expect(stored.status).toBe('released');
});

afterAll(require('./cleanup').closeAppResources);
