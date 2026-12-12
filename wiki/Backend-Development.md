# Backend Development

## Overview

The backend (`server/`) is a Node.js/Express API with background workers, organised as a
**modular monolith**: one deployable, split into bounded-context modules with enforced
boundaries. See [Modular Monolith](Modular-Monolith) for the pattern.

## Project Structure

```
server/
├── app.js              Express app setup
├── server.js           Entry point
├── modules/            Business features (15)
│   └── <module>/
│       ├── *.routes.js       Routers (guest/admin/webhook as needed)
│       ├── *.controller.js   Thin HTTP handlers
│       ├── *.schema.js       Joi request validation
│       ├── services/         Business operations grouped by subject
│       ├── rules/            Pure rules/state machines
│       ├── repositories/     Database queries
│       ├── models/           Sequelize definitions
│       ├── adapters/         External integrations
│       ├── events/           Domain publishers/subscribers
│       ├── jobs/             BullMQ queues + worker factories (only where needed)
│       └── index.js          PUBLIC interface - the only cross-module surface
├── platform/           Runtime capabilities: auth, HTTP, database, logging, storage,
│                       events, audit, realtime, health, metrics, maintenance
├── workers/            Worker-process entrypoint
├── routes/             API mounts, admin mounts, and admin session endpoint
├── shared/             Pure cross-feature code
├── infra/              Dockerfiles, migrations, local services
├── scripts/            Utility scripts
├── seeders/            Data seeders
└── __tests__/          Unit + integration tests
```

## Adding a New API Endpoint

Business logic lives in the module that owns the domain; the edge just wires it up:

1. **Schema** — Add Joi validation in `modules/<module>/*.schema.js`.
2. **Route** — Add the route in `modules/<module>/*.routes.js` with the `validate` middleware.
3. **Controller** — Add a thin handler in `modules/<module>/*.controller.js` when needed.
4. **Service** — Put business logic in `modules/<module>/services/`; group related small operations by subject and keep complex workflows separate.
5. **Persistence** — Put Sequelize queries in `repositories/` and model definitions in `models/`.
6. **Expose** — Export what other modules/edges need from `modules/<module>/index.js`.
7. **Mount** — Mount guest routes in `routes/index.js`; admin routes in `routes/admin.routes.js`.
8. **Test** — Add Jest tests in `__tests__/unit/modules/<module>/`.

```javascript
// Example: modules/catalog/guest.routes.js
const express = require("express");
const { optionalAuthenticate } = require("@platform/auth/auth.middleware");
const validate = require("@platform/http/validate.middleware");
const hotelSchema = require("./guest.schema");
const { getHotelDetails } = require("./hotel.controller");

const router = express.Router();
const HOTEL_ID_ROUTE_PARAM = ":hotelId([0-9a-fA-F-]{36})";

router.get(
  `/${HOTEL_ID_ROUTE_PARAM}`,
  optionalAuthenticate,
  validate(hotelSchema.getHotelDetails),
  getHotelDetails,
);
```

## Background Workers (BullMQ)

Each module owns its own queues and worker definitions; the worker process composes them:

- **Jobs** live under `modules/<module>/jobs/` and are exposed via the module's public
  `jobs` API, e.g. `@modules/booking` → `jobs.holdExpiry.{queue,schedule,createWorker}`.
- **Workers** are factories (`createWorker()`), not module-level singletons — a BullMQ
  `Worker` opens a Redis connection on construction, so only the worker process builds them.
- `workers/index.js` is the worker-process **composition root** (builds workers, configures
  the realtime publisher, schedules repeat jobs, serves health). Started via
  `yarn workspace @travelnest/server start:bullmq-worker` (prod) or `yarn workspace @travelnest/server dev:bullmq-worker` (dev).

## Events (in-process)

`platform/events/` is the in-process **EventPublisher port** (bus + producers + consumers).
Domain events stay inside the process that published them and may have many subscribers;
they are not used to drive Socket.IO fanout. Modules publish and subscribe under
`modules/<module>/events/` via `@platform/events`. There is no NATS adapter.

## Real-time (Socket.IO)

Realtime delivery is a separate concern under `platform/realtime/`:

- `platform/realtime/server.js` — API server initialization, namespace wiring, and the Redis adapter
- `platform/realtime/publisher.js` — transport-agnostic publish port used by business modules
- `platform/realtime/targets.js` — namespace and room naming conventions
- `platform/realtime/transports/socket-io.js` — API transport (the adapter fans out to every pod)
- `platform/realtime/transports/redis-emitter.js` — worker transport (no Socket.IO server needed)
- `platform/realtime/auth.js` — socket authentication
- `platform/realtime/namespaces/` — per-audience event handlers (`/public`, `/user`, `/property`, `/support`, `/admin`)

`platform/realtime/index.js` is the API-only bootstrap (`initSocket`, `closeRealtime`, `getIO`,
`getSocketStats`). Business modules import `@platform/realtime/publisher`, so the worker can
publish without loading socket.io. The API and worker must use the same
`REALTIME_REDIS_KEY` (`travelnest:socket.io` by default).

See [`docs/diagrams/realtime/`](../docs/diagrams/realtime/README.md) for the component,
runtime architecture and delivery-sequence diagrams.

## Testing

```bash
# All tests
yarn workspace @travelnest/server test

# Unit tests only
yarn workspace @travelnest/server test:unit

# Integration tests (requires Docker for Testcontainers)
yarn workspace @travelnest/server test:integration

# Coverage report
yarn workspace @travelnest/server test:coverage
```

## Architecture Checks

```bash
yarn workspace @travelnest/server arch:check    # blocking: cross-module internals, layer leaks, god files
yarn workspace @travelnest/server schema:check  # blocking: model changes have migrations
```

## Key Conventions

- **CommonJS** modules (`require`/`module.exports`)
- **Module aliases**: `@modules`, `@platform`, `@routes`, and `@shared`.
- **Module internals are private** — cross-module access only via `@modules/<name>` (public
  `index.js`) or domain events, never `@modules/<name>/<subpath>`
- **Controllers should be thin** — delegate to module use-cases
- **Repositories own all Sequelize model access**
- **Model files use relative requires** (the registry is loaded by scripts without aliases)
- **Use `ApiError` + `asyncHandler`** patterns for error handling
- **Stripe webhooks** must have raw body parsing (before `bodyParser.json()`)
- **Session/cookie-based auth** with CORS credentials
