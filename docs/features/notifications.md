# Notifications

The notification module (`server/modules/notification`) is the single owner of notification creation, template selection/rendering, inbox persistence, and delivery orchestration. Business modules publish committed facts and identifiers; they do not render or persist notifications themselves.

## Flow

```text
Booking / payment / payout / review transaction
  -> notification_inbound_events row (same transaction where available)
  -> Node worker's inbound-event sweep
  -> one domain handler selects recipients, templates and channels
  -> transaction: event receipt + inbox rows + delivery outbox
  -> delivery worker claims rows with an expiring lease
       -> realtime hint over Redis pub/sub -> API Socket.IO bridge (/user, /property, /admin)
       -> Nodemailer SMTP (Mailpit locally)

Guest / property UI -> /api/v1/notifications -> repository -> MySQL
```


Realtime is an online hint. The inbox in MySQL is authoritative, so a missed socket emit is recovered by refetching after reconnect.

## Data model

| Table / column | Purpose |
| --- | --- |
| `notifications.template_key`, `template_version`, `locale`, `deduplication_key` | Template provenance and business-level idempotency. Legacy rows keep these NULL and are never re-rendered on read. |
| `notification_event_receipts` | Unique `(consumer_key, source_event_id)`. Receipt + inbox + delivery commit in one transaction. |
| `notification_deliveries` | Durable delivery outbox: channel, pinned rendered payload, status, attempts, exponential backoff, lease owner/expiry, accepted-at, sanitized error. |
| `notification_inbound_events` | Durable local handoff for booking/review/payment facts recorded in the owning transaction. Processed by the worker with the same lease/idempotency rules. |
| `notification_preferences` | Per-user email channel policy: transactional, optional, marketing, and per-template overrides. |
| `users.preferred_locale` | Persisted recipient language (`en`/`vi`). Missing/legacy values fall back to English. The guest client persists its language choice through `PATCH /api/v1/user` with `preferredLocale`. |

Delivery rows are pinned to rendered content. A template release never rewrites a queued message; bump `template_version` for content changes that must not affect in-flight deliveries.

## Templates

- Registry: `server/modules/notification/domain/template-registry.js`.
- Content: `domain/templates/en.js`, `domain/templates/vi.js`.
- Rendering/validation: `domain/render-template.js`.
- Trusted links: `domain/routes.js` (guest `/bookings/:code`, `/reviews`, `/messages`; property `/bookings/:id`, `/payouts/:id`, `/reviews/:id`, `/payments/refunds`).
- Formatting: `domain/format.js` (money with explicit currency and minor-unit handling; dates with explicit time zones).

Each template declares immutable version, public type, category, priority, audience, required variables, channels, and action route. Email templates escape interpolated values and include a plain-text alternative. Event payloads cannot inject HTML or executable template code.

Template keys cover all 17 pre-existing definitions, audience-specific booking/review variants, the five new types, and English/Vietnamese email bodies for every enabled channel in the matrix below (including confirmation/failure content moved from Go).

### Channel matrix

| Notification | In-app | Email |
| --- | --- | --- |
| New booking — property | Yes | Yes (transactional) |
| Booking confirmed — guest | Yes | Yes (same payment-success event) |
| Booking cancelled — guest/property | Yes | Yes (transactional) |
| Booking expired — guest | Yes | Optional (off by default) |
| Booking completed / review invitation | Yes | Optional (off by default) |
| Payment failed — guest | Yes | Yes (same payment-failure event) |
| Refund processed — guest | Yes | Yes (transactional) |
| Refund failed — property/operations | Yes | Yes (transactional) |
| Payout completed / failed — owner | Yes | Yes (transactional) |
| New review / review response | Yes | Optional (off by default) |
| Check-in reminder | Yes | Yes (transactional) |
| Payment due reminder | Yes | Yes (transactional) |
| Cancellation request received / decided | Yes | Yes (transactional; blocked on the booking workflow) |
| New message | Existing chat behavior | No email; unread-message reminders are separate |
| System / account update | Depending on event | No default email |
| Promotion | Optional | Marketing opt-in only |

`booking.confirmed.guest` and `payment.failed.guest` own both channels (template version 2). One business event creates the inbox and email delivery together; there are no live `email_requested` producers. The confirmation includes the paid total, so there is no second payment-success email. Both locales define the HTML/text bodies directly under these business template keys. There are no separate email-only templates. Migration `20261130020000-canonical-notification-preference-keys.js` normalizes previous saved preference keys; an existing current-key override wins. Queued delivery payloads are already rendered, so they do not require old template code.

### Email preferences

Email policies are separate from notification types:

- **Transactional** — on by default: booking, cancellation, refund, payout, reminders, cancellation request.
- **Optional** — off by default: expired booking, completed-stay review invitation, review alerts.
- **Marketing** — off by default and requires opt-in: promotions.

`GET /api/v1/notifications/preferences` and `PATCH /api/v1/notifications/preferences` expose the toggles. The guest account settings page and the property console settings page persist `transactionalEmail`, `optionalEmails`, and `marketingEmail` independently. Per-template overrides are stored in `notification_preferences` with scope `type`; resolution order is per-template override → channel policy → template default.

Each email is an independent delivery row, so retries, failures, and deduplication are per-channel. A failed email never recreates or cancels an already accepted in-app delivery.

## Ingestion

All live inputs use `recordDomainEvent(eventKey, eventType, payload, { transaction })` and the MySQL inbound table. Payment success/failure and booking expiry now record notification facts before their business transaction commits. Terminal/late successful payments do not announce a new booking confirmation. Refunds use the existing payment outbox's retryable subscriber to record the local handoff. Direct payout callers and payout webhooks record local events; recipient lookup/rendering runs in the worker.

`events/domain-handlers.js` is the single live handler registry. The worker polls inbound records every five seconds; failures retain their retry state in MySQL. All local money payloads use major currency units. Stripe adapters convert payment/payout minor units at the boundary.

The worker uses only MySQL inbound events for notification ingestion. Realtime hint delivery uses the unified realtime publisher (Redis emitter in the worker, Socket.IO Redis adapter in the API); there are no Go services or NATS. No notification JetStream consumers, envelope decoders, legacy drain command, or standalone email-event handlers are shipped.

Receipt/inbox/delivery uniqueness remains active because it protects retries and concurrent processing. Existing notification, delivery, receipt, and historical quarantine data is not deleted by this code cleanup. Old broker work is not consumed automatically; deployment must reconcile any existing pending events externally before cutover. The preference-key migration changes settings keys only, not rendered deliveries or inbox history.

## Delivery

See the [realtime delivery diagrams](../diagrams/realtime/README.md) for the component view, runtime topology, and notification/chat sequences.

`application/deliverPending.js` claims due rows with `FOR UPDATE SKIP LOCKED`, then:

- `in_app`: publishes `notification:new` and `notifications:unreadCountUpdate` through `@platform/realtime/publisher` to the recipient's personal rooms (`user_<id>`, `property_user_<id>`, `admin_<id>`), never hotel-wide broadcasts. The worker uses the Redis emitter and API pods receive the event through the Socket.IO Redis adapter; a failed publish leaves the row retryable.
- `email`: sends through SMTP with a stable Message-ID and plain-text alternative. SMTP being absent/unreachable leaves the row pending/retrying rather than acknowledging and discarding mail.

What “sent” means: `accepted_at` / “accepted by SMTP” means the provider accepted the message. It does **not** prove inbox delivery, open, or that the address belongs to the recipient. Bounces are provider-side and are not currently fed back into the outbox.

Retries use exponential backoff with jitter and a bounded attempt count, then `dead`. Expired leases are recovered after a worker crash. Replay (`delivery.repository.replay`) excludes completed rows and reuses the stored rendered payload:

```bash
yarn workspace @travelnest/server notification:replay --status dead --channel email
yarn workspace @travelnest/server notification:replay --status dead --channel email --apply
```

The command is a dry run unless `--apply` is passed. It never includes completed deliveries and never re-renders historical content.

SMTP limitation: a crash after provider acceptance but before local completion can resend. A stable Message-ID is a best-effort hint; providers do not guarantee deduplication.

## API

`/api/v1/notifications` keeps the previous shape (`data` array + `meta.page/limit/total`) and read endpoints:

- `GET /` – page, limit, `unreadOnly`, category/type/priority.
- `GET /unread-count` – count from the same visible/unexpired definition as the list.
- `PATCH /read-all` – marks visible unread rows; expired/hidden rows are untouched.
- `PATCH /:id/read` – explicit 404/403 ownership checks, idempotent.

`unreadOnly` is read from the Joi-sanitized boolean (not a string comparison), fixing the reported filter defect.

## Activation

| Type | Trigger |
| --- | --- |
| `booking_new`, `booking_confirmed`, `payment_refund`, `payout_completed`, `payout_failed`, `booking_expired`, email | Local MySQL events: payment success, refund success, payout status and booking expiry. No separate email-request event. |
| `booking_cancelled` | `booking.cancelled` recorded in the cancellation transaction. |
| `booking_completed` | Admin completion transition. |
| `payment_failed` | Stripe failed-payment handler, one occurrence per payment intent, only while the booking is payable. |
| `review_new` | Review creation (published immediately by post-moderation policy). |
| `review_response` | First property reply; reply edits do not re-publish. |
| `refund_failed` | Terminal `payment.refund_failed` from the payment refund outbox. |

## Reminders

`application/scheduleReminders.js` runs on a 5-minute sweep (Redis jobs only accelerate; the DB occurrence key is the source of truth):

- **Check-in reminder**: 09:00 hotel-local time on the day before arrival. Revalidates the booking is still `confirmed`; a restart after check-in has started cannot send a stale reminder.
- **Payment-due reminder**: 15 minutes before `payment_due_at`, only when the payment window was at least 30 minutes. Revalidates the booking is unpaid and the deadline is still in the future.
- Occurrence keys include booking, recipient, reminder kind and schedule revision (`check-in-reminder:<booking>:<date>`, `payment-due-reminder:<booking>:<dueISO>`), so repeated sweeps and multiple workers are idempotent.
- UTC instants are stored; hotel IANA time zones are used for the policy and DST is handled through `Intl`.

## Cancellation-request notifications (outstanding)

`cancellation_request_received` and `cancellation_request_decided` have enum values, templates (en/vi), and types, but **no trigger is wired**. The booking domain currently has cancellation quotes/decisions, not a persisted guest request/approval workflow. Do not simulate a request event. These two handlers remain blocked on a separately scoped booking-domain workflow; `refund.failed.*` is implemented separately.

## Observability

`notification_events_total{consumer,outcome}` counts created/duplicate/rejected source events. `notification_delivery_attempts_total{channel,status}` counts completed/failed/dead attempts. `notification_delivery_outstanding` is the current pending/retry/processing depth. Labels are bounded and never contain user, booking, address or event identifiers.

Worker `/health` reports `notificationIngestion: "mysql"` and the worker queues. Broker/SMTP outages are reflected in pending/retrying delivery rows and metrics; readiness does not depend on a notification broker consumer.

## Configuration

Notification email content is rendered by whichever process records the intent (API webhook/cancellation handlers, or the worker for reminders), and the worker performs SMTP delivery. Both processes therefore need the public app origins.

Required in production:

| Variable | Consumer | Purpose |
| --- | --- | --- |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_SECURE` | worker (injected from `api-secret`) | Real transactional SMTP credentials. Empty or unreachable values leave delivery rows retrying and eventually dead; no email is captured. |
| `SMTP_POOL`, `SMTP_MAX_CONNECTIONS`, `SMTP_MAX_MESSAGES`, `SMTP_RATE_DELTA_MS`, `SMTP_RATE_LIMIT` | worker env (defaults are safe) | Reuse one authenticated connection and pace messages. Gmail and similar providers return `454 4.7.0 Too many login attempts` when a delivery batch opens many concurrent connections. Defaults: pool on, 1 connection, 100 messages per connection, 1 message/second. |
| `DEFAULT_FROM_EMAIL` | worker configmap | From address (`notifications@trestay.com` in prod). |
| `CLIENT_HOST` | API config + worker config | Guest origin used to build booking/review links in email. |
| `ADMIN_CLIENT_HOST` | API config + worker config | Property origin used to build payout/refund/review links in email. |
| `NOTIFICATION_DELIVERY_ENABLED` | worker config | Must be `true` in production. |
| `REDIS_*` | API + worker config | Realtime pub/sub fanout, inbound/delivery/reminder queues, sessions. If Redis is down, inbox/email creation still works and realtime rows retry. |
| `DB_*` | existing secrets/config | Inbound, delivery and reminder state. |

Optional tuning (defaults shown in `server/.env.format`):

```text
NOTIFICATION_DELIVERY_MAX_ATTEMPTS=8
NOTIFICATION_DELIVERY_LEASE_MS=60000
NOTIFICATION_CHECK_IN_REMINDER_HOUR=9
NOTIFICATION_PAYMENT_DUE_LEAD_MINUTES=15
NOTIFICATION_PAYMENT_DUE_MIN_WINDOW_MINUTES=30
```

Do not set `NOTIFICATION_DELIVERY_ENABLED=false` on only one worker replica; delivery is DB-driven and every worker shares the same queues. Set it on the worker deployment as a whole.

## Go retirement

The Go notification service has been removed:

- `services/notification/`
- `.github/workflows/notification-service.yml`
- `deploy/k8s/apps/notification/` and both ApplicationSet entries
- the Compose service
- API `NOTIFICATION_SERVICE_URL` / `NOTIFICATION_SERVICE_TIMEOUT_MS`
- the dedicated `travelnest_notification` bootstrap user and grants

The normal worker uses MySQL inbound records and reuses the API's SMTP secret. Notification JetStream intake and its maintenance tooling have been removed. This change does not delete notification history. Rollback is a Git revert plus redeploy of the previous images; it must not delete notification history or reset streams. If a rollback reintroduces Go, disable Node ingestion first and reconcile any partially processed email deliveries.

Existing live databases may still contain the `travelnest_notification` MySQL user/grant; remove it separately during an approved maintenance window. Changing the bootstrap init SQL does not alter an existing database.

## NATS retirement

Realtime fanout moved from NATS JetStream to the unified `RealtimePublisher` (`server/platform/realtime/`) after analytics and media were migrated back into Node. API handlers publish through the Socket.IO server (with the Redis adapter); background workers publish through the Redis emitter on the same adapter channels. There is no NATS dependency, workload, stream, consumer, or env var. A missed realtime hint is recovered by the client refetching after reconnect; the MySQL inbox stays authoritative.

## Verification

```bash
yarn workspace @travelnest/server test:unit
yarn workspace @travelnest/client test:unit
yarn workspace @travelnest/admin-client test:unit
yarn workspace @travelnest/admin-client typecheck
yarn lint
```

Focused suite used during implementation:

```bash
cd server && npx jest __tests__/unit/modules/notification --runInBand
```

Mailpit smoke test for every email-enabled template (requires the Compose Mailpit service):

```bash
cd server && NOTIFICATION_MAILPIT_TEST=1 \
  SMTP_HOST=127.0.0.1 SMTP_PORT=1025 DEFAULT_FROM_EMAIL=notifications@travelnest.local \
  MAILPIT_HTTP_URL=http://127.0.0.1:8025 \
  npx jest __tests__/unit/modules/notification/infrastructure/email-mailpit --runInBand
```

Current verification (2026-11-30): the server unit suite passed 172 suites / 1,006 tests, with two optional standalone Mailpit tests skipped. The local-pipeline integration suite passed three tests against disposable MySQL/Redis/Mailpit: transactional rollback, preference-key normalization/idempotency with current-key precedence, and one event creating inbox plus both channel deliveries with actual SMTP capture. Only realtime publishing and the BullMQ wake-up are stubbed; this is not a browser or real-Redis end-to-end test.

```bash
yarn workspace @travelnest/server test:integration --runTestsByPath __tests__/integration/notification-local-pipeline.test.js --runInBand --forceExit
```

Targeted ESLint, architecture checks, and `git diff --check` passed. Jest used `--forceExit` for the existing open-handle issue. Browser E2E, production migrations and deployments were not run.

## Legacy code removal

Removed the unused notification JetStream consumer/decoder pipeline, drain command, durable-consumer helpers in the Node NATS adapter, the unused quarantine model, obsolete owner lookup, and direct socket emitter. The Redis pub/sub publisher and live realtime subscriptions remain. English/Vietnamese confirmation and failure mail bodies now use only the business template keys. No runtime alias/fallback, email-only creation branch, or legacy channel-suppression flag remains.

Apply migration `20261130020000-canonical-notification-preference-keys.js` with the usual deployment migration process before relying on normalized per-template preferences. It preserves existing opt-outs, gives current-key settings precedence, and is repeatable. No database migration or broker mutation is performed just by removing this source code.
