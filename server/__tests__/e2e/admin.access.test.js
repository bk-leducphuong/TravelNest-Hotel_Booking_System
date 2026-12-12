/**
 * Hotel-admin access isolation against the live stack.
 *
 * Proves the server, not just the console UI, enforces hotel scope and role
 * permissions: a different hotel owner cannot touch this hotel, and restricted
 * staff cannot call mutations their role does not grant.
 */
const { getToken, api, uuid } = require('./helpers');

jest.setTimeout(60000);

const HOTEL_A = process.env.E2E_HOTEL_ID || '01a1d040-eb89-783b-82f8-2e8894cde532'; // Sunset Nam Dinh Suites

const OWNER = { username: 'owner@travelnest.local', password: 'Test@1234' };
const OWNER_B = { username: 'tn.ownerb@travelnest.local', password: 'Test@1234' };
const MANAGER = { username: 'manager@travelnest.local', password: 'Test@1234' };
const STAFF = { username: 'staff@travelnest.local', password: 'Test@1234' };

let owner;
let ownerB;
let manager;
let staff;

function adminClient(token, hotelId = HOTEL_A) {
  return api(token, { 'X-Hotel-Id': hotelId });
}

beforeAll(async () => {
  [owner, ownerB, manager, staff] = await Promise.all([
    getToken(OWNER),
    getToken(OWNER_B),
    getToken(MANAGER),
    getToken(STAFF),
  ]);
});

describe('L. Hotel-admin access isolation', () => {
  test('owner B cannot read or change hotel A resources', async () => {
    const client = adminClient(ownerB);

    const hotel = await client.get(`/admin/hotels/${HOTEL_A}`);
    expect([403, 404]).toContain(hotel.status);

    const rooms = await client.get(`/admin/inventory/hotels/${HOTEL_A}/rooms`);
    expect([403, 404]).toContain(rooms.status);

    const bookings = await client.get('/admin/bookings', { params: { hotelId: HOTEL_A } });
    expect([403, 404]).toContain(bookings.status);
  });

  test('manager cannot manage hotel staff', async () => {
    const res = await adminClient(manager).post(`/admin/hotels/${HOTEL_A}/staff`, {
      email: `e2e-${uuid()}@travelnest.dev`,
      roleId: uuid(),
    });
    expect(res.status).toBe(403);
  });

  test('staff cannot update the hotel or cancel a booking', async () => {
    const client = adminClient(staff);

    const hotelUpdate = await client.patch(`/admin/hotels/${HOTEL_A}`, { name: 'Nope' });
    expect(hotelUpdate.status).toBe(403);

    const cancel = await client.post(`/admin/bookings/${uuid()}/cancel`, {});
    expect(cancel.status).toBe(403);
  });

  test('owner and manager retain their legitimate access', async () => {
    const ownerHotel = await adminClient(owner).get(`/admin/hotels/${HOTEL_A}`);
    expect(ownerHotel.status).toBe(200);

    const managerInventory = await adminClient(manager).get(
      `/admin/inventory/hotels/${HOTEL_A}/rooms`
    );
    expect(managerInventory.status).toBe(200);
  });
});
