import { test, expect } from '@playwright/test';

/**
 * Real-stack guest journey (no mocked API, no mocked Keycloak).
 *
 *   sign in via Keycloak → search → hotel/room → hold → checkout → pay →
 *   confirmed booking, then re-read the persisted booking through the API.
 *
 * Requires the local stack described in the plan. Fixtures come from the
 * identity/inventory seeders; this run adds future inventory for Nam Dinh.
 */

const GUEST_EMAIL = process.env.LIVE_GUEST_EMAIL || 'tn.guest1@travelnest.local';
const GUEST_PASSWORD = process.env.LIVE_GUEST_PASSWORD || 'Test@1234';
const KEYCLOAK_URL = process.env.LIVE_KEYCLOAK_URL || 'http://localhost:8080';
const KEYCLOAK_REALM = process.env.LIVE_KEYCLOAK_REALM || 'travelnest';
const KEYCLOAK_CLIENT = process.env.LIVE_KEYCLOAK_CLIENT || 'travelnest-web';
const API_BASE = process.env.LIVE_API_BASE || 'http://localhost:3000/api/v1';

function stayWindow() {
  const checkIn = new Date();
  checkIn.setUTCHours(12, 0, 0, 0);
  checkIn.setUTCDate(checkIn.getUTCDate() + 25);
  const checkOut = new Date(checkIn);
  checkOut.setUTCDate(checkOut.getUTCDate() + 2);
  return {
    checkIn: checkIn.toISOString().slice(0, 10),
    checkOut: checkOut.toISOString().slice(0, 10),
  };
}

async function ropcToken(request) {
  const res = await request.post(
    `${KEYCLOAK_URL}/realms/${KEYCLOAK_REALM}/protocol/openid-connect/token`,
    {
      form: {
        grant_type: 'password',
        client_id: KEYCLOAK_CLIENT,
        username: GUEST_EMAIL,
        password: GUEST_PASSWORD,
        scope: 'openid',
      },
    }
  );
  expect(res.ok(), `Keycloak ROPC failed: HTTP ${res.status()}`).toBeTruthy();
  return (await res.json()).access_token;
}

test.describe('Guest live booking journey', () => {
  test('sign in, search, hold, pay and land on a confirmed booking', async ({ page, request }) => {
    const { checkIn, checkOut } = stayWindow();

    // Start from a clean browser session so the Keycloak redirect is real.
    await page.context().clearCookies();

    // 1. Real Keycloak sign-in through the login page redirect.
    await page.goto('/login');
    await page.waitForURL(/realms\/travelnest\/protocol\/openid-connect\/auth/, {
      timeout: 20000,
    });
    await page.fill('#username', GUEST_EMAIL);
    await page.fill('#password', GUEST_PASSWORD);
    await page.click('#kc-login');
    await page.waitForURL((url) => !url.pathname.includes('/realms/'), { timeout: 30000 });
    await expect(page).not.toHaveURL(/\/login/);

    // 2. Search a known prepay fixture hotel (Sunset Nam Dinh Suites).
    await page.goto(
      `/search?location=Nam%20Dinh&checkInDate=${checkIn}&checkOutDate=${checkOut}` +
        '&adults=1&children=0&rooms=1&numberOfDays=2'
    );
    const hotelLink = page.locator('.result-info h2 a').first();
    await expect(hotelLink).toBeVisible({ timeout: 30000 });
    await expect(hotelLink).toContainText(/Sunset Nam Dinh/i);
    await hotelLink.click();

    // 3. Select one room and create the hold.
    await expect(page).toHaveURL(/\/hotels\//);
    const roomSelect = page.locator('.room-card-price select').first();
    await expect(roomSelect).toBeVisible({ timeout: 30000 });
    await roomSelect.selectOption('1');
    await page.getByRole('button', { name: "I'll book it" }).click();
    await expect(page).toHaveURL(/\/book$/, { timeout: 30000 });

    // 4. Guest details step (the seeded guest has no phone number yet, and its
    // `.local` address is not a Joi-accepted contact email; edit both as a real
    // guest would before continuing).
    const next = page.getByRole('button', { name: 'Next: Final details' });
    await expect(next).toBeVisible({ timeout: 20000 });
    const phone = page.locator('#checkout-phone');
    if (!(await phone.inputValue())) {
      await phone.fill('+84 912 345 678');
    }
    await page.locator('#checkout-email').fill('tn.guest1@travelnest.dev');
    await next.click();

    // 5. Pay (or confirm a pay-at-property stay, which needs no card).
    const payButton = page.getByRole('button', { name: /^Pay$/ });
    const confirmButton = page.getByRole('button', { name: 'Confirm booking' });
    await expect(payButton.or(confirmButton)).toBeVisible({ timeout: 30000 });

    if (await payButton.isVisible()) {
      const cardFrame = page.frameLocator('iframe[title="Secure card payment input frame"]');
      await cardFrame.locator('[name="cardnumber"]').fill('4242424242424242');
      await cardFrame.locator('[name="exp-date"]').fill('12 / 34');
      await cardFrame.locator('[name="cvc"]').fill('123');
      const postal = cardFrame.locator('[name="postal"]');
      if ((await postal.count()) > 0) {
        await postal.fill('10000');
      }
      await payButton.click();
    } else {
      await confirmButton.click();
    }

    // 6. Confirmation page carries the booking code.
    await expect(page).toHaveURL(/\/book\/complete\?.*bookingCode=/, { timeout: 60000 });
    const bookingCode = new URL(page.url()).searchParams.get('bookingCode');
    expect(bookingCode).toBeTruthy();
    await expect(page.locator('body')).toContainText(bookingCode);

    // 7. Verify persisted state independently through the real API.
    const token = await ropcToken(request);
    let status;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const res = await request.get(`${API_BASE}/bookings/code/${bookingCode}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(res.ok(), `booking lookup HTTP ${res.status()}`).toBeTruthy();
      status = (await res.json()).data?.status;
      if (status === 'confirmed') break;
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    expect(status).toBe('confirmed');
  });
});
