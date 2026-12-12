# Architecture and debugging map

Start with the failing screen's request in browser DevTools. Its URL tells you
which server module to open; its response tells you whether to investigate the
browser, HTTP boundary, business operation, database, or a later worker step.

These diagrams describe the current code after the folder refactor. Arrows show
selected calls and data flows, rather than every import in the repository.
Paths below are relative to `server/` unless they start with `../../`.

## 1. The running system

The backend is one codebase with two independently running processes. The API
answers requests; the worker process runs queued and scheduled work. Both use
the same feature modules and database.

```mermaid
flowchart TB
  Guest["Guest app: client/ · Vue"]
  Admin["Property console: admin-client/ · Nuxt"]
  Super["Platform console: superadmin-client/ · Nuxt"]
  KC["Keycloak · login and tokens"]
  API["API process · server.js → app.js"]
  Routes["routes/index.js · /api/v1"]
  Features["modules/ · feature business logic"]
  Worker["Worker process · workers/index.js"]
  Jobs["modules/*/jobs/ · processors and schedules"]
  DB[("MySQL · business data")]
  Redis[("Redis · queues, cache, realtime")]
  Storage[("MinIO locally / S3-compatible storage")]
  Stripe["Stripe · payment provider"]
  Mail["SMTP · Mailpit locally"]

  Guest --> API
  Admin --> API
  Super --> API
  Guest --> KC
  Admin --> KC
  Super --> KC
  API -->|verify tokens using platform/auth| KC
  API --> Routes --> Features
  Features --> DB
  Features --> Redis
  Features --> Storage
  Features --> Stripe
  Stripe -->|signed webhook| API
  Worker --> Jobs
  Redis -->|BullMQ jobs| Jobs
  Jobs --> Features
  Jobs --> Mail
  Worker -->|realtime emitter| Redis
  Redis -->|Socket.IO adapter| API
  API -->|socket updates| Guest
  API -->|socket updates| Admin
```

Entry points: [API startup](../server.js), [Express setup](../app.js),
[API mounts](../routes/index.js), [admin mounts](../routes/admin.routes.js),
[worker startup](../workers/index.js).

## 2. Follow one HTTP request

```mermaid
flowchart TD
  UI["Page / component / store"] --> Client["Frontend services/ · API call"]
  Client --> App["app.js · CORS, parsing, logging, rate limits"]
  App --> Mount["routes/index.js · match feature"]
  Mount --> Admin["routes/admin.routes.js · for /admin/*"]
  Mount --> Route["modules/feature/*.routes.js"]
  Admin --> Route
  Route --> Auth["platform/auth/ · identity and permissions"]
  Auth --> Schema["*.schema.js + platform/http/validate.middleware.js"]
  Schema --> Controller["*.controller.js · HTTP input and output"]
  Controller --> Service["services/ · business operation"]
  Service --> Rules["rules/ · pure calculations and decisions"]
  Service --> Repo["repositories/ · database reads and writes"]
  Repo --> Model["models/ · Sequelize definitions"]
  Model --> DB[(MySQL)]
  Service --> Other["Other module's index.js · public interface"]
  Service --> Adapter["adapters/ · external provider operations"]
  Service -.->|failure| Error["platform/http/error.middleware.js"]
```

This is the usual navigation order; individual routes can omit a controller,
schema, or authentication when appropriate. Check the actual route's middleware
order. Stripe webhooks take a separate raw-body path in `app.js`, before JSON
parsing, and verify the provider signature instead of a user bearer token.

| Question                                  | Open here                                                                                                                                                                                    |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What URL reaches this feature?            | [routes/index.js](../routes/index.js), then the module's `*.routes.js`                                                                                                                       |
| Why is this input rejected?               | The route's `*.schema.js` and [validation middleware](../platform/http/validate.middleware.js)                                                                                               |
| Why does this user get 401 or 403?        | [auth middleware](../platform/auth/auth.middleware.js), [JWT verification](../platform/auth/jwt.js), [permissions](../platform/auth/permissions.js), then the route's hotel/ownership checks |
| Why is the business result wrong?         | The controller's called operation in `services/`; calculations in `rules/`                                                                                                                   |
| Why is data missing or incorrect?         | That operation's `repositories/`, then `models/` and migrations                                                                                                                              |
| Why is the response or error shape wrong? | Controller, [Express setup](../app.js), [error middleware](../platform/http/error.middleware.js)                                                                                             |

## 3. Booking and payment: the main business path

```mermaid
sequenceDiagram
  participant UI as Guest app
  participant Search as search module
  participant Booking as booking module
  participant Inventory as inventory module
  participant Payment as payment module
  participant Stripe as Stripe
  participant DB as MySQL

  UI->>Search: Search hotels and room offers
  Search->>DB: Read hotel_search_snapshots and daily room_inventory
  Search-->>UI: Matching hotels and available offers
  UI->>Booking: POST /api/v1/hold
  Booking->>Inventory: Hold rooms for selected dates
  Inventory->>DB: Update inventory within transaction
  Booking-->>UI: Hold details
  UI->>Booking: POST /api/v1/bookings with hold and idempotency key
  Booking->>Inventory: Reserve inventory from hold
  Booking->>DB: Persist pending booking and checkout records
  Booking-->>UI: Pending booking
  UI->>Booking: POST /api/v1/bookings/:id/payment-intent
  Booking->>Payment: Provider operations through public module interface
  Payment->>Stripe: Create or retrieve PaymentIntent
  Payment-->>UI: Return checkout details through booking response
  UI->>Stripe: Confirm payment using Stripe.js
  Stripe->>Payment: POST /api/v1/webhooks/stripe
  Payment->>Payment: Verify signature and claim event ID
  Payment->>DB: Confirm booking, record payment and ledger, durable notification event
  Payment-->>Stripe: Acknowledge webhook
  UI->>Booking: Read booking status
  Booking-->>UI: Current persisted status
```

The diagram shows the ordinary successful checkout. Expired holds, failed or
late payments, cancellation, and refunds have additional branches in services.
A browser payment success alone does not prove the local booking was confirmed.

Follow these files in order:

1. Search: [searchHotels.js](../modules/search/services/searchHotels.js) →
   [search-pipeline.js](../modules/search/services/search-pipeline.js) →
   [search.repository.js](../modules/search/repositories/search.repository.js).
2. Hold: [hold.routes.js](../modules/booking/hold.routes.js) →
   [hold.controller.js](../modules/booking/hold.controller.js) →
   [hold.service.js](../modules/booking/services/hold.service.js) →
   [inventory services](../modules/inventory/services).
3. Booking: [guest.routes.js](../modules/booking/guest.routes.js) →
   [booking.controller.js](../modules/booking/booking.controller.js) →
   [createBookingFromHold.js](../modules/booking/services/createBookingFromHold.js).
4. Checkout: [createPaymentIntentForBooking.js](../modules/booking/services/createPaymentIntentForBooking.js) →
   [payment public interface](../modules/payment/index.js) → payment adapter.
5. Confirmation: [stripeWebhook.controller.js](../modules/payment/stripeWebhook.controller.js) →
   [handlePaymentSucceeded.js](../modules/payment/services/webhooks/handlePaymentSucceeded.js) →
   [ledger.service.js](../modules/payment/services/ledger.service.js).
6. Recovery: [booking expiry services](../modules/booking/services/expiry),
   [cancellation](../modules/booking/services/cancelBooking.js),
   [refund jobs](../modules/payment/jobs/refunds.js).

## 4. Why a successful request can have missing side effects

```mermaid
flowchart TD
  Business["Booking / payment operation"] --> Tx["MySQL transaction: business state + durable notification event"]
  Tx --> Inbound[("Notification inbound events")]
  Schedule["workers/index.js → notification/jobs/ · BullMQ polling"] --> Process["processInboundEvents.js"]
  Inbound --> Process
  Process --> Handlers["events/domain-handlers.js"]
  Handlers --> Create["createFromEvent.js"]
  Create --> Inbox[("Notification inbox and delivery records")]
  Inbox --> Delivery["deliverPending.js"]
  Schedule --> Delivery
  Delivery --> Email["adapters/email-adapter.js → SMTP"]
  Delivery --> Publisher["platform/realtime/publisher.js"]
  Publisher --> Emitter["Worker Redis emitter"]
  Emitter --> Redis[(Redis)]
  Redis --> Socket["API Socket.IO server / namespaces"]
  Socket --> Browser["Frontend socket listener → UI update"]
```

For a missing confirmation email, check the committed booking first, then the
inbound event, inbox/delivery records, worker logs, and SMTP adapter. For a
missing live badge, follow the realtime branch and the browser listener. The
notification inbox remains the durable source even if a socket update is missed.

[platform/events](../platform/events) also contains an **in-process** event bus
for module subscribers. It does not automatically deliver events to the other
process. Durable notification events, BullMQ jobs, and Redis realtime transport
are separate mechanisms; identify which one the failing feature actually uses.

## 5. Choose the feature folder

| Feature or symptom                                   | Module                                  | Useful starting point                                                                        |
| ---------------------------------------------------- | --------------------------------------- | -------------------------------------------------------------------------------------------- |
| Hotel search, ranking, missing offers                | [search](../modules/search)             | `services/searchHotels.js`, `services/search-pipeline.js`, `repositories/queries/`           |
| Hotel details, rooms, policies, amenities            | [catalog](../modules/catalog)           | `hotel.controller.js`, `services/admin-hotels.service.js`, `services/admin-rooms.service.js` |
| Room availability, held/reserved counts, overselling | [inventory](../modules/inventory)       | `services/holdRooms.js`, `services/reserveRooms.js`, `repositories/room_inventory/`          |
| Checkout holds, booking status, cancellation         | [booking](../modules/booking)           | `services/hold.service.js`, `services/createBookingFromHold.js`, `services/cancelBooking.js` |
| Payment status, webhook duplicates, refund, ledger   | [payment](../modules/payment)           | `stripeWebhook.controller.js`, `services/webhooks/`, `jobs/refunds.js`                       |
| Owner settlement and payout reconciliation           | [payout](../modules/payout)             | `services/`, `jobs/payouts.js`, `events/subscribers.js`                                      |
| Application user, staff, hotel membership            | [identity](../modules/identity)         | Routes, services, `jobs/keycloakUserSync.js`; token verification is in `platform/auth/`      |
| Discount eligibility or redemption                   | [promotion](../modules/promotion)       | `services/`, `rules/`, `jobs/`                                                               |
| Review eligibility and moderation                    | [review](../modules/review)             | Routes and `services/`                                                                       |
| Conversations and chat messages                      | [messaging](../modules/messaging)       | Routes and `services/`; also `platform/realtime/namespaces/chat.js`                          |
| Missing email, inbox item, unread count              | [notification](../modules/notification) | `services/processInboundEvents.js`, `services/deliverPending.js`, `jobs/index.js`            |
| Image upload, variants, delayed processing           | [media](../modules/media)               | Routes, `services/`, `jobs/index.js`; storage client in `platform/storage/`                  |
| Property application / joining the platform          | [onboarding](../modules/onboarding)     | Join routes and `services/`                                                                  |
| Search/view analytics missing or delayed             | [analytics](../modules/analytics)       | `services/analytics-ingestion.buffer.js`, `jobs/analytics-ingestion.queue.js`                |
| Platform users, hotels, finance, overview            | [superadmin](../modules/superadmin)     | `superadmin.routes.js`, services, `jobs/`                                                    |

## 6. Choose shared runtime or tooling

| Problem                                             | Location                                                                                                                                                     |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| API does not start                                  | [server.js](../server.js) → [platform/env.js](../platform/env.js) → [app.js](../app.js); app startup connects to MySQL and initializes the storage bucket    |
| Database connection or model registration           | [platform/database](../platform/database); `index.js` discovers feature and platform `models/*.model.js` automatically                                       |
| Schema differs from model                           | [infra/database/migrations](../infra/database/migrations); migrations own schema changes                                                                     |
| CORS, body parsing, missing route, webhook raw body | [app.js](../app.js) and [platform/http](../platform/http)                                                                                                    |
| Redis or queue connection                           | [platform/redis.js](../platform/redis.js), [platform/queues.js](../platform/queues.js)                                                                       |
| Job never runs                                      | [workers/index.js](../workers/index.js) → owning module's `jobs/` → called service; API and worker are separate processes                                    |
| Socket connection, room membership, missing event   | [platform/realtime](../platform/realtime), then frontend socket service                                                                                      |
| Provider setup                                      | [platform/stripe.js](../platform/stripe.js), [platform/storage](../platform/storage), module `adapters/`                                                     |
| Logs, health, metrics, audit                        | [platform/logging](../platform/logging), [platform/health](../platform/health), [platform/metrics](../platform/metrics), [platform/audit](../platform/audit) |
| Maintenance command or seed data                    | [scripts guide](../scripts/README.md), [seeders guide](../seeders/README.md), package scripts in [package.json](../package.json)                             |
| Pure utility shared by features                     | [shared](../shared); feature-specific helpers remain in their module                                                                                         |

Frontend entry points:

- Guest: [views](../../client/src/views) → [stores](../../client/src/stores) →
  [services](../../client/src/services), with shared HTTP setup in `services/http.js`.
- Admin: [pages](../../admin-client/pages) → [stores](../../admin-client/stores)
  or composables → [services/api](../../admin-client/services/api), with `services/http.ts`.
- Superadmin: [pages](../../superadmin-client/pages) → stores or composables →
  [services/api](../../superadmin-client/services/api), with `services/http.ts`.

## 7. A repeatable debugging routine

1. Reproduce once and record the failing URL, method, status, response, and
   booking/hotel/payment identifier. Check browser Network and Console first.
2. Find the URL mount in `routes/index.js` or `routes/admin.routes.js`, then open
   the feature route. Check authentication, authorization, and validation before
   stepping into business logic.
3. Follow controller → service → repository. Compare the response with a
   read-only database query. Trace external calls through the module's adapter.
4. For delayed behavior, follow module `jobs/` and worker logs. Correlate the
   same booking code, provider event ID, or job ID across steps. Check durable
   state before blaming the socket or email delivery.
5. Add or run the smallest regression test that exercises the failing boundary.
   Unit tests mirror modules under `__tests__/unit/modules/`; database behavior
   belongs in `__tests__/integration/`. Flows spanning clients, providers, and
   workers also need end-to-end checks against the real local stack.

Useful navigation commands, run from the repository root:

```bash
# Find the feature route for the failing URL
rg "router\.(get|post|put|patch|delete|use)" server/routes server/modules/booking

# Follow an operation and its callers
rg 'createBookingFromHold' server client admin-client superadmin-client

# Find owners and consumers of a table or business identifier
rg 'hotel_search_snapshots|room_inventory' server/modules

# Inspect local dependency connectivity without changing application data
make infra-check
```

API probes are `/health/live` and `/health/ready`. The worker exposes `/health`
on `WORKER_HEALTH_PORT` (default `4001`). A healthy API does not prove the worker
or a complete booking flow works. Check the worker separately. Bull Board at
`/admin/queues` is gated and currently registers the hold-expiry queue only.
