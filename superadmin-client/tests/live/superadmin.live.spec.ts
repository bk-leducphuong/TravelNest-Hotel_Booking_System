import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';

/**
 * Real-stack platform-superadmin journey.
 *
 *   Keycloak sign-in → hotels → users → finance → audit, plus a reversible
 *   test-account status change (the platform console is intentionally
 *   read-only, so the change is made at the data layer and read back here).
 */

const ADMIN_EMAIL = process.env.LIVE_PLATFORM_EMAIL || 'admin@travelnest.local';
const ADMIN_PASSWORD = process.env.LIVE_PLATFORM_PASSWORD || 'Test@1234';

const HOTEL_NAME = process.env.LIVE_HOTEL_NAME || 'Sunset Nam Dinh Suites';
const GUEST_EMAIL = process.env.LIVE_GUEST_EMAIL || 'tn.guest1@travelnest.local';
const SECOND_GUEST_EMAIL = process.env.LIVE_GUEST2_EMAIL || 'tn.guest2@travelnest.local';

function mysql(sql: string): string {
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

function setUserStatus(email: string, status: string) {
  mysql(`UPDATE users SET status='${status}' WHERE email='${email}';`);
}

async function login(page: Page) {
  await page.context().clearCookies();
  await page.goto('/');
  await page.waitForURL(/realms\/travelnest\/protocol\/openid-connect\/auth/, { timeout: 30000 });
  await page.fill('#username', ADMIN_EMAIL);
  await page.fill('#password', ADMIN_PASSWORD);
  await page.click('#kc-login');
  await page.waitForURL((url) => !url.pathname.includes('/realms/'), { timeout: 30000 });
}

async function searchAndOpen(page: Page, path: string, searchLabel: string, query: string) {
  await page.goto(path);
  await page.getByLabel(searchLabel).fill(query);
  await page.getByRole('button', { name: 'Apply' }).click();
  // The title link may be a name (users) while the queried value sits in the
  // row subtitle (email), so match the row and then its first link.
  const row = page.locator('tr', { hasText: query }).first();
  await expect(row).toBeVisible({ timeout: 30000 });
  await row.getByRole('link').first().click();
}

test.describe('Platform superadmin live journey', () => {
  test('signs in and inspects hotels, users, finance and audit', async ({ page }) => {
    const originalStatus = mysql(
      `SELECT status FROM users WHERE email='${SECOND_GUEST_EMAIL}';`
    );

    try {
      // 1. Real Keycloak sign-in as platform admin.
      await login(page);
      await expect(page.getByRole('heading', { name: 'Platform overview' })).toBeVisible({
        timeout: 30000,
      });

      // 2. Locate the hotel the property journey edited.
      await searchAndOpen(page, '/hotels', 'Hotel name', HOTEL_NAME);
      await expect(page.locator('body')).toContainText(HOTEL_NAME, { timeout: 30000 });
      await expect(page.locator('body')).toContainText('owner@travelnest.local');

      // 3. Locate the guest account used by the browser/API journeys.
      await searchAndOpen(page, '/users', 'Name or email', GUEST_EMAIL);
      await expect(page.locator('body')).toContainText(GUEST_EMAIL, { timeout: 30000 });

      // 4. Finance and audit surfaces read persisted platform data.
      await page.goto('/finance');
      await expect(page.getByRole('heading', { name: 'Finance summary' })).toBeVisible({
        timeout: 30000,
      });
      await page.goto('/audit');
      await expect(page.getByRole('heading', { name: 'Audit log' })).toBeVisible({
        timeout: 30000,
      });
      await expect(page.getByRole('region').first()).toBeVisible();

      // 5. Reversible test-account action: mark a test guest banned, confirm the
      // console reflects the persisted status, then restore it.
      setUserStatus(SECOND_GUEST_EMAIL, 'banned');
      await page.goto('/users');
      await page.getByLabel('Name or email').fill(SECOND_GUEST_EMAIL);
      await page.getByRole('button', { name: 'Apply' }).click();
      const row = page.locator('tr', { hasText: SECOND_GUEST_EMAIL });
      await expect(row).toBeVisible({ timeout: 30000 });
      await expect(row).toContainText('Banned');
    } finally {
      setUserStatus(SECOND_GUEST_EMAIL, originalStatus || 'active');
    }
  });
});
