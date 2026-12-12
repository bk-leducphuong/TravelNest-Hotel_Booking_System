# Testing

---

## Server Tests (`server/`)

**Framework**: Jest with Testcontainers for integration tests

Run from the repository root:

```bash
# Default unit suite, with external services mocked
yarn workspace @travelnest/server test

# Integration tests using disposable MySQL/Redis containers (Docker required)
yarn workspace @travelnest/server test:integration

# Live API + Keycloak + seeded accounts
yarn workspace @travelnest/server test:e2e

# Unit coverage and CI
yarn workspace @travelnest/server test:coverage
yarn workspace @travelnest/server test:ci
```

The base config collects unit tests only. Integration and live E2E suites have
separate configs, each with a 60-second timeout; individual suites can override
that limit. Shared setup leaves config timeouts intact.

Live tests read `server/.env.development`. `E2E_BASE_URL` defaults to the local API
including `/api/v1`. Keycloak settings fall back to `KEYCLOAK_BASE_URL`,
`KEYCLOAK_REALM`, and `KEYCLOAK_CLIENT_ID`, or explicit `E2E_KEYCLOAK_*` values.
Set `E2E_USERNAME`/`E2E_PASSWORD` and `E2E_USERNAME_B`/`E2E_PASSWORD_B` for two
seeded accounts. Payment scenarios also need Stripe test credentials and webhook
forwarding. Configuration is checked once before any HTTP tests run.

### Test structure

```text
server/__tests__/
  unit/                  Isolated controller, service, repository, platform tests
  integration/           Testcontainers API/database/SMTP tests and lifecycle
  e2e/                   Live-stack HTTP tests, configuration, and helpers
  fixtures/              Test data builders
  mocks/                 Shared mock implementations
  setup.js               Logger mocks and request/response helpers
```

---

## User Client Tests (`client/`)

**Framework**: Vitest (unit/component) + Playwright (E2E)

```bash
cd client

# All tests (Vitest)
npm run test

# Unit tests
npm run test:unit

# Component tests
npm run test:component

# E2E tests (Playwright)
npm run test:e2e
```

---

## Admin Client Tests (`admin-client/`)

**Framework**: Vitest + @vue/test-utils (unit), @nuxt/test-utils (integration), Playwright (E2E)

```bash
cd admin-client

# All tests (shortcut)
npm run test

# Unit tests
npm run test:unit

# Nuxt integration tests
npm run test:nuxt

# E2E tests (Playwright)
npm run test:e2e

# E2E with UI mode
npm run test:e2e:ui
```

---

## Running Tests from Root

```bash
# Test all packages
yarn test

# Test specific workspace
yarn workspace @travelnest/server test:unit
yarn workspace @travelnest/client test:component
yarn workspace @travelnest/admin-client test:nuxt
```

---

## Coverage Goals

The project aims for 80%+ coverage on:

- Statements
- Functions
- Lines
- Branches

Jest checks the configured thresholds when coverage is collected. The backend
workflow currently treats coverage reporting as advisory.
