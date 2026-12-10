# TravelNest Agent Guide

This file is for AI coding agents working in the TravelNest monorepo. Use it as the first stop before changing code.

## Project Overview

TravelNest (Trestay) is a full-stack hotel booking platform with separate user, admin, superadmin, backend, and load-test packages.

- `client/`: user-facing Vue 3 + Vite app.
- `admin-client/`: property owner/admin Nuxt 4 app.
- `superadmin-client/`: platform superadmin Nuxt 4 app.
- `server/`: Express API, background workers, data access, integrations, and infrastructure scripts.
- `loadtest/`: k6 load-testing harness, scenarios, experiments, and reports.
- `deploy/`: Kubernetes manifests, Argo CD GitOps, host bootstrap tooling, and Terraform.
- `docs/` and `wiki/`: project documentation and migration notes.

The repository uses Yarn workspaces at the root, but individual package READMEs also show `npm` commands. Prefer root workspace scripts when operating from the repo root.

## Root Commands

Run from the repository root:

```bash
yarn install
yarn dev:server
yarn dev:guest
yarn dev:admin
yarn dev:superadmin
yarn dev:bullmq-worker
yarn build:server
yarn build:guest
yarn build:admin
yarn build:superadmin
yarn lint
yarn lint:fix
yarn test
```

Target a workspace directly when needed:

```bash
yarn workspace @travelnest/server test:unit
yarn workspace @travelnest/server test:integration
yarn workspace @travelnest/client test:unit
yarn workspace @travelnest/client test:e2e
yarn workspace @travelnest/admin-client typecheck
yarn workspace @travelnest/admin-client test:unit
yarn workspace @travelnest/superadmin-client typecheck
yarn workspace @travelnest/superadmin-client test:unit
```

Node.js `>=20` and Yarn Berry `>=4` (`yarn@4.13.0`) are expected.

## Environment Files

Use the format/example files as references. Do not commit real secrets.

- `server/.env.format`: API, MySQL, Redis, MinIO, Stripe, SMTP, OAuth, worker settings.
- `client/.env.format`: Vite variables such as `VITE_SERVER_HOST`, `VITE_STRIPE_PUBLIC_KEY`, `VITE_MINIO_URL`.
- `admin-client/.env.example`: currently shows `NITRO_PUBLIC_API_BASE`, while `admin-client/nuxt.config.ts` reads `NUXT_PUBLIC_API_BASE`; check both before changing config.
- `superadmin-client/.env.example`: Nuxt runtime config plus Keycloak settings for the platform console.

The server loads `.env.${NODE_ENV}` in `server/server.js`; development usually means `server/.env.development`.

## Environment & Access Map

Pick the tool that matches the environment you mean. The full procedures live in
the project skills — load them on demand instead of guessing.

| Environment                              | How to reach it                                                         | Details                        |
| ---------------------------------------- | ----------------------------------------------------------------------- | ------------------------------ |
| Local dev services (MySQL, Redis, MinIO) | `make infra-*` (loads `server/.env.development`)                        | skill `travelnest-local-infra` |
| Local Kubernetes (k3d)                   | `KUBECONFIG=~/.kube/travelnest-local.yaml kubectl ...`                  | skill `travelnest-local-infra` |
| Prod VPS (Hetzner CAX21)                 | `ssh hetzner` (deploy user) / `ssh hetzner-root`                        | skill `travelnest-prod-ops`    |
| Prod k3s cluster                         | `kubectl` / `argocd` **over ssh** (no prod kubeconfig locally)          | skill `travelnest-prod-ops`    |
| Prod MySQL / Redis                       | `cloudflared access tcp` + creds from gitignored `deploy/k8s/.env.prod` | skill `travelnest-prod-ops`    |
| Prod deploys                             | Argo CD GitOps only — never `kubectl apply` by hand                     | `deploy/docs/CICD.md`          |
| Grafana Cloud                            | `gcx` CLI; token sealed in `deploy/k8s/monitoring/secrets/`             | skill `travelnest-prod-ops`    |
| Hetzner / Cloudflare                     | `hcloud`, `cf`, `cloudflared`                                           | skill `travelnest-prod-ops`    |

Installed on this machine: `mysql`, `redis-cli`, `stripe`,
`cloudflared`, `hcloud`, `cf`, `kubectl`, `argocd`, `k3d`, `kustomize`,
`kubeconform`, `ksops`, `sops`, `age`, `gcx`, `docker`, `aws`, `jq`.

Not installed (use the fallbacks in the skills): `mc` (MinIO client), `k3s`,
`helm`, `grafana-cli`, `yq`.

## Agent Guardrails

- **Never commit secrets.** The Playwright MCP token lives in the gitignored
  `.opencode/secrets/playwright-token.txt`; prod/local values live in the
  gitignored `deploy/k8s/.env.prod` and `.env.local`. Do not print or paste the
  contents of these files into responses, commits, or logs.
- **Read-only first.** Prefer read-only queries and `get`/`describe`/`list`
  commands. Never run a mutation against prod without explicit user approval and
  a stated description of the impact.
- **Deploys go through Argo CD.** Commit manifests; let Argo CD sync. Do not
  `kubectl apply` prod workloads by hand.
- The AWS CLI on this machine points at the **SessionUp** account, not
  TravelNest. Do not use it for TravelNest infra; the CloudWatch MCP is disabled
  for this project (see `opencode.jsonc`).

## Backend Architecture

The backend is CommonJS (`type: commonjs`) and starts from `server/server.js`, which loads env vars, creates the Express app from `server/app.js`, starts HTTP/Socket.IO, and handles graceful shutdown.

Important paths:

- `server/app.js`: Express setup, CORS, raw Stripe webhook route, JSON parsing, session/passport, rate limiter, Swagger, Bull Board, health routes, API routes, error handling.
- `server/routes/v1/index.js`: mounts every module's routers under `/api/v1` (plus the admin BFF).
- `server/modules/<name>/`: feature modules (`analytics`, `booking`, `catalog`, `identity`, `inventory`, `media`, `messaging`, `notification`, `onboarding`, `payment`, `payout`, `promotion`, `review`, `search`, `superadmin`). Each owns `api/` (routes, thin controllers, Joi schemas), `application/` (use cases), `domain/` (pure business rules), `infrastructure/` (repositories, Sequelize models, provider adapters, queues), and `jobs/` when it has scheduled work.
- `server/platform/`: cross-cutting runtime — `events/` (in-process bus + Redis pub/sub), `realtime/` (Socket.IO namespaces), `health/`, `metrics/`, `audit/`, `database/`, `validation/`.
- `server/bff/`: backend-for-frontend handlers used by the admin and superadmin apps.
- `server/models/index.js`: Sequelize bootstrap that auto-loads core models plus `modules/<name>/infrastructure/models/*.model.js` and `platform/<component>/models/*.model.js`. Add model files; do not hand-register them.
- `server/infra/database/migrations/`: Sequelize migrations.
- `server/seeders/`: development seeders (`database/` for catalog/booking data, `analytics/` for the analytics event tables).
- `server/workers/index.js`: BullMQ worker entrypoint; queues are defined in module `infrastructure/` and registered here.
- `server/middlewares/`: auth, CSRF, validation, sessions, logging, rate limiting, errors.

Backend aliases are registered through `server/register-aliases.js` and `_moduleAliases` in `server/package.json` (`@modules`, `@platform`, `@bff`, `@models`, `@config`, `@utils`, `@helpers`, `@constants`, `@middlewares`, `@routes`). Use existing aliases when they are already used in nearby files.

Follow the existing backend flow for new endpoints:

1. Add or update the Joi schema in `server/modules/<name>/api/*.schema.js`.
2. Add the route in `server/modules/<name>/api/*.routes.js` and use the validation middleware.
3. Add a thin controller in the module's `api/` folder.
4. Put business logic in the module's `application/`; keep pure rules in `domain/`.
5. Put Sequelize queries and models in the module's `infrastructure/`.
6. Add/update constants, helpers, queues, socket handlers, or adapters only when the feature needs them.
7. Add focused Jest tests under `server/__tests__/unit/modules/<name>/...` or `server/__tests__/integration`.

Backend tests use Jest. Integration tests may require Docker/Testcontainers and local service availability.

## Backend Data And Services

Primary storage is MySQL via Sequelize. Redis is used for sessions, cache/rate limiting, and BullMQ. Analytics events (search logs and hotel view events) live in MySQL tables written by the Node analytics module; the former Go analytics/media/notification services are retired. Hotel search is MySQL-only (denormalized `hotel_search_snapshots` read model + daily `room_inventory`). S3-compatible storage handles media (Cloudflare R2 in prod, MinIO locally). Stripe, SMTP/Nodemailer, Infobip, OAuth providers, and Socket.IO are integrated.

### Real Infra Access For Debugging

Use the root `Makefile` helpers when you need to inspect real local development
data. They load `server/.env.development` by default and call the native CLIs, so
verify the command before running writes or deletes.

`mysql`, `redis-cli`, and `curl` are installed, so the `mysql` and `redis`
Makefile targets work directly. `mc`
(MinIO client) is **not** installed here — see the `travelnest-local-infra` skill
for the `aws s3 --endpoint-url` / MinIO-console fallback.

Quick checks:

```bash
make infra-check
make infra-mysql ARGS="-e 'SHOW TABLES;'"
make infra-redis ARGS="PING"
make infra-minio
```

Target a different env file when needed:

```bash
make infra-mysql ENV_FILE=server/.env.development ARGS="-e 'SELECT COUNT(*) FROM hotels;'"
```

Connection scripts live in `server/scripts/infra/`:

- `mysql.sh`: uses `MYSQL_CLI_*`, falling back to `DB_*`; dev compose publishes MySQL on `localhost:3307`.
- `redis.sh`: uses `REDIS_CLI_*`, falling back to `REDIS_*`.
- `minio.sh`: configures an `mc` alias from `MINIO_CLI_*`/`MINIO_*`; with no args it lists the configured bucket.

Prefer read-only SQL/queries while debugging. For destructive commands, state the exact data impact first and get explicit user approval.

Common setup commands from `server/`:

```bash
yarn workspace @travelnest/server migrate
yarn workspace @travelnest/server seed:all:quick
yarn workspace @travelnest/server analytics:seed:search_logs
yarn workspace @travelnest/server analytics:seed:hotel_views
```

Use the analytics seed commands only when the task needs analytics data.

## User Client Architecture

The user app is Vue 3 with Vite, Vue Router, Vuex, Element Plus, SCSS, Leaflet, Socket.IO client, i18n, Toastification, and Stripe.js.

Important paths:

- `client/src/main.js`: app bootstrap, router, Vuex, i18n, global directive, toast plugin, styles.
- `client/src/router/`: route definitions and guards.
- `client/src/views/`: page-level views.
- `client/src/components/`: reusable UI components grouped by domain.
- `client/src/stores/`: Vuex modules split into `state.js`, `getters.js`, `mutations.js`, `actions.js`.
- `client/src/services/`: API and socket service modules.
- `client/src/request/`: request success/error helpers.
- `client/src/locales/`: `en.json` and `vi.json`.
- `client/src/assets/styles/`: SCSS variables, mixins, and global styles.

When changing user-facing text, update both English and Vietnamese locale files when applicable. Keep UI conventions consistent with nearby Vue components and Element Plus usage.

Client tests exist even though `client/README.md` says otherwise:

```bash
yarn workspace @travelnest/client test:unit
yarn workspace @travelnest/client test:component
yarn workspace @travelnest/client test:e2e
```

## Admin Client Architecture

The admin app is Nuxt 4 with Vue 3, Pinia, Tailwind CSS, Element Plus, TypeScript tooling, Vitest, and Playwright.

Important paths:

- `admin-client/nuxt.config.ts`: Nuxt modules, runtime config, Tailwind, dev server port `8000`.
- `admin-client/pages/`: file-based routes.
- `admin-client/layouts/`: Nuxt layouts.
- `admin-client/middleware/`: route middleware such as auth checks.
- `admin-client/stores/`: Pinia stores.
- `admin-client/composables/`: reusable composition functions.
- `admin-client/tests/unit/`: Vitest unit tests.
- `admin-client/tests/nuxt/`: Nuxt-aware tests.
- `admin-client/tests/e2e/`: Playwright tests.

Useful commands:

```bash
yarn workspace @travelnest/admin-client lint
yarn workspace @travelnest/admin-client typecheck
yarn workspace @travelnest/admin-client test:unit
yarn workspace @travelnest/admin-client test:nuxt
yarn workspace @travelnest/admin-client test:e2e
```

## Superadmin Client Architecture

The platform console is Nuxt 4 with Vue 3, Pinia, Tailwind CSS, Element Plus, TypeScript tooling, Vitest, and Playwright, authenticated through Keycloak (separate `travelnest-superadmin` client). It consumes the superadmin module and admin BFF endpoints on the server.

Important paths:

- `superadmin-client/nuxt.config.ts`: Nuxt modules, runtime config (API base, Keycloak), dev server port `8100`.
- `superadmin-client/pages/`: file-based routes.
- `superadmin-client/stores/` and `superadmin-client/composables/`: Pinia stores and shared logic.
- `superadmin-client/services/api/`: typed API clients.
- `superadmin-client/tests/unit/`, `tests/nuxt/`, `tests/e2e/`, `tests/browser/`: Vitest and Playwright suites.

Useful commands:

```bash
yarn workspace @travelnest/superadmin-client lint
yarn workspace @travelnest/superadmin-client typecheck
yarn workspace @travelnest/superadmin-client test:unit
yarn workspace @travelnest/superadmin-client test:nuxt
yarn workspace @travelnest/superadmin-client test:e2e
```

## Coding Conventions

- Match the style of nearby files before introducing new patterns.
- Backend code is CommonJS. Frontend/admin code uses ES modules; admin also uses TypeScript where present.
- Keep controllers thin and push business rules into services.
- Keep Sequelize model access in repositories.
- Use Joi validators for backend request inputs.
- Use the existing `ApiError`, `asyncHandler`, and error middleware patterns for API errors.
- Keep Stripe webhook routes raw-body compatible; do not move webhook JSON parsing behind `bodyParser.json()`.
- Respect session/cookie-based auth and CORS credentials behavior.
- For worker changes, update queue definitions, processors, and worker startup paths together.
- Avoid unrelated formatting churn, especially in Vue files.
- Do not edit generated or dependency directories such as `node_modules`, `.nuxt`, `.output`, `dist`, logs, or test result artifacts.

## Verification Guidance

Pick the smallest verification that covers the change:

- Backend service/repository change: `yarn workspace @travelnest/server test:unit`.
- Backend API or database flow: `yarn workspace @travelnest/server test:integration` if Docker/Testcontainers are available.
- User client component/store/service change: `yarn workspace @travelnest/client test:unit` or `test:component`.
- User client flow: `yarn workspace @travelnest/client test:e2e`.
- Admin component/store/page change: `yarn workspace @travelnest/admin-client test:unit` and `typecheck`.
- Admin route/runtime behavior: `yarn workspace @travelnest/admin-client test:nuxt` or `test:e2e`.
- Superadmin component/store/page change: `yarn workspace @travelnest/superadmin-client test:unit` and `typecheck`.
- Cross-package changes: run the relevant package tests plus root `yarn lint` if practical.

If a test cannot run because local services or Docker are unavailable, report that explicitly with the command attempted.

## Known Project Notes

- `deploy/` is present and authoritative here: Kubernetes manifests + Argo CD GitOps in `deploy/k8s/`, VPS tooling in `deploy/hetzner/`, docs in `deploy/docs/`. See the `travelnest-prod-ops` skill before touching prod.
- `client/README.md` appears stale about tests; rely on `client/package.json` for current scripts.
- `server/.env.format` contains a typo in `NODE_ENV=delelopment`; use `development` when running the server.
- Admin env naming may be inconsistent between `.env.example` and `nuxt.config.ts`; verify before making runtime config changes.
- Some local folders like `server/node_modules` and `admin-client/.nuxt` may be present in the working tree. Treat them as generated/dependency output.
