# Target Architecture

The current runtime is a Node modular monolith: one API process, one BullMQ
worker, MySQL, Redis, MinIO/S3 and Keycloak. Analytics and media were migrated
back from Go into Node modules; NATS was removed. The extraction plan in
`docs/plan/overall_plan.md` and `docs/plan/service_extraction_order.md` still
describes future candidates, but those steps are deferred until a context needs
an independent runtime.

## Diagrams

- [System topology](./system-topology.md) — API, worker, modules, data stores
- [Bounded context](./bounded-context.md) — the internal shape of every module
- [Booking → payment saga](./booking-payment-saga.md) — planned outbox path (not implemented)

## Invariants this finished state guarantees

- **One writer per table.** No module writes another context's tables;
  cross-context reads go through the owner's interface or a read projection.
  See [`wiki/Table-Ownership.md`](../../wiki/Table-Ownership.md).
- **Public interface = use-cases, not CRUD.** `confirmBooking` /
  `cancelBooking` / `recordRefundSucceeded`, never `updateBookingsByCode`.
  That is the difference between a boundary that survives extraction and a
  repository facade.
- **Domain events stay behind the event port.** In-process delivery uses
  `@platform/events`; only realtime socket hints cross processes, over Redis
  pub/sub. A durable bus should be reintroduced only when a second runtime
  actually needs it.
- **Gateway stays thin.** It authenticates, validates, rate-limits and enriches
  responses; it owns no business rules.
- **Migrations per owner.** `schema:check` keeps migrations the source of truth.

## Extraction order

`search` → `catalog` → `booking + inventory` → `payments` → `identity`.

`analytics` and `media` were evaluated and migrated back into Node: analytics
is direct MySQL reads/writes with a Redis cache and a BullMQ purge; media is
MinIO/S3 upload plus `sharp` processing in the existing worker. Neither needs a
separate workload. Notifications are owned by the Node notification module
under `server/modules/notification`; live inputs use transactional MySQL inbound
events and the existing worker. See [notifications](../features/notifications.md).
`booking + inventory` and `payments` wait for the outbox/saga design in
[booking-payment-saga.md](./booking-payment-saga.md).
