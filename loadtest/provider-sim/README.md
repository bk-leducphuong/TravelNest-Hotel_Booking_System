# Lab payment-provider simulator

A small, durable stand-in for the Stripe surface TravelNest uses, built for the
financial load suites (P3–P6 in `.local/load-testing-program-improvement-plan.md`).
It exists because Jest mocks cannot be shared by independent API and worker
processes, and because benchmarking Stripe by sending uncontrolled traffic would
measure someone else's service.

**Not a production substitute.** `server.mjs` refuses to start without
`PROVIDER_SIM_ALLOW=1` (or `--allow-lab`), and `server/config/stripe.config.js`
refuses `STRIPE_API_BASE` when `NODE_ENV=production`.

## Run it

```bash
PROVIDER_SIM_ALLOW=1 node loadtest/provider-sim/server.mjs \
  --state-dir /tmp/tn-provider \
  --port 4242 \
  --scenario loadtest/provider-sim/scenarios/faults.json
```

Point the API and worker at it:

```bash
STRIPE_API_BASE=http://127.0.0.1:4242 \
STRIPE_SIMULATOR_ALLOW=1 \
STRIPE_SECRET_KEY=sk_test_simulator \
STRIPE_WEBHOOK_SECRET=whsec_loadtest_simulator \
NODE_ENV=development \
node server/server.js
```

The same variables must be set for the worker process. The Stripe SDK keeps its
normal request/response and signature contracts; only the host changes.

## What it persists

| File | Contents |
| --- | --- |
| `state.json` | Stripe-shaped objects, counters, scenario sequences and idempotency records |
| `journal.jsonl` | One line per accepted effect, idempotent replay, conflict and webhook delivery |

The journal is evidence, not a log to rotate away mid-run. Every effect records
the idempotency key, request fingerprint, object type/id, amount, currency,
metadata, scenario and outcome. A lost response is written **before** the socket
is dropped, so the effect is retrievable after a restart and the same key returns
the same object.

## Scenarios

`scenarios/healthy.json` is the default success model.
`scenarios/faults.json` enables per-operation faults chosen by
`metadata.sim_scenario` (or an `X-Sim-Scenario` header in tests):

| Fault | Behaviour |
| --- | --- |
| `success` | Accept and persist |
| `decline` | `402 card_declined` / `charge_refund_failed` / `insufficient_funds`, no effect |
| `throttle` | `429 rate_limit` |
| `slow` | Accept after `slowMs` |
| `fail-before-accept` | `500 api_error`, no effect |
| `accept-lost-response` | Persist the effect, then destroy the connection so the caller sees a network error |
| `accept-then-error` | Persist the effect, then return `500 api_error`; the effect is retrievable but the caller sees a failed response (no SDK network retry) |

A `sequence` array forces deterministic mixed outcomes without relying on
metadata. Sequences persist in `state.json` across restarts.

Webhooks are signed with the Stripe `t=…,v1=…` HMAC scheme. `webhooks.sync: true`
waits for delivery (tests); otherwise delivery is asynchronous and its result is
journalled. `duplicate` sends the same event more than once for idempotency
checks.

## Verifying a run

`loadtest/lib/verify/provider-journal.mjs` is independent of the app services. It
checks that every local obligation has exactly one provider effect, that amounts
and currencies match, that no effect is unmatched, that one idempotency key never
produced two objects, and that a lost-response effect still has an id.

```js
import { parseJournal, verifyProviderEffects } from "../lib/verify/provider-journal.mjs";

const journal = parseJournal(readFileSync(journalPath, "utf8"));
const result = verifyProviderEffects({
  journal,
  obligations: [{ id: refundId, amount: 1500, currency: "usd" }],
  defaultMatchKey: "refund_record_id",
  objectTypes: ["refund"],
});
```

## Supported surface

`POST/GET /v1/payment_intents`, `…/:id/confirm`, `…/:id/cancel`,
`POST/GET /v1/refunds`, `GET /v1/charges/:id`,
`POST/GET /v1/customers`, `GET/POST /v1/payment_methods`, setup intents,
Connect `accounts`, `account_links` and `transfers`.

It is deliberately not a full Stripe clone: unimplemented routes return a
Stripe-shaped 404 instead of a generic HTML error, so an unsupported integration
fails loudly.
