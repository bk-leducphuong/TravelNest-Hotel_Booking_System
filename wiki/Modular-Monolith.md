# Modular Monolith

TravelNest's backend (`server/`) is being evolved from a single Express app into a
**modular monolith**: one deployable, but organised into bounded-context modules with
enforced boundaries. Each module is a candidate microservice later; today they are
folders that are *not allowed* to reach into each other's internals.

This page describes the pattern the admin modules follow. It is the reference for
[Review & Moderation](Module-Review), [Inventory](Module-Inventory) and
[Payment & Refunds](Module-Payment).

---

## Why not split by "admin" vs "guest"

Admin vs guest is a **channel**, not a domain. Decomposing by user type produces a
distributed monolith: duplicated business rules or an anemic service that reaches into
every other service's database. Instead:

- **Bounded contexts** own data and rules (review, inventory, payment, catalog, booking…).
- **Admin vs guest is authorization** — the same operations behind different permissions.
- **The admin channel gets a thin BFF** for aggregation and cross-domain composition.

---

## Layers

All feature modules use the layout below. Routes, controllers and schemas are
at the module root. Related small operations share a subject service; complex
workflows keep separate files. Create subfolders only when needed. Tests mirror
these paths under `server/__tests__/unit/modules/<name>/`, and other modules use
the public `index.js` boundary.

```
server/
  routes/                  # API mounts, admin mounts, admin session endpoint
  modules/                 # bounded contexts
    <module>/
      *.routes.js          # routers (guest/admin/webhook as needed)
      *.controller.js      # thin HTTP handlers
      *.schema.js          # Joi request validation
      services/            # business operations, grouped by subject
      rules/               # pure rules/state machines
      repositories/        # database queries
      models/              # Sequelize definitions
      adapters/            # external integrations
      events/              # publishers/subscribers
      jobs/                # BullMQ queues + worker factories (only where needed)
      index.js             # PUBLIC interface - the only cross-module surface
  platform/                # auth, HTTP, database, logging, storage, events, realtime, health, metrics
  workers/                 # worker-process entrypoint (composition root)
  shared/                  # pure code used across features
```

Dependency direction:

```
routes → controllers → services → repositories → models
                         ↓
                       rules
```

Cross-module access is **only** through `<module>/index.js` (or via events).
`yarn workspace @travelnest/server arch:check` is the authoritative CommonJS
boundary check; ESLint also provides editor guidance. Do not import another
module's internals, such as `@modules/booking/repositories/...`.

---

## Model registry

`server/platform/database/index.js` loads Sequelize models from:

1. `server/modules/*/models/*.model.js`, and
2. `server/platform/*/models/*.model.js`.

All models register on the same `db` object, so `db.reviews`, `db.<PascalCase>` and
associations keep working. Modules can therefore own their tables without a central
model file. Model files use **relative requires** (not `@` aliases) because the registry
is also loaded by scripts that don't register aliases (`scripts/database/dump-schema.js`,
`scripts/checks/schema.js`).

Module repositories, scripts, and tests import the registry directly through
`@platform/database` (or a relative path when aliases are not registered).
Connection and CLI options live in the same folder. Retired aliases such as
`@models` and `@config` are rejected by the architecture check.

> Schema note: the schema is owned by **migrations**, not `sequelize.sync()`.
> `infra/database/schema/baseline.sql` is the canonical DDL snapshot; the
> `20260101000000-baseline-schema` migration applies it so a fresh database is
> built entirely from versioned migrations. `npm run schema:check` (run in CI)
> fails if a model change is missing its migration. `sequelize.sync()` remains
> only in test bootstrap.

---

## Platform: events and audit

### Domain event bus (`platform/events`)

A thin in-process `EventEmitter` wrapper (`eventBus.publish/subscribe`) so modules react
to each other without importing internals. In-process delivery is the default; the only
cross-process transport is Redis pub/sub for realtime socket hints. Handler failures are
logged and never break the publisher's request.

Known events (see `platform/events/index.js`):

| Event | Emitted by | Consumed by |
|---|---|---|
| `review.created` / `review.status_changed` / `review.deleted` | Review | Review (rating-summary projection) |
| `payment.refund_created` / `_succeeded` / `_failed` | Payment | Payment (guest notification on `refund_succeeded`) |
| `booking.status_changed` / `booking.cancelled` / `booking.completed` | Booking | — (published; no in-process subscriber) |
| `inventory.changed` | Inventory | — (published; no in-process subscriber) |
| `payout.batch_generated` / `payout.paid` / `payout.failed` | Payout | — (published; owner notifications are created by the payout module) |

Subscribers are registered once per process from each module's `index.js`.

### Audit log (`platform/audit`)

Append-only `audit_logs` table (migration `20260921000000-create-audit-logs-table.js`)
recording sensitive operations: actor, action, entity, hotel context, before/after,
reason, requestId. Recording is best-effort (never breaks the operation) but logged
loudly on failure. Every admin mutation in the modules writes an audit entry.

---

## Admin routing

`routes/admin.routes.js` mounts each module's admin router:

```js
router.use('/reviews', reviewModule.adminRoutes);
router.use('/inventory', inventoryModule.adminRoutes);
router.use('/payments', paymentModule.adminRoutes);
router.use('/bookings', bookingModule.adminRoutes);
router.use('/payouts', payoutModule.adminRoutes);
```

Mounted at `/api/v1/admin`. Auth is Keycloak bearer (`authenticate`) plus per-route
`requirePermission(...)` using the catalog in `platform/auth/permissions.js`. This router stays thin: it mounts feature routes and owns no business rules.

### Admin session & hotel context

`GET /api/v1/admin/me` returns the caller's global roles, effective permissions and
managed hotels (from `hotel_users`) — the admin client uses it to gate UI and populate the
hotel switcher.

Hotel-scoped routes use `requirePermission(perm, { requireHotelContext: true })`. The
active hotel comes from the `X-Hotel-Id` header (or `hotelId` param/query/body); platform
staff (`admin`/`support_agent`) may act globally, while owners/managers/staff are
authorised from the **union of their global and hotel-role permissions**
(`platform/auth/permissions.js`).

---

## How to add a module

1. Create `modules/<name>/index.js`; add `services/`, `rules/`, `repositories/`, `models/`, `adapters/`, `events/`, and `jobs/` only as needed.
2. Put model definitions under `models/` (registry picks them up).
3. Expose only use-cases from `index.js`.
4. Add `admin.routes.js` guarded by `requirePermission`.
5. Mount it in `routes/admin.routes.js`.
6. Emit/consume domain events; write audit entries for mutations.
7. Add unit tests under `__tests__/unit/modules/<name>/`, mirroring the feature's folders.

---

## Migration path to services

- **Stage 0 (now):** modular monolith; schema per cohesion cluster (booking + inventory +
  payment share the transactional core).
- **Stage 1:** evaluate extraction only when a context needs an independent runtime;
  analytics/media/notification remain Node-owned after review. Next candidates: review,
  catalog, search.
- **Stage 2:** extract booking/payment/inventory together with outbox + saga, and split
  guest/admin BFFs.

## Related

- [Booking Admin module](Module-Booking)
- [Review & Moderation module](Module-Review)
- [Inventory admin module](Module-Inventory)
- [Payment & Refunds module](Module-Payment)
- [Payout admin module](Module-Payout)
- [API Reference](API-Reference) · [Database Schema](Database-Schema)
