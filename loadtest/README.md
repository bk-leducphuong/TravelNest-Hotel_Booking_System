# Load testing

> **Running a test, or reading the results?** Use [`RUNBOOK.md`](./RUNBOOK.md).
> It covers the bypass token, the three ways to run, a panel-by-panel dashboard
> guide, the PromQL cookbook, all 17 alert rules and a troubleshooting table.
> This file explains why the suites exist and how they are built.
>
> **Architecture and components:** [`docs/diagrams/loadtest/`](../docs/diagrams/loadtest/README.md)
> has the lab architecture, harness components and one run lifecycle.

[k6](https://k6.io) suites that generate the traffic this environment otherwise
never sees. There are no real users on this deployment, so a load test is the
only thing that:

- gives `histogram_quantile` enough samples to mean anything (at idle, a 5-minute
  window holds single-digit requests);
- exercises the `booking_*` business histograms at all;
- tells you where the system bends, so the Grafana thresholds in
  [`../deploy/k8s/monitoring/alerts/README.md`](../deploy/k8s/monitoring/alerts/README.md)
  can be derived from a measurement instead of a guess.

k6 runs from the `grafana/k6:2.4.0` container, so nothing needs installing.

## The harness

There are two execution paths:

- **k6 performance runs:** `scripts/run.sh` resolves configuration, then runs
  browsing, booking-funnel, contention, or cancellation traffic in Docker.
- **Controlled correctness and recovery cases:** Node runners under
  `scripts/run/` coordinate payout, refund, hold-expiry, and mixed scenarios.
  Some call backend services directly; these are component checks rather than
  HTTP throughput measurements.

The k6 entry point resolves and validates the run before sending requests:

```
scripts/run.sh → scripts/run/resolve-experiment.mjs → lib/config/config.mjs
       → manifest.json (before k6) → k6 in Docker → summary.json → manifest.json (finished)
```

### Where to find code

| Task                                                | Location                                                                     |
| --------------------------------------------------- | ---------------------------------------------------------------------------- |
| Start a k6 run                                      | `scripts/run.sh`; public commands remain in the root Makefile                |
| Coordinate a matrix, correctness case, or mixed run | `scripts/run/`                                                               |
| Create, reset, or clean up test-owned data          | `scripts/fixtures/`, including SQL templates in `sql/`                       |
| Check database and financial invariants             | `scripts/verify/` and `lib/verify/`                                          |
| Analyze results, compare runs, or compute verdicts  | `scripts/analysis/` and `lib/analysis/`                                      |
| Capture deployment state and telemetry              | `scripts/telemetry/` and `lib/telemetry/`                                    |
| Authenticate or provision a remote generator        | `scripts/infra/`                                                             |
| Resolve configuration or validate experiments       | `lib/config/`                                                                |
| Validate fixture formats and build fixture SQL      | `lib/fixtures/`                                                              |
| Change generated HTTP traffic                       | `k6/*.js` and `k6/workloads/`                                                |
| Change the load shape                               | `k6/profiles/`                                                               |
| Simulate provider outcomes and webhook behavior     | `provider-sim/`                                                              |
| Read findings or inspect run artifacts              | `reports/` for committed findings; `results/<run-id>/` for ignored artifacts |
| Read the dashboard                                  | `dashboard/`                                                                 |

`lib/runtime.mjs` contains Node CLI and local database helpers. Small shared
contracts such as `dates.mjs`, `mix.mjs`, and `thresholds.mjs` stay at the lib
root. k6 imports only runtime-compatible code; do not introduce Node imports
into its shared dependency chain.

When debugging, start with the public Make command, follow its runner, then
inspect the relevant `lib/` implementation and the run's artifacts. A failed
HTTP threshold and a failed financial invariant are separate findings.

- **Profiles** — `smoke` (20 s plumbing), `baseline` (the original ramping-VU
  shape), `capacity` (constant arrival rate), `soak`, `spike`, `recovery`.
  One workload, several executors.
- **Contention** — competing requests at one controlled fixture, verified against
  the database (`verification.json`), not just by response codes.
- **Targets** — `local`, `staging`, `prod`. Staging has no URL defaults, and
  non-prod runs never read production secrets or the production Keycloak URL.
- **Experiments require an explicit target.** `--profile capacity` without
  `--target` is an error, so nobody accidentally benchmarks production.
- **Configuration precedence** — flags > exported environment >
  `.env.<target>` > `.env` > defaults. `make X=1` and `run.sh --x 1` resolve
  identically because both call the same resolver.
- **Dry run** — `--dry-run` prints the resolved configuration and the planned
  impact, then exits without HTTP, token minting, Docker, or a VM.
- **Artifacts** — one directory per run under `loadtest/results/<run-id>/`.
- **Evidence** — `analysis.json` derives steady-state, recovery and repeat
  evidence; `verdict.json` keeps performance, correctness, environment and
  evidence judgments separate; `faults.json` records explicit lab actions.

```bash
make loadtest-local ARGS="--dry-run"       # show what a run would do
make loadtest-capacity TARGET=local RATE=20 DURATION=10m
make loadtest-matrix TARGET=local
make loadtest-hold-expiry FIXTURE=... COUNT=100
make loadtest-refund FIXTURE=...
node loadtest/scripts/analysis/compare-results.mjs results/run-a results/run-b
```

Harness tests use Node's built-in runner and need no cloud:

```bash
node --test "loadtest/tests/*.test.mjs"
LOADTEST_E2E=1 node --test --test-name-pattern="end to end" loadtest/tests/runner.test.mjs
```

The root shortcut is `yarn test:loadtest`. These tests validate the harness;
they do not establish application capacity or replace a real-stack run.

The opt-in end-to-end test serves a fixture API from Node and runs a real k6
smoke through Docker, including the failed-threshold exit code (99).

## Read path

Anonymous, read-only, no writes. Drives the five routes that produce most of the
API latency signal:

| Endpoint                                     | Weight | Why                                 |
| -------------------------------------------- | ------ | ----------------------------------- |
| `GET /api/v1/search/hotels`                  | 30%    | heaviest query; owns the MySQL tail |
| `GET /api/v1/hotels/:hotelId`                | 25%    | detail page, media joins            |
| `GET /api/v1/hotels/:hotelId/rooms`          | 20%    | availability + pricing              |
| `GET /api/v1/search/hotels/:id/availability` | 20%    | per-hotel availability              |
| `GET /api/v1/search/destinations/trending`   | 5%     | cheap, cacheable, sanity check      |

```bash
make loadtest                 # prod, 12 peak VUs, ~10m30s
make loadtest-local           # localhost:3000
make loadtest-smoke           # 2 VUs, 20 s
make loadtest VUS=25 CITY="Da Nang"            # knobs are make variables
make loadtest-local DATASET=diverse            # bounded spread instead of one hot city
make loadtest-local ARGS="--dry-run"           # resolve and print, start nothing
./loadtest/scripts/run.sh --vus 25 --city "Da Nang"   # or flags on run.sh
```

Shape: 1 min ramp to 4 VUs, 1 min to peak, 8 min at peak, 30 s ramp down.
The run must be **at least ~10 minutes**: Alloy scrapes every 60 s and the
alert rules use 5-minute `rate()` windows, so anything shorter yields a handful
of points and quantiles that move on noise. Results land in
`loadtest/results/<run-id>/` as `summary.json` plus the raw data.

### Capacity profile

`--profile capacity` swaps the executor for `constant-arrival-rate`: k6 starts
`RATE` iterations per `TIME_UNIT` regardless of response time. One iteration is
one API request with no think time, so the offered rate is the API's rate. When
the generator cannot keep up, k6 counts **dropped iterations** and the run is
reported `inconclusive` — never as a capacity pass.

```bash
make loadtest-capacity TARGET=local RATE=20 DURATION=10m
./loadtest/scripts/run.sh --target local --profile capacity --rate 20 --duration 10m
```

A single rate is not capacity. Use the matrix (warm-up, sweep, boundary repeats)
described in [`experiments/README.md`](./experiments/README.md):

```bash
make loadtest-matrix TARGET=local
```

## Artifacts and verdicts

Every run writes one directory, created before k6 starts:

```
loadtest/results/<run-id>/
  manifest.json   identity, commit, target, load shape, dataset id, generator, status
  summary.json    normalized results + the raw k6 summary under `raw`
  console.log     k6 stdout/stderr, including checks and aborts
  analysis.json   steady-state window, API intervals, recovery/repeat evidence
  verdict.json    performance/correctness/environment/evidence, with caveats
  faults.json     explicit lab faults (when recorded)
  environment.json / telemetry/   observed environment and collector samples (opt-in)
```

`summary.json` separates **offered** load (rate, duration) from **achieved**
load (requests, requests/second, expected iterations, dropped iterations), and
reports per-endpoint sample counts, p50/p95/p99, check pass counts and every
threshold verdict.

The verdict is stricter than k6's exit code:

| Verdict        | Meaning                                                                                             |
| -------------- | --------------------------------------------------------------------------------------------------- |
| `pass`         | every threshold passed for the whole interval, no throttling, no dropped iterations, enough samples |
| `inconclusive` | dropped iterations (generator could not offer the rate) or too few samples — **not** a pass         |
| `fail`         | a latency/error/throttle threshold was crossed                                                      |

Shell exit status is k6's: `0` pass, `99` failed threshold, `108` aborted.
`run.sh` preserves it through `tee`, and a failed threshold never becomes a
successful shell exit.

Comparison refuses unlike runs:

```bash
node loadtest/scripts/analysis/compare-results.mjs results/run-a results/run-b
node loadtest/scripts/analysis/compare-results.mjs --matrix results/capacity-*/r*
```

Differences in suite, profile, workload mix, dataset, target or generator are
refused (exit 1) unless `--override` is passed, and the override is printed so a
report cannot drop the caveat. `--matrix` sorts by rate and reports the highest
passing rate, the first failing rate, or an explicit lower bound.

## Concurrent booking correctness

`--contention` drives competing requests at one controlled room/date tuple and
then verifies the database. It does not search or redistribute load, because the
question is not "can the API answer" but "is the inventory invariant true".

| Case                      | Execution                                                                  | Invariant                                      |
| ------------------------- | -------------------------------------------------------------------------- | ---------------------------------------------- |
| `last-room`               | 10 guests, one room, one bounded attempt window                            | active allocation ≤ 1                          |
| `limited-stock`           | 20 guests, five rooms                                                      | active allocation ≤ 5                          |
| `hold-expiry`             | one unpaid hold forced past `expires_at`, then 10 guests race for the room | expiry releases once; capacity restored        |
| `duplicate-booking`       | identical concurrent `POST /bookings`, one `Idempotency-Key`               | exactly one booking effect                     |
| `cancellation-retry`      | concurrent `DELETE /bookings/:id`, one cancellation quote                  | inventory released exactly once                |
| `duplicate-payment-event` | one signed `payment_intent.succeeded` delivered 3× concurrently            | one confirmation/payment/ledger/webhook effect |

```bash
make loadtest-fixtures ROOMS=5 GUESTS=20           # create the fixture once
make loadtest-contention TARGET=local FIXTURE=loadtest/fixtures/generated/<id>.json CASE=last-room
make loadtest-contention TARGET=local FIXTURE=... CASE=all
./loadtest/scripts/fixtures/cleanup.sh --fixture loadtest/fixtures/generated/<id>.json --yes
```

Fixtures are local-only and contain generated identity passwords
([`fixtures/README.md`](./fixtures/README.md)). The runner resets inventory to the
case capacity before each case, so cases are independent.

Two cases have prerequisites the runner checks rather than hides:

- `hold-expiry` needs the BullMQ worker (`yarn dev:bullmq-worker`). The runner
  moves the prepared hold's `expires_at` into the past and waits for the worker to
  release it; if it does not, the run aborts instead of pretending to pass.
- `duplicate-payment-event` needs a Stripe **test** secret key and the webhook
  signing secret (`whsec_...`) in `server/.env.development` or the environment.
  It creates a real test PaymentIntent, confirms it with `pm_card_visa`, then
  delivers the provider's event (or a correctly signed event built from the real
  succeeded intent) three times concurrently. There is no unsigned webhook bypass.

What makes this suite different from the others:

- **Documented outcomes, not "any 4xx".** `201` is accepted,
  `409 ROOMS_NOT_AVAILABLE` is an expected sold-out business outcome,
  `409 REQUEST_IN_PROGRESS` / `409 BOOKING_*` are documented replay conflicts.
  Anything else is `contention_unexpected` and fails the run.
- **`verification.json` decides the result.** It reconciles `room_inventory`
  counters against active hold/booking rows, checks `held + booked ≤ total`, and
  applies the case expectation (accepted count, one booking per key, cancellation
  released once). It runs even when k6 fails.
- **A failed invariant is a failed run**, even if k6 exited 0. Conversely, k6
  thresholds can fail while the invariants hold; the exit status is non-zero and
  the artifact says which layer failed.

The suite exists because it found a real defect: ten concurrent holds could all
take the last room, since availability was a read-then-write check. The fix moves
the guard into the inventory `UPDATE ... WHERE total_rooms - booked_rooms -
held_rooms >= quantity`, and the integration test
`server/__tests__/integration/hold-inventory-contention.test.js` covers it.
Refund-exactly-once for cancellations of paid bookings is covered by the existing
`server/__tests__/integration/cancellation-refunds.test.js`.

## Capacity confirmation

A sweep that stops at the first failing rate is discovery, not a capacity claim.
Experiment schema v2 adds `confirmation`:

```json
"candidateRepeats": 3,
"confirmation": { "enabled": true, "confirmFailing": true, "interleave": true }
```

`candidateRepeats` is the total executions per confirmed rate (the sweep run
plus two confirmations). `confirmFailing` re-runs the first non-passing rate;
`interleave` alternates passing/failing confirmations. `matrix.json` records the
counts and `mixedRates`; `analysis.json` reports median and range per rate. A
rate that both passed and failed is reported as mixed, not as the best run.

Fresh-overlay confirmation and rotated variant order still need an external
orchestration step. `variant` labels the deployment in every manifest and
comparison, but the matrix runner does not create a cluster.

## Hold-expiry worker backlog

`hold-expiry` scans MySQL, not one BullMQ job per hold. A completed scan is not
completion; the unit is a hold that became due and was released.

```bash
make loadtest-fixtures ROOMS=200 GUESTS=2
make loadtest-hold-expiry FIXTURE=loadtest/fixtures/generated/<id>.json COUNT=100
make loadtest-hold-expiry FIXTURE=... RATE=5 DURATION=60s
```

The driver creates holds through the authenticated `POST /api/v1/hold`, moves
their `expires_at` into the past (the API hardcodes 15 minutes; this is a
documented lab acceleration), and polls MySQL until the real worker releases
them. `analysis.json` records due→released latency, backlog, drain time and
unresolved IDs. `verification.json` checks every hold was released and the
fixture room's `held_rooms`/`booked_rooms` reconcile. A `200 /health` from the
worker is not evidence of progress.

## Paid cancellation/refund (lab provider)

Paid financial runs use the provider simulator, never uncontrolled Stripe
traffic:

```bash
make loadtest-provider STATE_DIR=/tmp/tn-provider PROVIDER_SCENARIO=loadtest/provider-sim/scenarios/webhook.json
# API/worker: STRIPE_API_BASE=http://127.0.0.1:4242 STRIPE_SIMULATOR_ALLOW=1
make loadtest-financial-fixtures FIXTURE=... BOOKINGS=20 OUT=loadtest/fixtures/generated/financial-<id>.json
make loadtest-refund FIXTURE=loadtest/fixtures/generated/financial-<id>.json
make loadtest-payout-fixtures FINANCIAL_FIXTURE=... OWNER_ID=... ACCOUNT_ID=... OUT=...
make loadtest-payout FIXTURE=loadtest/fixtures/generated/payout-<id>.json --mode both
```

The fixture preparation runs the normal flow: hold → pending booking → payment
intent → provider confirm → signed webhook → confirmed. The suite then cancels
each booking once (quote → cancel → settlement poll). `verification.json` is
independent of the cancellation service: it checks refund amounts, provider
effects, ledger balance/cash, and inventory release. A `processing` refund at
the deadline is unresolved, never a pass. See
[`provider-sim/README.md`](./provider-sim/README.md) and
[`fixtures/README.md`](./fixtures/README.md).

Payout generation/processing has a separate **component benchmark**:
`prepare-payout-fixtures.mjs` verifies a primary owner and payout-ready
connected account, then `run-payout.mjs` calls the payout service directly. It
measures allocation/transfer/ledger behaviour, not admin HTTP latency; run the
admin path separately before calling it end-to-end. `--mode verify --payout-id
<id>` rechecks an existing payout without another transfer. The financial fixture must
have checked out before the payout cutoff, so create its base fixture with a
past stay window. `payout-verification.mjs` checks one payout item per booking,
item/payout arithmetic, transfer effects and `payout_paid` ledger groups.

A focused duplicate-cancellation case is separate from the rate sweep:

```bash
AUTH_TOKEN=... make loadtest-refund-case CASE=duplicate-cancel \
  FIXTURE=loadtest/fixtures/generated/financial-<id>.json \
  BASE_URL=http://localhost:3000 MYSQL_ENV_FILE=server/.env.development
```

It fires five concurrent cancellations with one quote and requires exactly one
non-replay success, one refund/provider effect and a clean independent
verification. `CASE=lost-response` starts the simulator with
`refunds.sequence: ["accept-lost-response"]`: the provider accepts the refund and
drops the response, then the worker must reconcile the same external effect
without a duplicate.

The runner also covers the remaining P5 cases:
`duplicate-refund` (pause the worker, run two attempts on one obligation),
`provider-decline` (decline then success across retry/backoff),
`duplicate-webhook` (replay `refund.updated` and send a stale `refund.created`),
`worker-interruption` (hold the worker while the obligation is created), and
`partial-refund`/`non-refundable` (policy-specific amounts). Use an isolated
worker/database; a shared worker that scans all due refunds can claim the test
obligation with the wrong provider configuration.

## Faults and mixed runs

```bash
node loadtest/scripts/telemetry/record-fault.mjs --run-dir results/<id> \
  --action "restart one api replica" --target deployment/api \
  --expected-impact "one replica unavailable for <60s"
node loadtest/scripts/telemetry/record-fault.mjs --run-dir results/<id> \
  --id <fault-id> --outcome observed --detail "readiness returned in 12s"
node loadtest/scripts/run/run-mixed.mjs --target local --browsing-rate 20 \
  --browsing-duration 10m --hold-expiry-fixture ... --count 100
```

Fault injection is explicit and separate from the load profile. `analysis.json`
uses `faults.json` to time recovery against a predeclared envelope (default:
three consecutive one-minute windows within 20% throughput and 2× baseline p95).
A recovery run with no fault is only a load-profile validation. The mixed runner
keeps one manifest per child and writes `mixed.json`; declared rates are inputs,
not a model of real customer traffic.

## Soak, spike and recovery

Endurance profiles reuse the browsing workload and add wall-clock phase markers
(`phases.json`), so a report can align the run with server telemetry.

```bash
make loadtest-soak TARGET=local RATE=15 DURATION=2h
make loadtest-spike TARGET=local RATE=20          # peak = 120% of RATE
make loadtest-soak TARGET=local RATE=20 DURATION=20m ARGS="--dry-run"
```

| Profile    | Shape                                                                                   | Default                       |
| ---------- | --------------------------------------------------------------------------------------- | ----------------------------- |
| `soak`     | `constant-arrival-rate` at 60–70% of measured capacity                                  | 2 h                           |
| `spike`    | `ramping-arrival-rate`: normal → ramp → peak hold → normal → recovery observation       | peak 120% of rate, 120 s hold |
| `recovery` | moderate `constant-arrival-rate` while an operator performs one documented fault action | 5 min                         |

Fault injection is deliberately **not** part of the profile: restarting a replica
is an explicit, timestamped operator step, never a side effect of a load test.
Dropped iterations make the verdict `inconclusive` here too — if the generator
cannot offer the rate, the run measures the generator.

`phases.json` records when each phase actually started (from k6 console markers),
which is more honest than planned offsets; the scrape interval still bounds the
resolution.

## Booking funnel (writes data)

`loadtest/k6/booking-funnel.js` performs hold → pending booking → read-back,
which is what feeds `booking_checkout_duration_seconds`. It creates real rows,
so it stays behind two explicit gates:

```bash
make loadtest-funnel          # no payment
make loadtest-funnel-pay      # pays each booking with a Stripe test card
```

- Throughput is ~1 booking / 15 s to stay under the write limiter (60 requests
  per 15 min on `POST /hold` and `POST /bookings`). A 10-minute run creates ~35
  bookings.
- The bookable window is discovered at setup (probes the next four weeks), then
  each iteration rotates over the dates that actually have inventory.
- The confirmation stages (`booking_confirmation_*`) need a payment and webhook.
  `make loadtest-funnel-pay` pays each booking immediately with a Stripe
  **test-mode** key, which fills them with realistic values. Without it the
  suite stops at `pending_payment` and those panels show `0`. Confirmed payments
  write `payments`/`transactions`/`ledger_entries` too, so finish with
  `make loadtest-cleanup`.

**Getting an `AUTH_TOKEN`:** the API authenticates with Keycloak bearer tokens.
The SPA client (`travelnest-web`) uses authorization-code + PKCE with direct
access grants disabled (`unauthorized_client`), so it cannot be scripted. Use
the dedicated `travelnest-loadtest` client instead:

`make loadtest-funnel` mints this token for you from `loadtest/.env`. The manual
equivalent:

```bash
export LOADTEST_USERNAME=loadtest@trestay.com
read -rs LOADTEST_PASSWORD && export LOADTEST_PASSWORD
loadtest/scripts/infra/get-token.sh --verify     # sub / email / email_verified
AUTH_TOKEN="$(loadtest/scripts/infra/get-token.sh)" make loadtest-funnel
```

`KEYCLOAK_URL=http://localhost:8080` points the script at the local Keycloak.

Until one of those exists, run the read path only.

### The load-test client

`travelnest-loadtest` is declared in
[`server/infra/keycloak/travelnest-realm.json`](../server/infra/keycloak/travelnest-realm.json)
and both k8s overlays. The `keycloak-realm-reconcile` PostSync job applies it
with `partialImport … OVERWRITE`, so committing the client is the whole
deployment.

| Setting                                  | Why                                                                                                               |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `publicClient: true`                     | no client secret to commit or rotate                                                                              |
| `standardFlowEnabled: false`             | it is not a browser app                                                                                           |
| `directAccessGrantsEnabled: true`        | allows `grant_type=password` for k6                                                                               |
| `access.token.lifespan: 1800`            | the realm default is 300 s; a 10-minute run needs longer                                                          |
| default scopes incl. `travelnest-claims` | that scope is what puts `email` / `email_verified` in the **access token**; without it every request 401s or 403s |
| audience mapper → `travelnest-web`       | the API rejects tokens without that audience (`KEYCLOAK_AUDIENCE`)                                                |

The **user** is not in the realm file — the reconcile job leaves `users` alone,
and the file has none. Create it once per environment
(**Realm `travelnest` → Users → Add user**), then:

- **Email verified ✓** — `identity.service.js` returns
  `403 EMAIL_VERIFICATION_REQUIRED` without the `email_verified` claim.
- Credentials → **Set password**, _Temporary_ off.
- Default `user` realm role is enough; the guest endpoints only need a valid
  token.

The realm has `bruteForceProtected: true`, so a wrong password retried by the
run locks the account and every later iteration 401s.

### Cleanup

A 10-minute run writes ~35 pending bookings, all tagged
`special_requests LIKE 'k6 load test%'`:

```sql
DELETE br FROM booking_rooms br
  JOIN bookings b ON b.id = br.booking_id
  WHERE b.special_requests LIKE 'k6 load test%';

DELETE FROM bookings WHERE special_requests LIKE 'k6 load test%';
```

Holds expire on their own. The first authenticated request also auto-provisions
a `users` row for the load-test identity — remove it, and disable the client,
when you are done: a public client with the password grant is a scriptable
login endpoint for anyone who knows its ID.

## The rate limiter will throttle you

`server/middlewares/rate-limitter.middleware.js` allows **300 requests / 15 min
per client** (`RATE_LIMIT_MAX`) and **60 writes / 15 min** (`RATE_LIMIT_WRITE_MAX`).
A 12-VU read test issues a few thousand requests, so it trips HTTP 429 within
seconds.

Two mechanisms exempt a generator, both honoured by the **global and write**
limiters only — auth keeps its limit, so a bypass cannot be turned into
credential stuffing.

### Bypass token (preferred)

`RATE_LIMIT_BYPASS_TOKEN` on the API, sent as `X-Load-Test-Token`. Empty means
disabled. The value lives in the API Secret, never in the ConfigMap or Git.

```bash
# read automatically for the prod target from deploy/k8s/.env.prod
make loadtest

# non-prod targets never read production secrets: supply the token yourself
BYPASS_TOKEN=... make loadtest-local
```

This is the right choice for anything ephemeral: a throwaway Hetzner server gets
a new IP every run, so an IP allowlist would need a config commit per test — and
a forgotten entry can be inherited by whoever is assigned the recycled address.

### IP allowlist

`RATE_LIMIT_ALLOWLIST` takes addresses and CIDR subnets. Useful for a long-lived
box or local development:

```bash
RATE_LIMIT_ALLOWLIST=127.0.0.1,::1 node server.js
```

- Client identity comes from Cloudflare's `CF-Connecting-IP`, not `req.ip`. See
  [`server/utils/clientIp.util.js`](../server/utils/clientIp.util.js).
- Both address families matter: a machine that egresses over IPv6 needs its v6
  address (or `/64`) listed, otherwise an IPv4-only entry silently does nothing.
- Remove entries when the machine goes away. A stale entry for a recycled IP is
  a standing bypass.

The scripts abort after two consecutive 429s rather than reporting a throttle as
latency, so a misconfigured exemption fails loudly instead of producing a fast,
meaningless curve.

## Running from a throwaway Hetzner server

`scripts/infra/run-on-hetzner.sh` creates a `cx23` in `hel1`, waits for cloud-init
(Docker + jq + rsync + the k6 image), syncs the suite (`k6/`, `lib/`,
`scripts/`), checks the generator's CPU/RAM/disk into the manifest, mints a token
for write suites, runs it, pulls the artifacts back — **even when the run fails**
— and deletes the server on exit, including on Ctrl-C.

```bash
export BYPASS_TOKEN=...          # from the api-secret
./loadtest/scripts/infra/run-on-hetzner.sh                 # read path, 12 VUs
./loadtest/scripts/infra/run-on-hetzner.sh --vus 25
./loadtest/scripts/infra/run-on-hetzner.sh --target staging --profile capacity --rate 20 --duration 10m
LOADTEST_PASSWORD=... ./loadtest/scripts/infra/run-on-hetzner.sh --funnel --duration 5m
```

Every experiment option is resolved by the same `scripts/run/resolve-experiment.mjs`
as `run.sh`; `--keep`, `--type`, `--location`, `--name` and `--skip-preflight`
belong to the runner itself.

A run costs roughly **one cent** (€0.0104/h, rounded up to a full hour). The
script runs a preflight check first and refuses to start if the target answers
with `RateLimit-*` headers, so a throttled run fails in seconds instead of
wasting ten minutes.

`--keep` leaves the server running and prints the delete command. Note that
**stopping** a Hetzner server does not stop billing — only deletion does.

## After a run

1. Read `verdict` first. `inconclusive` is not a pass: check dropped iterations
   and sample counts before looking at a percentile.
2. Read `p95` per endpoint from `summary.json`.
3. Set each Grafana threshold to roughly **2–3× the measured peak p95** — tight
   enough to fire on a real regression, loose enough not to page on a normal
   spike.
4. Update the threshold table in
   [`../deploy/k8s/monitoring/alerts/README.md`](../deploy/k8s/monitoring/alerts/README.md)
   with the measured numbers and the run date, so the numbers have provenance.
5. Cross-check the dashboards: a run should be visible as a step in request rate
   on `travelnest-api-performance` within a minute of starting.
6. Keep the run directory while a number is quoted. Curated write-ups go in
   [`reports/`](./reports/README.md); raw results stay gitignored.

## What this does not answer

The VPS is a single CAX21 with one API replica capped at 1 CPU, sharing the box
with MySQL, Redis and Keycloak. A load test tells you where
_that_ deployment bends. It is not a capacity plan, and it does not replace
traffic from real users — there are none.

Scaling variants can be measured against prod itself (there is no staging):
see [`RUNBOOK.md`](./RUNBOOK.md#scaling-on-prod-gitops-only-no-staging). Those
numbers describe **same-host replication** on this four-core box with a shared
128 MiB-buffer-pool MySQL, not unlimited cluster scalability, and each variant is
a GitOps commit to the prod overlay.
