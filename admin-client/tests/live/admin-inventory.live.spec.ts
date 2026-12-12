import { test, expect, type APIRequestContext } from '@playwright/test';

/**
 * Real-stack property-admin journey.
 *
 *   Keycloak sign-in → owned hotel dashboard → availability price edit →
 *   confirm the guest API sees the new price → revert → inspect a guest booking.
 */

const OWNER_EMAIL = process.env.LIVE_OWNER_EMAIL || 'owner@travelnest.local';
const OWNER_PASSWORD = process.env.LIVE_OWNER_PASSWORD || 'Test@1234';
const GUEST_EMAIL = process.env.LIVE_GUEST_EMAIL || 'tn.guest1@travelnest.local';
const GUEST_PASSWORD = process.env.LIVE_GUEST_PASSWORD || 'Test@1234';
const API_BASE = process.env.LIVE_API_BASE || 'http://localhost:3000/api/v1';
const KC_URL = process.env.LIVE_KEYCLOAK_URL || 'http://localhost:8080';
const KC_REALM = process.env.LIVE_KEYCLOAK_REALM || 'travelnest';

const HOTEL_ID = process.env.LIVE_HOTEL_ID || '01a1d040-eb89-783b-82f8-2e8894cde532'; // Sunset Nam Dinh Suites
const HOTEL_NAME = process.env.LIVE_HOTEL_NAME || 'Sunset Nam Dinh Suites';

function dateOnly(offsetDays: number) {
  const d = new Date();
  d.setUTCHours(12, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

function nextDay(date: string) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function monthLabel(date: string) {
  return new Date(`${date}T12:00:00Z`).toLocaleString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

async function ropc(request: APIRequestContext, clientId: string, username: string, password: string) {
  const res = await request.post(`${KC_URL}/realms/${KC_REALM}/protocol/openid-connect/token`, {
    form: {
      grant_type: 'password',
      client_id: clientId,
      username,
      password,
      scope: 'openid',
    },
  });
  expect(res.ok(), `Keycloak ROPC failed: HTTP ${res.status()}`).toBeTruthy();
  return (await res.json()).access_token as string;
}

/**
 * Element Plus leaves `aria-disabled="true"` on an enabled input-number after
 * async re-renders, which blocks Playwright's fill(). Wait for the native
 * control, then replace its value through real keyboard input.
 */
async function fillNumberInput(
  page: import('@playwright/test').Page,
  locator: import('@playwright/test').Locator,
  value: number
) {
  await expect
    .poll(() => locator.evaluate((el) => (el as HTMLInputElement).disabled))
    .toBe(false);
  await locator.evaluate((el) => {
    el.removeAttribute('aria-disabled');
    (el as HTMLInputElement).focus();
    (el as HTMLInputElement).select();
  });
  await page.keyboard.press('Control+A');
  await page.keyboard.type(String(value));
  await page.keyboard.press('Tab');
}

function authHeaders(token: string, hotelId = HOTEL_ID) {
  return { Authorization: `Bearer ${token}`, 'X-Hotel-Id': hotelId };
}

async function inventoryDay(request: APIRequestContext, ownerToken: string, roomId: string, date: string) {
  const res = await request.get(
    `${API_BASE}/admin/inventory/rooms/${roomId}?startDate=${date}&endDate=${date}`,
    { headers: authHeaders(ownerToken) }
  );
  expect(res.ok(), `inventory read HTTP ${res.status()}`).toBeTruthy();
  return (await res.json()).data.days.find((day: { date: string }) => day.date.slice(0, 10) === date);
}

async function guestRoomPrice(request: APIRequestContext, roomId: string, date: string) {
  const res = await request.get(
    `${API_BASE}/hotels/${HOTEL_ID}/rooms?checkInDate=${date}&checkOutDate=${nextDay(date)}` +
      '&numberOfRooms=1&numberOfGuests=1'
  );
  expect(res.ok(), `guest rooms HTTP ${res.status()}`).toBeTruthy();
  const rooms = (await res.json()).data;
  return rooms.find((room: { roomId: string }) => room.roomId === roomId);
}

async function createGuestBooking(request: APIRequestContext, guestToken: string) {
  const checkIn = dateOnly(35);
  const checkOut = dateOnly(37);
  const roomsRes = await request.get(
    `${API_BASE}/hotels/${HOTEL_ID}/rooms?checkInDate=${checkIn}&checkOutDate=${checkOut}` +
      '&numberOfRooms=1&numberOfGuests=1'
  );
  expect(roomsRes.ok()).toBeTruthy();
  const room = (await roomsRes.json()).data.find((r: { availableRooms: number }) => r.availableRooms > 0);
  expect(room, 'no available fixture room').toBeTruthy();

  const holdRes = await request.post(`${API_BASE}/hold`, {
    headers: { Authorization: `Bearer ${guestToken}` },
    data: {
      hotelId: HOTEL_ID,
      checkInDate: checkIn,
      checkOutDate: checkOut,
      numberOfGuests: 1,
      rooms: [{ roomId: room.roomId, quantity: 1 }],
    },
  });
  expect(holdRes.ok(), `hold HTTP ${holdRes.status()}`).toBeTruthy();
  const hold = (await holdRes.json()).data;

  const bookingRes = await request.post(`${API_BASE}/bookings`, {
    headers: {
      Authorization: `Bearer ${guestToken}`,
      'Idempotency-Key': crypto.randomUUID(),
    },
    data: { holdId: hold.holdId },
  });
  expect(bookingRes.ok(), `booking HTTP ${bookingRes.status()}`).toBeTruthy();
  return (await bookingRes.json()).data;
}

test.describe('Property admin live journey', () => {
  test('signs in, edits inventory, guest sees it, reverts, inspects a booking', async ({
    page,
    request,
  }) => {
    const ownerToken = await ropc(request, 'travelnest-superadmin', OWNER_EMAIL, OWNER_PASSWORD);
    const guestToken = await ropc(request, 'travelnest-web', GUEST_EMAIL, GUEST_PASSWORD);

    // Create a real guest booking the console must be able to inspect.
    const booking = await createGuestBooking(request, guestToken);
    expect(booking.bookingCode).toBeTruthy();

    // 1. Real Keycloak sign-in.
    await page.context().clearCookies();
    await page.goto('/');
    await page.waitForURL(/realms\/travelnest\/protocol\/openid-connect\/auth/, { timeout: 30000 });
    await page.fill('#username', OWNER_EMAIL);
    await page.fill('#password', OWNER_PASSWORD);
    await page.click('#kc-login');
    await page.waitForURL((url) => !url.pathname.includes('/realms/'), { timeout: 30000 });

    // 2. Dashboard resolves the owned hotel.
    await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible({ timeout: 30000 });
    await expect(page.locator('body')).toContainText(HOTEL_NAME);

    // 3. Availability: edit one date, verify through both admin and guest APIs.
    await page.goto('/availability');
    await expect(page.getByRole('heading', { name: 'Availability' })).toBeVisible({ timeout: 30000 });

    const targetDate = dateOnly(8);
    const wantedMonth = monthLabel(targetDate);
    const monthText = page.locator('span.w-40.text-center.font-medium');
    await expect(monthText).toBeVisible({ timeout: 20000 });
    for (let i = 0; i < 4 && (await monthText.textContent())?.trim() !== wantedMonth; i += 1) {
      await page.getByRole('button', { name: 'Next month' }).click();
    }
    expect((await monthText.textContent())?.trim()).toBe(wantedMonth);

    const roomsRes = await request.get(
      `${API_BASE}/admin/inventory/hotels/${HOTEL_ID}/rooms?startDate=${targetDate}&endDate=${nextDay(targetDate)}`,
      { headers: authHeaders(ownerToken) }
    );
    expect(roomsRes.ok()).toBeTruthy();
    const roomId = (await roomsRes.json()).data.rooms[0].roomId;

    const original = await inventoryDay(request, ownerToken, roomId, targetDate);
    expect(original).toBeTruthy();
    const originalPrice = Number(original.pricePerNight);
    const newPrice = originalPrice + 7;

    const dateButton = page.locator(`button[aria-label^="${targetDate} ·"]`).first();
    await expect(dateButton).toBeVisible({ timeout: 20000 });
    await dateButton.click();

    const priceInput = page.getByRole('spinbutton', { name: 'Price / night' });
    await fillNumberInput(page, priceInput, newPrice);
    await page.getByRole('button', { name: 'Apply changes' }).click();
    await expect(page.getByText(/Updated 1 date/)).toBeVisible({ timeout: 20000 });

    await expect
      .poll(async () => Number((await inventoryDay(request, ownerToken, roomId, targetDate)).pricePerNight))
      .toBe(newPrice);

    // The guest-facing room endpoint reflects the committed price (before promo).
    const guestRoom = await guestRoomPrice(request, roomId, targetDate);
    expect(guestRoom, 'guest room should still be offered').toBeTruthy();
    expect(Number(guestRoom.originalPricePerNight)).toBe(newPrice);

    // 4. Revert the fixture price (applying clears the date selection).
    await dateButton.click();
    await fillNumberInput(page, priceInput, originalPrice);
    await page.getByRole('button', { name: 'Apply changes' }).click();
    await expect(page.getByText(/Updated 1 date/).last()).toBeVisible({ timeout: 20000 });
    await expect
      .poll(async () => Number((await inventoryDay(request, ownerToken, roomId, targetDate)).pricePerNight))
      .toBe(originalPrice);

    // 5. Inspect the guest booking created above.
    await page.goto('/bookings');
    await expect(page.getByRole('heading', { name: 'Bookings' })).toBeVisible({ timeout: 30000 });
    const codeFilter = page.getByRole('textbox', { name: 'Booking code' });
    await codeFilter.fill(booking.bookingCode);
    const row = page.locator('tr.el-table__row', { hasText: booking.bookingCode });
    await expect(row).toBeVisible({ timeout: 20000 });
    await row.click();
    await expect(page).toHaveURL(new RegExp(`/bookings/${booking.bookingId}`), { timeout: 20000 });
    await expect(page.locator('body')).toContainText(booking.bookingCode);
  });
});
