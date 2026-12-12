# Trestay Server (API & Workers)

The Trestay server is the backend API and background worker layer for the Trestay hotel booking platform.
It powers search, bookings, reviews, notifications, payments, and analytics for both the user-facing and admin applications.

## Tech Stack

- **Runtime**: Node.js (CommonJS)
- **Framework**: Express.js
- **Database**: MySQL with Sequelize ORM
- **Caching & Queues**:
  - Redis (caching, rate limiting, queues, realtime fanout)
  - BullMQ for background jobs (booking expiry, hold expiry, hotel snapshots, etc.)
- **Search & Analytics**:
  - MySQL-only hotel search (denormalized `hotel_search_snapshots` + daily `room_inventory`)
  - MySQL analytics event tables (`analytics_search_logs`, `analytics_hotel_view_events`)
- **Storage**: MinIO / S3-compatible storage for media
- **Auth & Security**:
  - Keycloak OIDC access tokens, verified through JWKS or a configured public key
  - Global and hotel-scoped roles and permissions
  - Security headers, rate limiting, and request validation with Joi
- **Payments & Integrations**:
  - Stripe (payments, webhooks, refunds, payouts, ledger)
  - Infobip (SMS)
  - Nodemailer (email)
- **Realtime**: Socket.IO (notifications and live updates)
- **Messaging**: in-process event bus + Redis pub/sub for realtime socket hints
- **Logging**: Pino + structured JSON logs

## Architecture

See the [architecture and debugging map](docs/architecture.md) for diagrams of
the running system, request flow, booking/payment flow, and notification workers,
plus a symptom-to-file lookup.

Business features live in `modules/`; shared runtime code lives in `platform/`.
Start at `routes/index.js` for API mounts or `workers/index.js` for workers.

Use `platform/` for runtime capabilities, `shared/` for pure code used across
features, and module-local files for feature-specific constants and helpers.
Authentication and HTTP middleware live beside their platform capability.
The four import aliases are `@modules`, `@platform`, `@routes`, and `@shared`.
The database registry is implemented directly in `platform/database/index.js`.

All features use the same simple folder layout, with subfolders only where needed:

```text
modules/<feature>/
  index.js                 # public interface for other modules
  *.routes.js              # guest/admin endpoints
  *.controller.js          # HTTP request and response handling
  *.schema.js              # Joi validation
  services/                # business operations, grouped by subject
  repositories/            # database queries
  models/                  # Sequelize model definitions
  rules/                   # pure business rules
  adapters/                # provider/storage/realtime integrations
  events/                  # event subscribers
  jobs/                    # queues and worker factories
```

For example, Catalog policy management is in
`modules/catalog/services/admin-policies.service.js`, and its queries are in
`modules/catalog/repositories/hotel/policies.js`. Related small operations share
a subject service; complex workflows keep separate files. Payment webhook
handlers and booking expiry workflows have focused subfolders within `services/`.
Tests mirror the feature layout under `__tests__/unit/modules/<feature>/`.

```mermaid
flowchart LR
  subgraph Clients
    UC["User Client (Vue 3)"] --> API
    AC["Admin Client (Nuxt 4)"] --> API
  end

  subgraph Core
    API["Express API\n(server.js)"] --> MQ["Redis + BullMQ"]
    API --> DB[(MySQL)]
    API --> RDS[(Redis)]
    API --> MINIO[(MinIO / S3)]
  end

  MQ --> W["Workers\n(BullMQ workers)"]

  API --> STRIPE[[Stripe]]
  API --> SMS[[Infobip SMS]]
  API --> MAIL[[SMTP / Nodemailer]]
```

## Getting Started

Run these commands from the repository root. Use Node.js 20+ and Yarn 4
(the repository pins Yarn 4.13.0). Local services are MySQL, Redis, MinIO,
Keycloak, and optionally Mailpit.

```bash
yarn install
```

Create `server/.env.development` from [`.env.format`](.env.format) for a new
checkout. The API and worker load `.env.${NODE_ENV}` from the server directory;
development commands set `NODE_ENV=development`.

Configure:

- MySQL: `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`.
- Redis: `REDIS_HOST`, `REDIS_PORT`, and credentials when enabled.
- Keycloak: `KEYCLOAK_ISSUER`, `KEYCLOAK_AUDIENCE`, and either
  `KEYCLOAK_JWKS_URI` or a valid `KEYCLOAK_PUBLIC_KEY_PEM`.
- Object storage: the `MINIO_*` connection/bucket settings, including when using
  a compatible S3 provider.
- Integrations as needed: Stripe keys and webhook secret, SMTP, and SMS settings.

Use root `make infra-*` helpers to inspect local services. The environment
reference documents additional worker and integration options.

### Database and seed data

```bash
yarn workspace @travelnest/server migrate
yarn workspace @travelnest/server seed:all:quick
```

Migrations own the schema. The DDL snapshot is
`infra/database/schema/baseline.sql`; `db:schema:dump` regenerates it, while
`schema:check` checks migrations against model definitions using temporary
MySQL databases. See [scripts](scripts/README.md) for these maintenance tasks.

Use `seed:all` or a specific `seed:*` command for custom seed data.
`seed:all:clear` clears and reseeds application data; `seed:clear` also removes
seed media. There are no Sequelize CLI seed migrations or seed undo commands.
See [seeders](seeders/README.md) for individual resources and options.

Optional analytics data:

```bash
yarn workspace @travelnest/server analytics:seed:search_logs
yarn workspace @travelnest/server analytics:seed:hotel_views
```

### API and worker

```bash
yarn dev:server
yarn dev:bullmq-worker
```

The API defaults to `http://localhost:3000`, configurable with `PORT`. This is
plain CommonJS JavaScript and has no compilation/build step. Production images
install the runtime dependencies and start `server.js`; deployments follow
[the Argo CD workflow](../deploy/docs/CICD.md).

### Authentication

Clients sign in through Keycloak and send `Authorization: Bearer <access-token>`.
`GET /api/v1/auth/session` returns the current application session view;
`GET /api/v1/user` returns the authenticated user profile. Keycloak owns login,
registration, social-provider flows, and logout.

## Testing

```bash
# Default: unit tests, with external services mocked
yarn workspace @travelnest/server test

# Disposable MySQL/Redis integration tests; requires Docker
yarn workspace @travelnest/server test:integration

# Live local API + Keycloak + seeded users
yarn workspace @travelnest/server test:e2e
```

Integration and live E2E tests are separate suites. Each Jest config controls its
own timeout. Watch, coverage, and CI commands also target unit tests:
`test:watch`, `test:coverage`, and `test:ci`.

Live E2E configuration is loaded from `server/.env.development` and may be
overridden with `E2E_BASE_URL`, `E2E_KEYCLOAK_URL`, `E2E_KEYCLOAK_REALM`,
`E2E_KEYCLOAK_CLIENT`, `E2E_USERNAME`, `E2E_PASSWORD`, `E2E_USERNAME_B`, and
`E2E_PASSWORD_B`. The API URL includes `/api/v1`. The Keycloak client must allow
direct access grants for the seeded accounts. Payment cases additionally need
Stripe test credentials and webhook forwarding to the running API.

The E2E setup validates configuration before collecting authenticated results;
it does not provision the live stack. See [the testing guide](../wiki/Testing.md).

## Linting and Formatting

```bash
yarn workspace @travelnest/server lint
yarn workspace @travelnest/server lint:fix
yarn workspace @travelnest/server format
```

## Project Structure

```
server/
├── app.js               Express setup and route mounting
├── server.js            API process entry point
├── modules/             Feature-owned routes, services, queries, models, rules
├── platform/
│   ├── auth/            Authentication, JWTs, roles, permissions, session context
│   ├── http/            Validation, errors, rate limiting, uploads, OpenAPI
│   ├── database/        Model registry, connection, runtime and CLI options
│   ├── logging/         Logger and redaction
│   ├── storage/         Object storage client and operations
│   ├── health/          Probes and dependency checks
│   ├── metrics/         Metrics registry, instruments, and HTTP endpoint
│   ├── events/          Domain event bus and publishing
│   ├── realtime/        Socket.IO server, namespaces, transports
│   ├── audit/           Audit records
│   ├── internal/        Maintenance task argument builders and runner
│   └── *.js             Environment, Redis, BullMQ, and Stripe setup
├── routes/              API mounts, admin mounts, admin session endpoint
├── shared/              Pure code used across features
├── workers/             Worker process entry point
├── infra/               Dockerfiles, database migrations, local services
├── scripts/             Maintenance commands grouped by task; see scripts/README.md
├── seeders/             Feature seeders, bulk pipeline, image fixtures; see seeders/README.md
├── docs/                OpenAPI documentation
└── __tests__/           Unit and integration tests
```

## Scripts and seed data

Use [scripts/README.md](scripts/README.md) to find maintenance tasks and
[seeders/README.md](seeders/README.md) to find data creation tools. Use the
`seed:*` package commands for data creation. Unsupported backend build and
Sequelize CLI seed aliases have been removed. `seeders/index.js` is the default
data runner; `seeders/images.js` is the direct image-upload runner.

## Roadmap

- [ ] Expand API documentation with full OpenAPI/Swagger coverage.
- [ ] Add more integration tests for payments, notifications, and analytics.
- [ ] Implement feature flags for gradual rollout of new features.
- [ ] Introduce per-tenant and per-user rate limiting strategies.
- [ ] Improve observability (structured logs, metrics, and tracing across services).
- [ ] Add background jobs for heavy reporting and data exports.

---

📖 See the **[Wiki: Backend Development](https://github.com/bk-leducphuong/Trestay/wiki/Backend-Development)** and **[Wiki: API Reference](https://github.com/bk-leducphuong/Trestay/wiki/API-Reference)** for more details.

### Analytics contention controls

Analytics ingestion remains asynchronous and best-effort. The API buffers up to
`ANALYTICS_INGESTION_BATCH_SIZE` events (default 100) or
`ANALYTICS_INGESTION_FLUSH_MS` (default 1000 ms). Trending cache refreshes are
coalesced within and across API replicas, with a bounded stale-list fallback.

Retention is paced and bounded per table by `ANALYTICS_PURGE_BATCH_SIZE` (1000),
`ANALYTICS_PURGE_MAX_BATCHES` (200), `ANALYTICS_PURGE_MAX_DURATION_MS` (30000),
and `ANALYTICS_PURGE_BATCH_DELAY_MS` (50). The elapsed-time budget is checked
between statements, not a SQL cancellation timeout. Monitor `moreMayRemain`
and the age of expired rows; capped passes must eventually catch up.

`ANALYTICS_INGESTION_ENABLED=false` (API) and
`ANALYTICS_PURGE_ENABLED=false` (worker) are diagnostic ablation controls. Both
are enabled by default and must be enabled for normal-operation capacity claims.
See [the lab validation protocol](../loadtest/experiments/analytics-contention.md).
