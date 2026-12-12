import { defineConfig, devices } from '@playwright/test';

/**
 * Live-stack guest journeys.
 *
 * Unlike `playwright.config.js` (which mocks the API and Keycloak), this config
 * drives the real Vite dev server, real Keycloak login and the real API. Start
 * the full local stack first:
 *
 *   yarn dev:server
 *   yarn dev:guest
 *   stripe listen --forward-to http://localhost:3000/api/v1/webhooks/stripe
 *
 * Then run: `yarn workspace @travelnest/client test:e2e:live`.
 */
export default defineConfig({
  testDir: './tests/live',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120000,
  expect: { timeout: 15000 },
  use: {
    baseURL: process.env.LIVE_GUEST_BASE_URL || 'http://localhost:5173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
