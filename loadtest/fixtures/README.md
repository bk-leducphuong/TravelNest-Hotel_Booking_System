# Contention fixtures

A contention run needs one isolated hotel + room + stay window and a set of
verified guest identities, so every competitor hits the same inventory. That is
what a fixture file describes.

- `contention.example.json` — the shape, with no real secrets.
- `generated/` — created by `scripts/fixtures/prepare-fixtures.sh`, gitignored, mode 0600,
  and it **does** contain generated identity passwords.

## Create one

```bash
make loadtest-fixtures ROOMS=5 GUESTS=20
# or explicitly:
./loadtest/scripts/fixtures/prepare-fixtures.sh --rooms 5 --guests 20 \
  --out loadtest/fixtures/generated/run.json
```

What it does, on the local stack only:

1. inserts a hotel named `loadtest-fixture:<runId>`, one room and the inventory
   rows for the stay window (price 100 USD/night, `total_rooms` = `--rooms`);
2. creates `--guests` Keycloak users `loadtest+contention-<runId>-<n>@example.com`
   with generated passwords, `emailVerified`, and the `travelnest-loadtest`
   client;
3. verifies each identity by minting a token and checking the `email_verified`
   claim and the audience (`travelnest-web`);
4. writes the fixture JSON with mode 0600.

The fixture is refused for any target other than `local`: creating inventory or
users in another environment needs a deliberate strategy, not a guessed default.

## Use it

```bash
make loadtest-contention TARGET=local FIXTURE=loadtest/fixtures/generated/run.json CASE=last-room
make loadtest-contention TARGET=local FIXTURE=... CASE=all
```

`run-contention.sh` resets the fixture's inventory to the case capacity before
each case (1 for `last-room`, 5 for `limited-stock`), so cases cannot inherit each
other's holds. The reset is scoped to the fixture hotel/room.

## Remove it

```bash
./loadtest/scripts/fixtures/cleanup.sh --fixture loadtest/fixtures/generated/run.json        # preview
./loadtest/scripts/fixtures/cleanup.sh --fixture loadtest/fixtures/generated/run.json --yes  # apply
```

Cleanup deletes only rows whose `hotel_id` is the fixture's, verifies the hotel
name still carries the marker first, and removes the Keycloak identities and the
`webhook_event_logs` rows that reference the fixture's payment intents. The
`users` rows the API auto-provisioned are retained: they are inert, keyed by the
run-specific emails, and deleting them would cascade into unrelated tables (the
same convention the booking funnel already uses).

## Prerequisites per case

| Case                      | Needs                                                                 |
| ------------------------- | --------------------------------------------------------------------- |
| `last-room`, `limited-stock` | nothing beyond the local API and MySQL                             |
| `hold-expiry`             | the BullMQ worker: `yarn dev:bullmq-worker` (30 s scan interval)       |
| `duplicate-booking`, `cancellation-retry` | nothing beyond the local API and MySQL                |
| `duplicate-payment-event` | `STRIPE_SECRET_KEY` (`sk_test_...`) and `STRIPE_WEBHOOK_SECRET` (`whsec_...`) |

`hold-expiry` does not wait 15 minutes: `scripts/fixtures/expire-hold.mjs` moves the
prepared hold's `expires_at` into the past and then waits for the worker to
release it. That is the same state a natural expiry produces, and the release
still runs through the real worker path. If the hold is still active after
`HOLD_EXPIRY_WAIT_SECONDS` (default 90), the run aborts instead of measuring
nothing.

`duplicate-payment-event` confirms a real Stripe **test** PaymentIntent with
`pm_card_visa`, then posts the `payment_intent.succeeded` event three times
concurrently with a valid `Stripe-Signature`. It prefers the provider's own event
from the Stripe Events API and falls back to a signed event built from the real
succeeded intent. The case never disables signature verification.

## Financial fixtures

The paid cancellation/refund suite uses a second fixture that extends this one
with confirmed bookings paid through the lab provider:

```bash
make loadtest-financial-fixtures FIXTURE=loadtest/fixtures/generated/<id>.json \
  BOOKINGS=20 OUT=loadtest/fixtures/generated/financial-<id>.json
```

`prepare-financial-fixtures.mjs` drives hold → booking → payment intent →
provider confirm → signed webhook → confirmed, and writes the booking IDs,
amounts and provider journal path. It refuses to run against a non-simulator
provider. Cleanup is the same `cleanup.sh --fixture <base fixture>` path: the
bookings belong to the fixture hotel.

## Limits

- The fixture is for the local stack. A staging fixture needs a documented way to
  reach that database and provision users; that is an open decision in the plan.
- The payment case creates real test-mode PaymentIntents. They cost nothing, but
  they do appear in the Stripe test dashboard.
