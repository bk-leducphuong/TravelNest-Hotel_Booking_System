import { defineConfig, devices } from '@playwright/test';

/**
 * Live-stack platform-superadmin journeys. Requires the local stack plus the
 * `travelnest-superadmin` Keycloak client.
 *
 * Run: `yarn workspace @travelnest/superadmin-client test:e2e:live`
 */
export default defineConfig({
  testDir: './tests/live',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120000,
  expect: { timeout: 15000 },
  use: {
    baseURL: process.env.LIVE_SUPERADMIN_BASE_URL || 'http://localhost:8100',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
