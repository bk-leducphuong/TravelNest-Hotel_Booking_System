# Hotel Owner Payouts

Payouts transfer the hotel owner's share of a completed, paid booking from the
platform's Stripe balance to the owner's Stripe Connect account.

## Flow

```
Guest pays (PaymentIntent)
  → ledger credits hotel_owner_payable (net of platform fee)
  → booking checks out
  → refund hold period (PAYOUT_HOLD_DAYS) passes
  → payout generation groups eligible bookings per hotel/owner/currency
  → payout row + one payout_items row per booking (status pending)
  → processing claims the row and creates a Stripe transfer to the Connect account
  → ledger debits hotel_owner_payable and credits platform_cash
  → payout status paid, owner notified
```

Generation is idempotent per booking: `payout_items.booking_id` is unique. A
concurrent run that loses the race rolls its whole group back and the next run
picks it up.

## Eligibility

A booking is eligible when:

- status is `confirmed` or `completed`;
- it has a `completed` `payment` transaction;
- `check_out_date <= now - PAYOUT_HOLD_DAYS`;
- it has no `pending`/`processing` refund;
- its `cancellation_decision.outcome` is not `refund_required`/`manual_review`;
- it is not already in `payout_items`.

The hotel must have a payout-ready connected account (`payouts_enabled = true`
and `onboarding_status = completed`). Hotels without one are skipped, not
failed, so onboarding gaps do not block other hotels.

### Catalog ownership

Ownership lives in `hotel_users`; the `hotels` table has no owner column. The
fast seed pipeline creates thousands of catalog hotels without memberships, so
they cannot be paid out until a primary owner exists.

**Never assign the whole catalog to one user.** The authenticated user context
eagerly loads every hotel membership with its role and permissions; a
12k-hotel owner OOM-kills the API. Each catalog hotel gets its own isolated
owner: `catalog+<hotel_id>@travelnest.local` with a primary-owner membership.

- Migration `20261206010000-backfill-catalog-hotel-owners.js` is the historical
  shared-owner backfill. Migration
  `20261206020000-split-catalog-hotel-owners.js` corrects it by keeping
  `CATALOG_OWNER_EMAIL` only on hotels with a positive `hotel_owner_payable`
  balance (plus its oldest membership) and giving every other hotel an isolated
  owner.
- The payout owner's connected account is promoted to owner-scoped
  (`hotel_id = NULL`) so the hotels it retains can settle real payables. The
  original hotel id is stored in the account metadata for rollback.
- In production the shared-owner backfill refuses to run while k6 load-test
  bookings still have captured payments. Run `make loadtest-cleanup` first.
- `seed:all` runs the per-hotel assignment as the `Catalog Hotel Owners` step;
  `npm run seed:catalog_owner` runs it standalone.
- Seeded per-hotel owners have no connected account; their payouts are skipped
  with `NO_PAYOUT_READY_ACCOUNT` until a real owner claims the hotel and
  completes Stripe onboarding. Actual test payables stay with the payout owner.

## Grouping

One payout is created per `(hotel_id, owner_id, currency)` per generation run.
Each booking contributes one `payout_items` row with its gross, platform fee,
and net amount. If refund reservations or owner debt reduce the payable
balance, the transfer amount is clamped and the difference is recorded as
`metadata.owner_debt_deduction`.

## State machine

```
pending ──► processing ──► paid
   │            │
   │            ├────────► retry_scheduled ──► processing (retry)
   │            │                  │
   │            └────────► failed  └────────► failed | cancelled
   ├──────────► paid
   ├──────────► failed
   └──────────► cancelled

failed ──► pending | processing | cancelled
paid / cancelled are terminal
```

Transitions are enforced by `server/modules/payout/domain/payout-rules.js`.
`retry_scheduled` means the last *attempt* failed but the payout is still owed:
the amount stays reserved in the ledger (`sumReserved`) and the recovery job
retries it when `next_retry_at` elapses. `failed` is reserved for permanent
provider rejections and for retry budgets that have been exhausted.

Each attempt increments `payouts.attempt_count`; attempt 1 keeps the legacy
Stripe idempotency key (`payout-<payout_id>`), while retries use
`payout-<payout_id>-a<N>` so Stripe never replays a cached rejection from the
previous attempt.

## Stripe failure handling

- **Retryable** errors (`balance_insufficient`, `insufficient_funds`,
  `rate_limit`, `lock_timeout`) mean no transfer was created. The payout moves
  to `retry_scheduled` with exponential backoff
  (`PAYOUT_RETRY_BASE_MINUTES` × 2ⁿ, capped by `PAYOUT_RETRY_MAX_MINUTES`) and
  retries automatically until `PAYOUT_MAX_TRANSFER_ATTEMPTS` is reached.
- **Permanent** errors (invalid/closed destination, bad parameters, auth) mark
  the payout `failed` and notify the owner.
- **Unknown** outcomes (network, timeout, 5xx) leave the payout in `processing`
  with `failure_code`/`failure_message`. The recovery job replays the transfer
  using the same attempt idempotency key, so it either finds the original
  transfer or creates it exactly once.
- Transfer webhooks (`transfer.created`, `transfer.updated`,
  `transfer.reversed`) reconcile the local row even when the API response was
  lost.

## Ledger

`recordPayoutPaid` posts balanced entries:

| Account | Direction | Amount |
|---|---|---|
| `hotel_owner_payable` (hotel) | debit | payout amount |
| `platform_cash` | credit | payout amount |

The entry group key is `payout_paid:<payout_id>`, making the posting
idempotent. Pending/processing payouts remain reserved against the hotel
balance until they settle, so a second payout cannot spend the same funds.
Refunds after a payout create an owner debt (negative payable) that future
payouts automatically offset.

## API

Mounted at `/api/v1/admin/payouts` (owner/admin BFF):

| Method | Path | Purpose |
|---|---|---|
| GET | `/` | List payouts (hotel-scoped for owners) |
| GET | `/settings` | Automation/hold configuration |
| GET | `/hotels/:hotelId/summary` | Totals by status + readiness |
| POST | `/eligible` | Generate payouts (hotel-scoped for owners) |
| GET | `/:payoutId` | Payout + items |
| POST | `/:payoutId/process` | Create the Stripe transfer |
| PATCH | `/:payoutId/status` | Manual status override |
| GET | `/connected-accounts` | List Connect accounts |
| GET | `/connected-accounts/check` | Payout readiness |
| POST | `/connected-accounts` | Create a Connect account |
| POST | `/connected-accounts/:id/link` | Stripe hosted onboarding link |
| POST | `/connected-accounts/:id/sync` | Pull latest Stripe status |

Hotel-scoped callers cannot read or mutate another hotel's payout/account;
`ownerId` filters are validated against hotel ownership.

### Permissions

| Action | Permission |
|---|---|
| View payouts, summaries, settings, connected accounts | `payment.read` |
| Generate payouts, process transfers, override payout status | `payment.process` |
| Create a Connect account, open onboarding, sync status | `payment.manage_connected_accounts` |

Owners receive `payment.manage_connected_accounts` and `payment.process`, so
they can complete payout onboarding and generate/process payouts for their own
hotel. Platform admins retain global access. Managers and staff receive neither
permission.

## Scheduled automation

Jobs live in `server/modules/payout/jobs/payouts.js` and are started by
`server/workers/index.js`.

| Queue | Cadence | Work |
|---|---|---|
| `payoutGeneration` | `PAYOUT_GENERATION_INTERVAL_MS` (daily) | Generate pending payouts |
| `payoutProcessing` | event-driven | Process one payout |
| `payoutRecovery` | `PAYOUT_PROCESSING_INTERVAL_MS` (5 min) | Recover stale `processing`, enqueue due `retry_scheduled` and pending payouts when auto-process is on |

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `PAYOUT_AUTO_GENERATE` | `false` | Schedule the generation job |
| `PAYOUT_AUTO_PROCESS` | `false` | Automatically enqueue/process payouts |
| `PAYOUT_GENERATION_INTERVAL_MS` | `86400000` | Generation cadence |
| `PAYOUT_PROCESSING_INTERVAL_MS` | `300000` | Recovery cadence |
| `PAYOUT_HOLD_DAYS` | `7` | Days after checkout before payout |
| `PAYOUT_MIN_AMOUNT` | `0` | Skip groups below this net amount |
| `PAYOUT_STALE_MINUTES` | `60` | Age before a `processing` payout is recovered |
| `PAYOUT_BATCH_SIZE` | `500` | Bookings scanned per generation run |
| `PAYOUT_RECOVERY_BATCH_SIZE` | `50` | Payouts scanned per recovery run |
| `PAYOUT_RETRY_BASE_MINUTES` | `5` | First retry delay; doubles each attempt |
| `PAYOUT_RETRY_MAX_MINUTES` | `1440` | Retry backoff ceiling (24 h) |
| `PAYOUT_MAX_TRANSFER_ATTEMPTS` | `30` | Retry budget before a payout becomes terminal `failed` |

Keep both automation flags **off** until Stripe test-mode verification passes.
The manual `/eligible` + `/:payoutId/process` endpoints continue to work when
automation is disabled.

## Runbook

1. Enable `PAYOUT_AUTO_GENERATE` in staging; run one cycle; verify payout rows,
   items, ledger entries, and reserved balances.
2. Enable `PAYOUT_AUTO_PROCESS` for one hotel/owner and confirm the transfer,
   `transfer.created` reconciliation, and owner notification.
3. Enable globally and watch failed/stale counts.
4. Rollback: set both flags to `false`. Pending payouts can be cancelled through
   `PATCH /:payoutId/status`; no destructive migration is required.

## Tests

- `server/__tests__/unit/modules/payout/application/payout.service.test.js`
- `server/__tests__/unit/modules/payout/application/payout-settings.test.js`
- `server/__tests__/unit/modules/payout/application/connected-account-scope.test.js`
- `server/__tests__/unit/modules/payout/application/settleTransfer.test.js`
- `server/__tests__/unit/modules/payout/application/reconcileTransfer.test.js`
- `server/__tests__/unit/modules/payout/application/connectedAccountSync.test.js`
- `server/__tests__/unit/modules/payout/domain/payout-rules.test.js`
