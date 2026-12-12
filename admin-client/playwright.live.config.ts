import { defineConfig, devices } from '@playwright/test';

/**
 * Live-stack property-admin journeys. Requires the local stack:
 *   yarn dev:server / yarn dev:admin / Keycloak / MySQL / Redis.
 *
 * Run: `yarn workspace @travelnest/admin-client test:e2e:live`
 */
export default defineConfig({
  testDir: './tests/live',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120000,
  expect: { timeout: 15000 },
  use: {
    baseURL: process.env.LIVE_ADMIN_BASE_URL || 'http://localhost:8000',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
