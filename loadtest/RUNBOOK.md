# Load testing runbook

Everything needed to generate load against TravelNest, read the result, and work
out whether a number is a real regression or noise. Companion to
[`README.md`](./README.md), which covers the suite's design.

- [1. How this works](#1-how-this-works)
- [2. Prerequisites](#2-prerequisites)
- [3. The rate-limiter exemption](#3-the-rate-limiter-exemption)
- [4. Choosing where to run](#4-choosing-where-to-run)
- [5. The suites](#5-the-suites)
- [6. Reading the k6 summary](#6-reading-the-k6-summary)
- [7. Reading the dashboards](#7-reading-the-dashboards)
- [8. The four signals](#8-the-four-signals)
- [9. PromQL cookbook](#9-promql-cookbook)
- [10. Alerts](#10-alerts)
- [11. What normal looks like](#11-what-normal-looks-like)
- [12. Troubleshooting](#12-troubleshooting)
- [13. Cost and cleanup](#13-cost-and-cleanup)

---

## 1. How this works

```
k6 (generator)  ──HTTP──▶  Cloudflare ──▶ tunnel ──▶ Traefik ──▶ API pod ──▶ MySQL / Redis
                                                                    │
                                                     prom-client ────┘
                                                            │ scrape :9464 every 60s
                                                            ▼
                                                          Alloy ──▶ Grafana Cloud
```

The single most important distinction in this document:

|                 | Measured where                 | Includes                                           | Used for                       |
| --------------- | ------------------------------ | -------------------------------------------------- | ------------------------------ |
| **Server-side** | Inside Express (`prom-client`) | Handler + DB/Redis time only                       | Dashboards, alerts, thresholds |
| **Client-side** | k6                             | DNS + TLS + Cloudflare + tunnel + network + server | The guest's experience         |

They are different numbers for the same request and both are real. A search that
takes 750 ms server-side showed 1,046 ms from a Helsinki generator and 1,600 ms
from a laptop in Vietnam. When you read a p95, always ask which one it is.

Consequences worth internalising:

- **Thresholds come from server-side numbers.** The dashboards and the alerting
  rules never see Cloudflare or your ISP, so a laptop run is still valid for
  checking whether a panel works and whether a change regressed the server.
- **Sample size is the whole game.** `histogram_quantile` on seven samples is
  one request wearing a percentile costume. The API gets roughly one request
  every 40 seconds when idle, so percentiles there are meaningless; that is why
  the tests run for ten minutes at double-digit request rates.
- **Rate windows matter.** Metrics are scraped every 60 s. A 5-minute `rate()`
  needs ~5 minutes of load to fill, a 1-hour panel needs an hour. A 90-second
  test produces a spike, not a curve.

## 2. Prerequisites

| Need                  | Why                                                 | Check                                      |
| --------------------- | --------------------------------------------------- | ------------------------------------------ |
| Docker                | k6 runs from `grafana/k6:2.4.0`, nothing to install | `docker version`                           |
| The bypass token      | Otherwise you are capped at 300 requests / 15 min   | [section 3](#3-the-rate-limiter-exemption) |
| `hcloud` + an SSH key | Only for the ephemeral Hetzner runner               | `hcloud server list`                       |
| `gcx`                 | Only for querying Grafana from the CLI              | `gcx api /api/health`                      |

The k6 image is pulled on first use (~100 MB).

## 3. The rate-limiter exemption

The API allows **300 requests / 15 min per client** and **60 writes / 15 min**
(`RATE_LIMIT_MAX`, `RATE_LIMIT_WRITE_MAX`). A ramp issues thousands, so it will
be throttled unless it is exempt.

Two mechanisms exist; the token is the one to use. For the **prod** target you do
not set it by hand: `run.sh` reads `RATE_LIMIT_BYPASS_TOKEN` from
`deploy/k8s/.env.prod` and runs the preflight for you. Non-prod targets never
read production secrets — supply `BYPASS_TOKEN` yourself, or disable the limiter
on that target. The manual equivalent, if you need it:

```bash
export BYPASS_TOKEN=$(sed -n 's/^RATE_LIMIT_BYPASS_TOKEN=//p' deploy/k8s/.env.prod)

# proof it is applied: no output means exempt
curl -s -D - -o /dev/null -H "X-Load-Test-Token: $BYPASS_TOKEN" \
  https://api.trestay.com/api/v1/search/destinations/trending?limit=4 | grep -i ratelimit
```

- Value lives in the `api-secret` (SOPS-encrypted) and your local
  `deploy/k8s/.env.prod`; never commit it.
- The API compares it in constant time and **only** exempts the global and write
  limiters. The auth limiter is untouched.
- Read it from the file as above rather than pasting it, so it stays out of shell
  history.

### IP allowlist (for long-lived machines)

`RATE_LIMIT_ALLOWLIST` in the API ConfigMap takes addresses and CIDR subnets.
Skip it for ephemeral machines: their address changes every run, and a stale
entry for a recycled IP is a standing bypass.

If you do use it, list **both families** — a machine preferring IPv6 needs its
v6 address or `/64`, otherwise an IPv4-only entry silently does nothing. That
trap cost one debugging session already.

## 4. Running a test

One command. `scripts/run.sh` resolves the target, the bypass token and (for the
funnel) a guest token, then runs k6 in Docker.

| Command                                                                                   | What it does                                             |
| ----------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `make loadtest`                                                                           | read path → prod, 12 peak VUs, ~10m30s                   |
| `make loadtest-local`                                                                     | read path → `http://localhost:3000`                      |
| `make loadtest-smoke`                                                                     | read path, 2 VUs for 20 s — plumbing check               |
| `make loadtest-funnel`                                                                    | booking funnel → prod, no payment                        |
| `make loadtest-funnel-pay`                                                                | funnel + Stripe test payment (real confirmation metrics) |
| `make loadtest-remote`                                                                    | read path from an ephemeral Hetzner VM                   |
| `make loadtest-cleanup`                                                                   | delete the rows the runs created (prod)                  |
| `make loadtest-capacity TARGET=local RATE=20 DURATION=10m`                                | one constant-arrival-rate run                            |
| `make loadtest-matrix TARGET=local`                                                       | warm-up + rate sweep + boundary repeats                  |
| `make loadtest-compare RESULTS="a b"`                                                     | compare two or more run directories                      |
| `make loadtest-fixtures ROOMS=5 GUESTS=20`                                                | create a local contention fixture                        |
| `make loadtest-contention TARGET=local FIXTURE=... CASE=last-room`                        | one correctness case                                     |
| `make loadtest-cleanup-fixture FIXTURE=... YES=1`                                         | delete that fixture's rows and users                     |
| `make loadtest-soak TARGET=local RATE=15 DURATION=2h`                                     | sustained browsing load                                  |
| `make loadtest-spike TARGET=local RATE=20`                                                | normal → 120% peak → recovery observation                |
| `make loadtest-recovery TARGET=local RATE=15`                                             | moderate load for a fault action                         |
| `make loadtest-hold-expiry FIXTURE=... COUNT=100`                                         | hold-expiry worker burst/backlog                         |
| `make loadtest-financial-fixtures FIXTURE=... BOOKINGS=20 OUT=...`                        | create paid bookings via the lab provider                |
| `make loadtest-refund FIXTURE=...`                                                        | cancel paid bookings and verify refunds/ledger           |
| `make loadtest-refund-case CASE=duplicate-cancel FIXTURE=...`                             | focused concurrent-cancellation correctness case         |
| `make loadtest-payout-fixtures FINANCIAL_FIXTURE=... OWNER_ID=... ACCOUNT_ID=... OUT=...` | pin payout prerequisites                                 |
| `make loadtest-payout FIXTURE=...`                                                        | generate/process payouts (component benchmark)           |
| `make loadtest-provider`                                                                  | start the lab payment-provider simulator                 |

Knobs go in as **make variables**, not flags — `make` parses `--duration` itself
and fails with "unrecognized option" before the recipe runs:

```bash
make loadtest VUS=25 CITY="Da Nang"
make loadtest-funnel-pay DURATION=10m
make loadtest-local DATASET=diverse
make loadtest ARGS="--no-preflight"   # anything not covered by VUS/CITY/DURATION
```

The same options are flags on `run.sh` directly:

```bash
./loadtest/scripts/run.sh --vus 25
./loadtest/scripts/run.sh --funnel --duration 10m
./loadtest/scripts/run.sh --local --smoke
./loadtest/scripts/run.sh --funnel --pay --no-preflight
./loadtest/scripts/run.sh --target local --profile capacity --rate 20 --duration 10m
./loadtest/scripts/run.sh --target local --profile capacity --rate 20 --dry-run
```

### Configuration precedence

Flags > exported environment > `loadtest/.env.<target>` > `loadtest/.env` >
defaults. A file value never overwrites an exported one. Target URLs in the
shared `.env` are ignored for non-prod targets, so `--local` cannot inherit the
production Keycloak; put local URLs in `.env.local`, staging URLs in
`.env.staging`.

`--dry-run` resolves everything, prints the target, profile, load shape, dataset,
planned steps and impact, and exits without HTTP, token minting, Docker or a VM.

Experiments (`--profile capacity` and friends) require an explicit target. An
implicit prod run is refused.

### Observed environment and experiment semantics

Capacity comparisons are only valid against the environment that actually ran.
Opt in to the capture before starting a run:

```bash
LOADTEST_CAPTURE_ENV=1 \
LOADTEST_GENERATOR_JSON='{"name":"host-k6","cpuset":"12-19"}' \
LOADTEST_TELEMETRY_JSON='{"api":"observed","mysql":"unavailable"}' \
./loadtest/scripts/run.sh --target local --profile capacity --rate 20 --duration 10m
```

It writes `environment.json` next to the run: API/worker/MySQL/Redis replicas,
limits, probes, numeric connection budgets, node shape, declared-vs-observed
differences, and an explicit status per source. `LOADTEST_NAMESPACE` (default
`travelnest`) and `LOADTEST_KUBECTL` select the cluster. A missing cluster is
recorded as `unavailable` with a reason and does not fail the run; `unknown`
telemetry is never reported as zero. The manifest links it as
`artifacts.environment`.

After k6 finishes, `run.sh` also writes `verdict.json` with four separate
verdicts - performance (from `summary.json`), correctness (`verification.json`),
environment (declared vs observed) and evidence (telemetry coverage) - plus an
overall status and caveats. Missing telemetry cannot fail a fast run, but it is
recorded as "bottleneck explanation unverified"; a write suite without
verification is inconclusive, never a pass. This file does not change k6's exit
status.

### Telemetry collectors

| Layer                            | How                                                                       |
| -------------------------------- | ------------------------------------------------------------------------- |
| API pods                         | `scripts/telemetry/vm-metrics-scraper.sh` inside the VM (`/metrics` per pod)        |
| Worker, MySQL, Redis, containers | `scripts/telemetry/vm-telemetry-collector.sh` inside the VM                         |
| Local API/worker/MySQL/Redis     | `scripts/telemetry/local-telemetry-collector.sh` for a lab process on this machine   |
| Generator                        | `LOADTEST_GENERATOR_SAMPLE=1`, sampled by `run.sh` into `generator.jsonl` |

### VM capacity runs with worker telemetry

`lab/run-soak.sh` runs on the KVM host, starts **both** in-guest collectors
(API pods and worker/MySQL/Redis/node), runs one soak, copies the files into the
run directory, and re-runs `attach-telemetry` and `run-verdict` over the run
window:

```bash
TN_VM_SSH="ssh -n -p 2222 ubuntu@127.0.0.1" TN_REPO="$HOME/travelnest-loadtest" \
  ./loadtest/lab/run-soak.sh 120 10m p1-vm-telemetry 4 1
```

It refuses to start when the API shape (replicas/CPU) does not match or the
worker is not ready. It also checks observed deployment generations, updated
replicas and running pod image identities for API and worker before starting.
The harness checkout commit is separate from the application image revision;
unknown application revisions remain null. See
[`experiments/analytics-contention.md`](experiments/analytics-contention.md) for
the analytics controls, bounded-retention settings and diagnostic rerun protocol.
A source that the collector could not reach appears as
`unavailable` with a reason in `telemetry/summary.json`, never as zero.

For a local fault/recovery experiment, sample the local processes every 2 s:

```bash
./loadtest/scripts/telemetry/local-telemetry-collector.sh --out /tmp/p7.jsonl \
  --api-url http://localhost:9470 --worker-url http://localhost:4001
# ... run the load/fault ...
touch /tmp/tn-local-telemetry.stop
node loadtest/scripts/telemetry/attach-telemetry.mjs --run-dir loadtest/results/<run> /tmp/p7.jsonl
node loadtest/scripts/analysis/analyze-run.mjs --run-dir loadtest/results/<run>
```

The API URL is the dedicated metrics port (`METRICS_PORT`), not the public API
port. Worker metrics may be absent on a read-only run; the analyzer marks that
source unavailable rather than zero.

Collector files written **inside the VM** must be copied to the host first:
`LOADTEST_TELEMETRY_JSONL` only accepts host paths. Attach them after the run:

```bash
scp ...:/home/ubuntu/tn-telemetry/*.jsonl /tmp/
./loadtest/scripts/telemetry/attach-telemetry.mjs --run-dir loadtest/results/<run> /tmp/*.jsonl
./loadtest/scripts/analysis/run-verdict.mjs --run-dir loadtest/results/<run>
```

`attach-telemetry.mjs` copies the files into `telemetry/`, summarizes them over
the run's manifest window, and links `artifacts.telemetry`. It recognizes both
`{source,body}` collector lines and per-pod `{pod,metrics}` API lines; the latter
becomes the `api` source. Running it again merges every JSONL already in the
directory, so inline and later attachments can happen in any order. Missing
sources stay `unavailable` with a reason; the verdict's evidence dimension then
reports "bottleneck explanation unverified" rather than treating absence as
zero.

Experiment matrices:

- `candidateRepeats` is the **total** number of measured executions at each
  confirmed rate (3 = the sweep run plus two confirmation runs), not additional
  repeats.
- Schema v2 `confirmation.confirmFailing` re-runs the first non-passing rate;
  `interleave` alternates passing/failing confirmations. `matrix.json` records
  confirmation counts and `mixedRates`; `analysis.json` reports median/range.
- The matrix runner itself stays on one overlay. For a fresh-state confirmation,
  boot the sealed base first, then start the matrix from that host script:

  ```bash
  # on the KVM host
  ~/travelnest-vm/boot-variant.sh A 1 1          # fresh overlay + Argo variant
  ~/travelnest-vm/wait-for-search.sh             # pod Ready is not enough after boot
  run-variant.sh A 1 1 loadtest/experiments/p2-confirm-A.json
  ```

  Boot the same way before each variant block so MySQL data and page cache start
  at the sealed point. One block still runs all six/seven executions, so this is
  *fresh per block*, not per run; rotated order across variant blocks is manual.
  State both limitations in any report that quotes a boundary.
- Shared-ladder matrix: `--experiment loadtest/experiments/vm-scaling-shared.json`
  (20/30/40/60/90/120/160/180/200 rps, 10 minutes per rate, 5/s warm-up).
- Freeze thresholds before a measured run (`lib/thresholds.mjs`,
  `ACCEPTANCE_POLICY_VERSION`). `summary.json` embeds the values in force; do not
  relax a limit retrospectively to obtain a pass.

### IP-based targets (k3s VM, port-forward, remote host)

When the ingress host name is not in the generator's `/etc/hosts` (for example a
KVM VM reached through a loopback port-forward), keep the host name in
`BASE_URL` and override DNS only:

```bash
BASE_URL=http://api.travelnest.local:8080 \
HOST_ALIAS_IP=127.0.0.1 \
DOCKER_CPUSET=12-19 \
make loadtest-capacity TARGET=local RATE=20 DURATION=10m
```

- `HOST_ALIAS_IP` makes k6 resolve the URL host to that IP (`options.hosts`) while
  still sending the ingress `Host` header; the shell preflight uses
  `curl --resolve`. It must be a literal IP.
- `DOCKER_CPUSET` pins the k6 container to a CPU set (the VM experiment reserves
  the P-cores for the cluster and gives the generator the E-cores).
- `DEPLOYMENT_JSON` records the verified deployment in `manifest.json` for scaling
  comparisons, e.g.
  `DEPLOYMENT_JSON='{"verified":true,"replicas":2,"resources":{"cpu":"1"},"image":"sha256:…","revision":"<git sha>"}'`.
  It is validated as JSON before the run starts.

For the KVM/k3s experiment the API app uses
`deploy/k8s/apps/api/overlays/vm-experiment` (digest-pinned image, explicit
replica/CPU patch) and per-pod metrics are collected inside the VM with
`loadtest/scripts/telemetry/vm-metrics-scraper.sh`. The scraper also samples
`SHOW GLOBAL STATUS` from `mysql-0` every interval, so a run reports threads,
qps, row-lock waits, buffer-pool hit ratio, max connections and restarts next to
API pool waiting.

MySQL tuning uses a second lab-only overlay,
`deploy/k8s/infra/mysql/overlays/vm-experiment`, reached by pointing the
`travelnest-mysql` Argo application at it once. Each step is a committed patch
to that file (probe timeout, then buffer pool, then CPU), applied by Argo and
reverted after the experiment. Do not patch the StatefulSet by hand: Argo
self-heal reverts it mid-run.

### Scaling on prod (GitOps only, no staging)

Prod is the only environment. The four shapes are the same A/B/C/D as the VM
experiment, applied by a committed patch to
`deploy/k8s/apps/api/overlays/prod/kustomization.yaml` (never `kubectl scale`).
**This mutates production; it needs explicit approval and a stated impact.**

| Variant | replicas | cpu limit | memory | impact                                                  |
| ------- | -------- | --------- | ------ | ------------------------------------------------------- |
| A       | 1        | `1`       | 1Gi    | current baseline                                        |
| B       | 1        | `2`       | 1Gi    | one pod restart; no DB/Socket.IO change                 |
| C       | 2        | `1`       | 1Gi    | 20 DB connections; Socket.IO split                      |
| D       | 4        | `1`       | 1Gi    | 40 DB connections; Socket.IO split; all 4 cores claimed |

Preconditions:

- Freeze the API image tag for the whole experiment (`sha-<commit>`); merging an
  unrelated change between variants invalidates the comparison.
- Generate from Helsinki, not the laptop: `ARGS="--remote"`. The laptop link
  caps throughput at ~8–12 rps.
- Confirm the bypass token still exempts the generator (the preflight does this).
- Accept the two known limits: Socket.IO has **no Redis adapter**, so realtime
  events do not fan out across replicas; and MySQL shares the same 4-core host
  with a **128 MiB** InnoDB buffer pool, so the database is the expected ceiling.

Procedure per variant:

```bash
# 1. Apply the variant patch on a branch, commit, merge to master; Argo syncs.
#    (patch is the same JSON patch shape as overlays/vm-experiment)
ssh hetzner 'sudo kubectl -n travelnest rollout status deploy/api --timeout=5m'
ssh hetzner 'sudo kubectl -n argocd get application travelnest-api'

# 2. Record the OBSERVED deployment; every run in the matrix gets it.
export DEPLOYMENT_JSON="$(./loadtest/scripts/telemetry/observe-deployment.mjs --target prod --json)"

# 3. Measure the shared ladder (stops at the first failing rate).
make loadtest-matrix TARGET=prod VARIANT=A \
  EXPERIMENT=loadtest/experiments/prod-scaling-shared.json \
  ARGS="--remote"

# 4. Confirm traffic reached every replica in each run window.
node loadtest/scripts/telemetry/check-traffic-spread.mjs --run-dir loadtest/results/<run-id>

# 5. Revert the patch before starting the next variant.
```

`check-traffic-spread.mjs` queries Grafana for `increase(http_requests_total[window])`
per pod (requires `gcx`) and writes `traffic-spread.json`; a replica with no
traffic, or fewer reporting pods than observed replicas, fails the check.

Report the result as **same-host replication**, not cluster scalability: adding
pods competes for the same four cores and the same database. Capacity gain is
candidate / baseline at the highest rate that passed for the whole interval;
if a variant never fails, report a lower bound.

### One-time setup

```bash
cp loadtest/.env.example loadtest/.env     # gitignored
$EDITOR loadtest/.env                      # LOADTEST_PASSWORD is the only value you must fill
```

`BYPASS_TOKEN` and `STRIPE_SECRET_KEY` are read from `deploy/k8s/.env.prod`
automatically. `loadtest/.env` only needs to override them if you are on a
machine without that file.

The preflight runs before every prod test and refuses to start if the target is
still throttling you — better than discovering it 300 requests in.

The script mints a fresh guest token for funnel runs (30-minute lifespan), so
there is nothing to copy around.

### Choosing a target

| Target             | Measures                      | Watch out for                                                    |
| ------------------ | ----------------------------- | ---------------------------------------------------------------- |
| `--local`          | your machine                  | never reaches Grafana; server-side numbers still land on `:9464` |
| `--prod` (default) | the deployment                | your link caps throughput (~8–12 rps) and inflates the k6 p95    |
| `--remote`         | the deployment, from Helsinki | ~€0.01 per run, ~2 min setup, deleted on exit                    |

Use the laptop for iterating and checking panels; `--remote` for numbers you
intend to quote.

### What `--remote` does

Create `cx23` in `hel1` from [`cloud-init.yaml`](./cloud-init.yaml) → wait for SSH
and `cloud-init status --wait` → rsync the suite → mint a token if `--funnel` →
preflight → run k6 → rsync the JSON summary into `loadtest/results/<run-id>/` →
delete the server from an `EXIT` trap, including on Ctrl-C.

`--pay` is refused with `--remote`: the Stripe key must stay on your machine.

## 5. The suites

### Read path (`k6/read-path.js`)

Anonymous, read-only, no auth.

| Endpoint                                          | Share | Why it is in the mix          |
| ------------------------------------------------- | ----- | ----------------------------- |
| `GET /api/v1/search/hotels`                       | 30%   | heaviest query; owns the tail |
| `GET /api/v1/hotels/:hotelId`                     | 25%   | detail page, media joins      |
| `GET /api/v1/hotels/:hotelId/rooms`               | 20%   | availability + pricing        |
| `GET /api/v1/search/hotels/:hotelId/availability` | 20%   | per-hotel availability        |
| `GET /api/v1/search/destinations/trending`        | 5%    | cheap, cacheable sanity check |

Shape: 1 min ramp to 4 VUs → 1 min to `PEAK_VUS` → 8 min at peak → 30 s down.
Total ~10m30s. The mix rotates on a 20-step cycle, so even a 20-second smoke run
touches every endpoint.

```bash
make loadtest                                  # prod, 12 peak VUs, ~10m30s
make loadtest-smoke                            # 2 VUs, 20 s, script check only
./loadtest/scripts/run.sh --vus 25 --city "Da Nang"
./loadtest/scripts/run.sh --local --dataset diverse   # several cities/windows
```

`--dataset fixed` (default) pins one city and one stay window so runs are
comparable. `--dataset diverse` spreads the same mix over `DIVERSE_CITIES` and a
bounded set of stay windows, which exposes dependence on one hot cache entry.
The dataset choice and a hash of the windows are recorded in `manifest.json`.

### Capacity profile (`k6/profiles/capacity.js`)

`--profile capacity` uses k6's `constant-arrival-rate` executor: it starts `RATE`
iterations per `TIME_UNIT`, independent of how long responses take. One iteration
is one request and there is no think time, so the offered rate is the API's load.
If k6 cannot keep up it reports **dropped iterations**, and the verdict is
`inconclusive` — a dropped-iteration run is not a capacity result.

```bash
make loadtest-capacity TARGET=local RATE=20 DURATION=10m
./loadtest/scripts/run.sh --target local --profile capacity --rate 20 --duration 10m
make loadtest-matrix TARGET=local            # sweep + warm-up + boundary repeats
```

Capacity means the highest tested rate that passed for the whole measurement
interval, repeated. A sweep that never fails reports a **lower bound**. See
[`experiments/README.md`](./experiments/README.md) for the matrix definition and
[`README.md`](./README.md#artifacts-and-verdicts) for the artifact contract.

### Soak, spike and recovery (`k6/profiles/`)

```bash
make loadtest-soak TARGET=local RATE=15 DURATION=2h
make loadtest-spike TARGET=local RATE=20            # peak = 120% of the rate
make loadtest-recovery TARGET=local RATE=15 DURATION=10m
```

- **Soak** holds a constant arrival rate at 60–70% of a measured capacity. Watch
  RSS/heap after GC, pool waiting, event loop lag, queue backlog, restarts, and
  whether the fixture/dataset is depleted.
- **Spike** ramps to a bounded peak (120% of the rate by default), holds it for
  120 s, returns to normal, then observes recovery for 300 s. Override the shape
  with `SPIKE_RAMP_SECONDS`, `SPIKE_PEAK_SECONDS`, `SPIKE_RECOVERY_SECONDS`.
- **Recovery** keeps moderate load while an operator performs one documented
  action (a normal rolling restart of one replica). Fault injection is a separate,
  timestamped step — never a side effect of the profile.

Each run writes `phases.json` with the wall-clock start of every phase, parsed
from k6 markers:

```json
{
  "count": 5,
  "windowMs": 60000,
  "phases": [
    { "name": "baseline", "at": "..." },
    { "name": "peak", "at": "..." }
  ]
}
```

Use those timestamps for the Grafana queries. Scrape intervals (60 s) bound how
precisely a recovery can be timed; say so in the report. Dropped iterations make
the run `inconclusive` here too.

### Concurrent booking correctness (`--contention`)

Writes fixture rows and verifies them afterwards; see
[`fixtures/README.md`](./fixtures/README.md) and
[`README.md`](./README.md#concurrent-booking-correctness).

```bash
make loadtest-fixtures ROOMS=5 GUESTS=20
make loadtest-contention TARGET=local FIXTURE=loadtest/fixtures/generated/<id>.json CASE=last-room
make loadtest-contention TARGET=local FIXTURE=... CASE=all
```

Cases: `last-room` (1 room, 10 guests), `limited-stock` (5 rooms, 20 guests),
`hold-expiry` (forced expiry, then 10 guests race for the restored room),
`duplicate-booking` (one key, five identical requests), `cancellation-retry`
(one quote, five cancels), `duplicate-payment-event` (one signed Stripe event
delivered three times). Every run produces `verification.json`; its checks are
the result, and they run even when k6 fails.

Prerequisites the runner enforces:

- `hold-expiry` needs the BullMQ worker: `yarn dev:bullmq-worker`. The runner
  moves the hold's `expires_at` into the past and waits up to
  `HOLD_EXPIRY_WAIT_SECONDS` (90) for the worker to release it; otherwise the run
  aborts.
- `duplicate-payment-event` needs `STRIPE_SECRET_KEY` (`sk_test_...`) and
  `STRIPE_WEBHOOK_SECRET` (`whsec_...`) in `server/.env.development` or the
  environment. It confirms a real test PaymentIntent and signs the webhook; no
  unsigned bypass exists.

Expected outcomes are explicit: `409 ROOMS_NOT_AVAILABLE` is sold out,
`409 REQUEST_IN_PROGRESS` is an in-flight idempotent request, `200` with
`idempotentReplay` is a replay, `503` from the webhook is a retryable in-flight
delivery, and `200 { duplicate: true }` is a processed event. Anything else fails
the run.

### Hold-expiry backlog (`run-hold-expiry.mjs`)

```bash
make loadtest-fixtures ROOMS=200 GUESTS=2
make loadtest-hold-expiry FIXTURE=loadtest/fixtures/generated/<id>.json COUNT=100
make loadtest-hold-expiry FIXTURE=... RATE=5 DURATION=60s
```

The driver creates holds through the real API, forces `expires_at` into the past
(lab acceleration), and polls MySQL for `released_at` until a deadline. It does
not release holds itself. `analysis.json` reports release p50/p95/p99, backlog,
drain time and unresolved hold IDs; `verification.json` fails on any unresolved
hold or leftover `held_rooms`. Start `yarn dev:bullmq-worker` first. The worker's
scan limit (`HOLD_EXPIRY_SCAN_LIMIT`, default 100) and interval
(`HOLD_EXPIRY_SCAN_INTERVAL_MS`, default 30 s) bound the drain rate.

A worker restart is an explicit lab fault. It starts after the due cohort
exists, and the run fails if the command itself fails (an unexercised restart is
not a pass):

```bash
LOADTEST_ALLOW_FAULTS=1 make loadtest-hold-expiry FIXTURE=... COUNT=500 \
  ARGS="--fault-command '/path/restart-worker.sh' \
        --fault-action 'restart the only worker during drain' \
        --fault-target deployment/worker"
```

Competing scans use the real queue job, not a direct handler call:

```bash
make loadtest-hold-scan COUNT=3 ENV_FILE=/tmp/isolated.env
```

`run-mixed.mjs` can pass the hold fixture, MySQL env file, deadline and fault
flags through to the child. For a mixed browsing + hold run:

```bash
BASE_URL=http://localhost:3200 node loadtest/scripts/run/run-mixed.mjs \
  --target local --browsing-rate 40 --browsing-duration 3m \
  --hold-expiry-fixture ... --count 500 --base-url http://localhost:3200 \
  --mysql-env-file /tmp/isolated.env --parent-id p4-mixed-500
```

At 1,000 holds the scan batch size dominates: limit 100 drained in 272 s, limit
250 in 97 s on the same worker (2026-12-11 P4 report).

### Paid cancellation/refund (`run-refund.sh`)

```bash
make loadtest-provider PROVIDER_SCENARIO=loadtest/provider-sim/scenarios/webhook.json
# API/worker: STRIPE_API_BASE=http://127.0.0.1:4242 STRIPE_SIMULATOR_ALLOW=1
make loadtest-financial-fixtures FIXTURE=... BOOKINGS=20 OUT=loadtest/fixtures/generated/financial-<id>.json
make loadtest-refund FIXTURE=loadtest/fixtures/generated/financial-<id>.json
```

Preparation pays each booking through the normal API + simulator webhook. The
suite performs one cancellation per booking and polls refund settlement. The
independent verifier checks the cancellation decision, refund row, provider
journal, ledger balance/cash and inventory. `processing` obligations remain
unresolved. The suite is local-only and refuses non-simulator provider modes.

A focused duplicate-cancellation case runs five concurrent `DELETE`s with one
quote:

```bash
AUTH_TOKEN=... make loadtest-refund-case CASE=duplicate-cancel \
  FIXTURE=loadtest/fixtures/generated/financial-<id>.json \
  BASE_URL=http://localhost:3200 MYSQL_ENV_FILE=/tmp/isolated.env
```

It requires one non-replay success, accepted replays/conflicts, one refund and
one provider effect, then runs the same independent verifier. `CASE=lost-response`
needs a simulator started with `refunds.sequence: ["accept-lost-response"]`; the
provider accepts and drops the response, and the worker must reconcile one
effect. The other cases are `duplicate-refund`, `provider-decline`,
`duplicate-webhook`, `worker-interruption`, `partial-refund` and `non-refundable`.
Use an isolated worker/database; a shared worker that scans all due refunds can
claim the test obligation with the wrong provider configuration.

The simulator exposes lab-only `POST /__scenario` and `POST /__webhook` controls
so a case can set the next fault sequence or replay a webhook without restarting
the API/worker. They only exist on the simulator process.

### Faults and mixed workloads

```bash
node loadtest/scripts/telemetry/record-fault.mjs --run-dir results/<id> \
  --action "restart one api replica" --target deployment/api \
  --expected-impact "one replica unavailable for <60s"
node loadtest/scripts/run/run-mixed.mjs --target local --browsing-rate 20 \
  --browsing-duration 10m --hold-expiry-fixture ... --count 100
```

A fault is an explicit, timestamped action; it is never a side effect of a
profile. `faults.json` records start, end, target, expected impact and outcome,
and `analysis.json` times recovery against a predeclared envelope. `run-mixed`
starts browsing plus declared background workloads under one parent ID, keeps one
manifest per child and writes `mixed.json`; child failures stay visible.

### Payout generation/processing (`run-payout.mjs`)

```bash
make loadtest-payout-fixtures FINANCIAL_FIXTURE=... OWNER_ID=... ACCOUNT_ID=... \
  OUT=loadtest/fixtures/generated/payout-<id>.json
make loadtest-payout FIXTURE=loadtest/fixtures/generated/payout-<id>.json MODE=both
```

This is a **component benchmark**: it calls the payout service directly (the
same code the admin API and BullMQ worker call) to isolate allocation, transfer
and ledger behaviour. It is not an admin HTTP latency claim. The preparation
step verifies a primary owner, a payout-ready connected account and bookings
whose checkout is before the cutoff; it does not forge them. `verification.json`
checks one item per booking, payout/item arithmetic, transfer effects and
`payout_paid` ledger groups.

Re-verify an already paid payout without generating or transferring again:

```bash
make loadtest-payout FIXTURE=... ARGS="--mode verify --payout-id <payout-id>"
```

### Payout concurrency/reconciliation cases (P6)

Prepare several hotels and connected accounts in the lab simulator, then run the
cases against an isolated schema:

```bash
make loadtest-payout-batch-fixtures RUN_ID=p6-cases OUT_DIR=loadtest/fixtures/generated/p6-cases \
  PROVIDER_URL=http://127.0.0.1:4250 PROVIDER_JOURNAL=/tmp/tn-p6-provider/journal.jsonl \
  HOTELS=9 BOOKINGS_PER_HOTEL=4 MYSQL_ENV_FILE=/tmp/isolated.env

NODE_ENV=development DB_NAME=travelnest_p6 REDIS_DATABASE=5 \
STRIPE_API_BASE=http://127.0.0.1:4250 STRIPE_SIMULATOR_ALLOW=1 \
STRIPE_SECRET_KEY=sk_test_simulator \
make loadtest-payout-cases FIXTURES="$(ls loadtest/fixtures/generated/p6-cases/payout-*.json | sort -V | paste -sd,)" \
  CASE=all PROVIDER_URL=http://127.0.0.1:4250 \
  OUT_DIR=loadtest/results/p6-cases MYSQL_ENV_FILE=/tmp/isolated.env
```

Cases: `batch`, `overlap-generation`, `same-payout-race`, `lost-response`,
`restart-after-claim` (spawns a fresh process for the resume phase),
`duplicate-event`, `contention`, `refund-race`. The suite is a component
benchmark: it calls the payout services directly, not the admin HTTP API or the
BullMQ scheduler. `verification.json` is the result; a pending payout is
unresolved unless the case declares it as an expected reserve.

### Real Stripe test-mode check (P3)

```bash
LOADTEST_STRIPE_TEST_MODE=1 make loadtest-stripe-check \
  ARGS="--out-dir loadtest/results/stripe-test-mode"
```

This creates one $1.00 test PaymentIntent, replays it with the same idempotency
key, refunds it, replays the refund, retrieves both and checks the webhook
signature/tamper contract. It refuses a non-`sk_test_` key, `STRIPE_API_BASE`
(the simulator) and `NODE_ENV=production`.

### Booking funnel (`k6/booking-funnel.js`)

Writes real rows, so it is gated: it refuses to start without `AUTH_TOKEN` **and**
`ALLOW_WRITES=true`.

```bash
make loadtest-funnel                           # 10m, no payment
./loadtest/scripts/run.sh --funnel --duration 5m
```

- One booking per 15 s, to stay under the write limiter and keep cleanup small.
- The bookable window is **discovered**, not assumed: `setup()` probes the next
  four weeks and only books dates that return hotels. Inventory is ~30 days deep
  locally and has nothing at 60 days in prod, so a fixed offset breaks.
- Each iteration mirrors a guest: search → hotel → rooms → hold → book.
- `POST /api/bookings` requires an `Idempotency-Key`; the hold id is used, which
  is unique per iteration and keeps retries idempotent.

Token for the funnel:

```bash
export KEYCLOAK_URL=https://keycloak.trestay.com
export LOADTEST_USERNAME=loadtest@trestay.com
export LOADTEST_PASSWORD=…                       # or prompt: read -rs LOADTEST_PASSWORD

./loadtest/scripts/infra/get-token.sh --verify         # prints the claims the API checks
```

Needs `{"email_verified": true, "aud": "travelnest-web", "azp": "travelnest-loadtest"}`.
The client is `travelnest-loadtest` (public, direct access grants, 30-minute
tokens); the user has no pending required actions. See
[`README.md`](./README.md) for how the client is declared.

### Paying bookings (realistic confirmation values)

By default the funnel stops at `pending_payment`, so
`booking_confirmation_*` never records. `--pay` makes each iteration pay the
booking immediately, which is what puts realistic numbers on the confirmation
panels:

```bash
make loadtest-funnel-pay
./loadtest/scripts/run.sh --funnel --pay --duration 3m
```

`run.sh` refuses to pay with a non-test key, and `STRIPE_SECRET_KEY` is read
from `deploy/k8s/.env.prod` (or `loadtest/.env`) — it never reaches the
ephemeral runner.

Per iteration, after the booking is created:

1. `POST /api/v1/bookings/:id/payment-intent` → `paymentIntentId`
2. `POST https://api.stripe.com/v1/payment_intents/:id/confirm` with `pm_card_visa`
3. poll `GET /api/v1/bookings/:id` until the webhook flips it to `confirmed`

Prod is in **Stripe test mode** (`sk_test_…`), so no money moves. The key stays
on the machine running k6 — never pass it to the ephemeral runner. Refuse to run
with a `sk_live_` key.

Measured, 17 bookings in ~4 minutes:

| Signal                                                          | Value                  |
| --------------------------------------------------------------- | ---------------------- |
| `booking_confirmation_duration_seconds` p50 / p95 / p99         | 5.1 s / 9.7 s / 21.9 s |
| `booking_confirmation_processing_seconds` p95 (webhook handler) | 49 ms                  |
| Payment conversion                                              | 100%                   |

The spread is Stripe's webhook delivery plus the guest's confirmation step, which
is exactly what the business SLA is supposed to include. The webhook handler
itself — the number worth alerting on — is tens of milliseconds.

Two notes:

- Paying waits for the webhook, so an iteration takes ~10 s instead of ~1 s. A
  3-minute run yields ~16 confirmations; a 10-minute run ~60. Percentiles want
  the latter.
- The funnel's client-side thresholds (`create-hold`, `funnel-rooms`) assume a
  generator near the cluster. Over a home link they can cross on network jitter
  alone — the server saw 135 ms p95 for `POST /hold` while the client saw 10 s.
  Use the ephemeral runner if the threshold result matters.

## 6. Reading the k6 summary

```
TravelNest read test — baseline
─────────────────────────────────────────────
run id       read-baseline-20261201T101726Z
target       prod
requests     4404 (7.0/s)          ← volume. Under a few hundred, p95 is a guess
failed       0.00%                 ← non-2xx. 429s appear here too

endpoint                    share      p50      p95      p99      max
search-hotels              30%     449ms    828ms    997ms   1412ms
hotel-detail               25%     129ms    435ms    577ms    801ms
hotel-rooms                20%     114ms    191ms    282ms    498ms
room-availability          20%      94ms    116ms    146ms    606ms
trending-destinations       5%     102ms    127ms    191ms    203ms

thresholds
  PASS  http_req_failed rate<0.01
  PASS  rate_limited count<1
  ...

verdict      PASS
```

How to read it:

1. **Verdict first.** `PASS` / `FAIL` / `INCONCLUSIVE` is computed from the
   thresholds plus sample counts and dropped iterations. `INCONCLUSIVE` means the
   run cannot support a claim — usually dropped iterations or too few samples.
2. **`rate_limited` must be 0.** Anything else means the run measured the
   limiter, not the API. Fix the token, do not interpret the numbers.
3. **Sample count first.** `summary.json` carries per-endpoint sample counts.
   A 20-second smoke run is a plumbing check, never a baseline.
4. **Offered vs achieved.** For capacity runs, compare `offered.ratePerSecond`
   with `achieved.requestsPerSecond` and `achieved.droppedIterations`.
5. **Compare like with like.** Search carries 30% of the traffic and is the
   slowest route by design; its p95 sits ~4× the next route. Judge each endpoint
   against its own history, not against the others.
6. **p99 vs p95.** p99 is where waterfalls and cold caches live. A p95 that is
   fine with a p99 that is 5× larger means a minority of requests hit something
   slow — usually a cold read or a missing index.
7. **These are client-side numbers.** Subtract ~300–450 ms of Cloudflare/tunnel
   from a Helsinki run, and much more from a laptop, before comparing with the
   dashboard.

## 7. Reading the dashboards

Grafana Cloud → **Dashboards → folder `TravelNest`**. Three dashboards, all
filtered by two variables:

- `cluster` — fixed at `travelnest-test`.
- `route` — multi-value, defaults to **All** (`.*`). Pick a route to drill in;
  the alert emails deep-link straight into a specific route.

Set the time range to cover the run. The ramps are historical; "Last 6 hours"
will often be empty even though everything works.

### API performance (`travelnest-api-performance`)

| #   | Panel                            | Read it as                                                         |
| --- | -------------------------------- | ------------------------------------------------------------------ |
| 1   | Requests / s                     | traffic level. Confirm the ramp registered at all                  |
| 2   | p95 latency                      | headline SLO. Threshold 1 s; over the dashboard range              |
| 3   | p99 latency                      | tail; watch for p99 ≫ p95                                          |
| 4   | 5xx ratio                        | server errors only; 4xx is client behaviour                        |
| 5   | Latency percentiles — all routes | p50/p95/p99 over time; the shape of the curve                      |
| 6   | Requests by route                | which route dominates the mix                                      |
| 7   | Slowest routes by p95            | ranked tail; search should be on top                               |
| 8   | Where is the time going? (p95)   | HTTP vs MySQL vs Redis — the first panel to open when p95 rises    |
| 9   | SLO — share under 500 ms         | % served fast; normal is ≳90%                                      |
| 10  | Event loop lag p99               | Node saturation; sustained >150 ms means the process is struggling |

**Triage order when latency looks bad:** panel 8 (which layer) → panel 7 (which
route) → panel 10 (is Node the bottleneck) → MySQL. If panel 8 shows MySQL flat
while HTTP rises, the time is in application code; if MySQL rises with it, look
at the query plan or the buffer pool.

### Booking funnel (`travelnest-booking-funnel`)

| #   | Panel                                 | Read it as                                                    |
| --- | ------------------------------------- | ------------------------------------------------------------- |
| 11  | Confirmations / min                   | business throughput; 0 without real payments                  |
| 12  | Payment conversion                    | confirmations ÷ checkout starts                               |
| 13  | p95 hold → confirmed                  | end-to-end SLA, includes the guest's time on the payment page |
| 14  | p95 webhook → committed               | server-side webhook cost — **alert on this one**              |
| 15  | Booking stages — p95                  | all three stages on one axis                                  |
| 16  | Confirmation latency percentiles      | p50/p95/p99 of the confirmation stage                         |
| 17  | Payment conversion over time          | conversion trend; dips = failures/abandonment                 |
| 18  | Checkouts vs confirmations per minute | the funnel shape over time                                    |

Panels 11–18 need a **confirmed** booking. The synthetic run stops at
`pending_payment`, so only the checkout stage (`booking_checkout_duration_seconds`)
fills unless a real Stripe test payment is processed (`--pay`).

Two conventions keep these panels honest:

- **The stat boxes (2, 3, 13, 14) summarize the dashboard time range**, not the
  last five minutes — a run that finished an hour ago still shows its numbers.
  A blank box means the run is outside the range; widen it (e.g. `Last 6 hours`)
  or pick the window that covers the run.
- **Counting panels end in `or vector(0)`** so a zero reads **0**, not
  `No data`. A real `No data` (13/14 on a `--funnel` run without `--pay`) means
  no confirmed booking in the range at all.

### Capacity (`travelnest-capacity`)

| #     | Panel                                           | Read it as                                        |
| ----- | ----------------------------------------------- | ------------------------------------------------- |
| 19–24 | Event loop, heap, memory, pool (stats + series) | Node process health                               |
| 25    | DB pool connections                             | `used` approaching `max` = queueing               |
| 26    | Redis p95 by command                            | cache latency; small and flat normally            |
| 27    | Queue depth by queue                            | BullMQ backlog (bookingExpiry, etc.)              |
| 28    | Worker job p95 by queue                         | background job latency                            |
| 29    | Worker job failures                             | non-zero demands a look; flat 0 is healthy        |
| 30    | Pod restarts (15m)                              | anything above 0 means something is crash-looping |

## 8. The four signals

Every latency question reduces to these:

1. **Latency** — p50/p95/p99 per route. p95 is the SLO; p99 is the risk.
2. **Traffic** — requests/s per route. High latency at 0.02 req/s is meaningless;
   the same latency at 8 req/s is a capacity fact.
3. **Errors** — `http_requests_total{status_class}` and `http_req_failed`. 5xx is
   the server's fault, 4xx is the client's, 429 is the limiter.
4. **Saturation** — the resources that cause queueing: event loop lag, DB pool
   (`used / max`), MySQL query time, Redis latency, queue depth.

A healthy response to doubling traffic: traffic up, latency flat or slightly up,
saturation flat. A saturated one: traffic flat, latency up, one saturation signal
pinned.

## 9. PromQL cookbook

Run any of these with `gcx metrics query '<expr>'` (add `--time <RFC3339>` to look
at a past moment). Ratios and percentiles always come from histograms — never
average per-pod numbers.

```promql
# request rate
sum(rate(http_requests_total{job="travelnest-api"}[5m]))

# p95 per route (ignore routes under ~0.2 req/s when interpreting)
topk(10, histogram_quantile(0.95,
  sum by (le, route) (rate(http_request_duration_seconds_bucket{job="travelnest-api"}[5m]))))

# p50 / p95 / p99 for one route
histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket{
  job="travelnest-api", route="/api/v1/search/hotels"}[5m])))

# share served under 500 ms (0.1, 0.2, 0.3, 0.5 are existing buckets — 0.4 is not)
sum(rate(http_request_duration_seconds_bucket{job="travelnest-api", le="0.5"}[5m]))
  / clamp_min(sum(rate(http_request_duration_seconds_count{job="travelnest-api"}[5m])), 1e-9)

# 5xx ratio
sum(rate(http_requests_total{job="travelnest-api", status_class="5xx"}[5m]))
  / clamp_min(sum(rate(http_requests_total{job="travelnest-api"}[5m])), 1e-9)

# which layer: MySQL vs Redis vs HTTP
histogram_quantile(0.95, sum by (le) (rate(db_query_duration_seconds_bucket{job="travelnest-api"}[5m])))
histogram_quantile(0.95, sum by (le) (rate(redis_command_duration_seconds_bucket{job="travelnest-api"}[5m])))

# saturation
nodejs_eventloop_lag_p99_seconds{job="travelnest-api"}
sum(db_pool_connections{job="travelnest-api", state="used"})
  / clamp_min(sum(db_pool_connections_max{job="travelnest-api"}), 1)
sum(bullmq_queue_jobs{job="travelnest-worker", state="waiting"})

# booking stages
histogram_quantile(0.95, sum by (le) (rate(booking_checkout_duration_seconds_bucket{flow="prepay"}[15m])))
histogram_quantile(0.95, sum by (le) (rate(booking_confirmation_duration_seconds_bucket{flow="prepay"}[30m])))
histogram_quantile(0.95, sum by (le) (rate(booking_confirmation_processing_seconds_bucket{flow="prepay"}[15m])))
```

Histogram buckets, so you know what is representable:

| Metric                                                                                         | Buckets (seconds) |
| ---------------------------------------------------------------------------------------------- | ----------------- |
| `http_request_duration_seconds`, `db_query_duration_seconds`, `redis_command_duration_seconds` | 0.005 … 10        |
| `job_duration_seconds`                                                                         | 0.01 … 300        |
| `booking_checkout_duration_seconds`                                                            | 1 … 600           |
| `booking_confirmation_duration_seconds`                                                        | 10 … 3600         |
| `booking_confirmation_processing_seconds`                                                      | 0.05 … 30         |

A quantile from a `le` value that is not in the list returns nothing — that is
exactly how the SLO panel stayed blank until it was pointed at `0.5`.

## 10. Alerts

17 rules in the `travelnest` folder, all carrying `service=travelnest`, routed to
`travelnest-email` (`phuonglesetainternational@gmail.com`). Thresholds are ~2×
the measured baseline.

| Rule                                 | Fires when      | For | Severity |
| ------------------------------------ | --------------- | --- | -------- |
| API p95 latency high                 | `> 1` s         | 10m | warning  |
| Search p95 latency high              | `> 1.5` s       | 10m | warning  |
| API error ratio high                 | `> 1%` 5xx      | 5m  | critical |
| MySQL p95 high                       | `> 0.3` s       | 10m | warning  |
| Event loop lag p99                   | `> 0.15` s      | 10m | warning  |
| DB pool saturated                    | `> 90%` used    | 10m | warning  |
| Queue backlog high                   | `> 200` waiting | 15m | warning  |
| Worker job p95 high                  | `> 30` s        | 15m | warning  |
| Booking checkout p95 high            | `> 5` s         | 15m | warning  |
| Booking confirmation processing slow | `> 5` s         | 10m | critical |
| Node memory high                     | `> 90%`         | 5m  | warning  |
| Node disk high                       | `> 85%`         | 10m | warning  |
| Node not ready                       | `Ready=false`   | 2m  | critical |
| Pod CrashLooping                     | any container   | 5m  | critical |
| Pod restarting                       | `> 3` in 15m    | —   | warning  |
| Container OOMKilled                  | any             | —   | critical |
| Deployment replicas unavailable      | any             | 10m | critical |

During a ramp it is normal to see threshold rules go **pending** (the `for`
window is filling) and then return to inactive. A rule that goes _firing_ means
the condition lasted past `for` — at that point either the system is genuinely
struggling or the threshold needs re-deriving from a run that was longer or
heavier than the one used to set it.

## 11. What normal looks like

From runs in November 2026 (12 VUs, ~7 req/s, 10m30s):

| Signal                               | Baseline        | Threshold |
| ------------------------------------ | --------------- | --------- |
| API p95 (all routes, server-side)    | 604 ms          | 1 s       |
| Search p95                           | 747 ms          | 1.5 s     |
| Hotel detail p95                     | 192 ms          | —         |
| Rooms p95                            | 67 ms           | —         |
| Availability p95                     | 25 ms           | —         |
| Trending p95                         | 43 ms           | —         |
| MySQL p95                            | 138 ms          | 300 ms    |
| Event loop p99                       | 74 ms           | 150 ms    |
| Checkout p95 (hold → booking)        | 1.58 s          | 5 s       |
| Client-side search p95, Helsinki     | 828 ms – 1.05 s | —         |
| Client-side search p95, laptop in VN | ~1.6 s          | —         |

Two facts that follow from the table: **search owns the tail**, and **MySQL is
the layer to suspect first** when overall p95 moves — it sits at 138 ms against a
300 ms threshold while the API has more headroom.

## 12. Troubleshooting

| Symptom                                              | Likely cause                                | Fix                                                                       |
| ---------------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------- |
| `rate_limited > 0`, run aborts at ~300 requests      | token missing/not applied                   | check the header preflight; confirm `BYPASS_TOKEN` is exported            |
| `error: profile "capacity" is an experiment…`        | no explicit target                          | pass `--target local` (or `TARGET=...`); prod is never implicit           |
| `error: target "local" resolved production Keycloak` | `.env` has prod URLs                        | put local URLs in `.env.local`, or pass `--keycloak-url`                  |
| `verdict INCONCLUSIVE`, dropped iterations           | generator could not offer the rate          | check generator CPU; lower the rate before raising `maxVUs`               |
| `verdict INCONCLUSIVE`, low sample                   | run shorter than the sample minimum         | use the 10-minute measurement duration                                    |
| `verification failed` (contention)                   | an inventory/booking invariant is broken    | read `verification.json`; fix the owning service, do not lower the check  |
| `Keycloak admin credentials missing`                 | fixture creation cannot read admin creds    | set `KEYCLOAK_ADMIN_USERNAME/PASSWORD` or `KEYCLOAK_ADMIN_CONTAINER`      |
| `fixture hotel ... does not carry marker`            | stale or hand-edited fixture file           | re-create the fixture; cleanup refused on purpose                         |
| contention `429`/sold out unexpectedly               | write limiter or leftover holds             | local has the limiter off; reset the fixture or run cleanup               |
| `hold-expiry` aborts: hold still active              | BullMQ worker is not running                | `yarn dev:bullmq-worker`, then rerun the case                             |
| `duplicate-payment-event`: Stripe key error          | missing/incorrect test keys                 | set `STRIPE_SECRET_KEY=sk_test_...` and `STRIPE_WEBHOOK_SECRET=whsec_...` |
| webhook `400 Invalid signature`                      | signing secret differs from the API's       | the case reads the same env file; restart the API after changing it       |
| payload too large on a webhook                       | body parser limit                           | check `app.js` raw webhook limit; do not bypass the signature             |
| Panels empty but the run had traffic                 | time range does not cover the run           | widen to the last 24 h, or run again                                      |
| Route panels empty, overall p95 fine                 | `route` variable set to a stale value       | set it back to All                                                        |
| `401` from the API                                   | token expired (30 min)                      | re-mint with `get-token.sh`                                               |
| `403 EMAIL_VERIFICATION_REQUIRED`                    | `email_verified` claim is false             | set the Keycloak user's email verified                                    |
| `unauthorized_client` from Keycloak                  | direct access grants disabled on the client | realm reconcile did not run; check the PostSync job                       |
| `funnel_broken` climbing                             | chosen dates have no inventory              | the suite probes for this; widen `WINDOW_DAYS`                            |
| Funnel creates 0 bookings                            | hold failing                                | read the k6 `create-hold` check output                                    |
| `No data` on confirmation panels                     | no confirmed booking yet                    | `make loadtest-funnel-pay` (see §5)                                       |
| Server still listed after a run                      | script interrupted before the trap          | `hcloud server delete <name>`                                             |
| Local run shows nothing in Grafana                   | Alloy only scrapes the cluster              | expected — read the k6 summary                                            |

## 13. Cost and cleanup

- The ephemeral runner costs about **one cent** per session (cx23 at €0.0104/h,
  rounded up to a full hour) and deletes itself.
- **Stopping a Hetzner server does not stop billing.** Only deletion does. A
  stopped box costs the same as a running one (€6.49/mo for cx23, plus €0.60/mo
  for the IPv4).
- A 5-minute funnel run creates ~20 bookings, a 10-minute one ~35. With
  `PAY_NOW` each one also writes `payments`, `transactions` and
  `ledger_entries`, and flips the booking to `confirmed`. Clean up with
  [`scripts/fixtures/cleanup-bookings.sql`](./scripts/fixtures/cleanup-bookings.sql), which deletes
  children before parents and is safe to re-run:

```bash
scp loadtest/scripts/fixtures/cleanup-bookings.sql hetzner:/tmp/cleanup.sql
ssh hetzner 'sudo kubectl exec -i -n travelnest mysql-0 -- \
  sh -c '\''mysql -u root -p"$MYSQL_ROOT_PASSWORD" "$MYSQL_DATABASE" -t < /dev/stdin'\'' < /tmp/cleanup.sql'
```

Locally, the same file runs through `make infra-mysql`.

The counters in Prometheus survive the cleanup — deleting rows does not erase
the observations the panels and alerts use.

The auto-provisioned `users` row for `loadtest@trestay.com` is left in place and
reused by later runs.

## Where things live

| Path                                              | Contents                                             |
| ------------------------------------------------- | ---------------------------------------------------- |
| `loadtest/k6/read-path.js`                        | read-path entry (profile selected by env)            |
| `loadtest/k6/profiles/`                           | smoke, baseline, capacity, soak, spike, recovery     |
| `loadtest/k6/workloads/`                          | browsing / booking / payment request flows           |
| `loadtest/k6/lib/`                                | k6-side config, HTTP, discovery, phases, summary     |
| `loadtest/lib/`                                   | pure Node-testable config, summary, compare code     |
| `loadtest/k6/booking-funnel.js`                   | funnel scenario, window discovery, write gates       |
| `loadtest/k6/booking-contention.js`               | competing holds/bookings/cancels for one fixture     |
| `loadtest/k6/cancellation-refund.js`              | paid cancellation/refund workload                    |
| `loadtest/provider-sim/`                          | durable lab payment provider + scenarios + journal   |
| `loadtest/scripts/run/run-hold-expiry.mjs`            | hold producer, forced expiry and worker verification |
| `loadtest/scripts/fixtures/prepare-financial-fixtures.mjs` | paid bookings through the lab provider               |
| `loadtest/scripts/run/run-refund.sh`                  | refund suite entry + independent verification        |
| `loadtest/scripts/run/run-refund-cases.mjs`           | focused duplicate-cancellation case                  |
| `loadtest/scripts/verify/process-refund.mjs`             | one refund attempt for lease-race tests              |
| `loadtest/scripts/fixtures/prepare-payout-fixtures.mjs`    | verify owner/account prerequisites                   |
| `loadtest/scripts/run/run-payout.mjs`                 | payout component benchmark + verification            |
| `loadtest/scripts/run/run-mixed.mjs`                  | parent/child mixed workload orchestration            |
| `loadtest/scripts/telemetry/record-fault.mjs`               | explicit lab fault timeline                          |
| `loadtest/scripts/telemetry/local-telemetry-collector.sh`   | local API/worker/MySQL/Redis sampler                 |
| `loadtest/scripts/analysis/analyze-run.mjs`                | `analysis.json` for one run                          |
| `loadtest/scripts/analysis/analyze-matrix.mjs`             | per-rate repeat statistics                           |
| `loadtest/scripts/run.sh`                         | resolve → manifest → k6 → phases → summary           |
| `loadtest/scripts/run/run-contention.sh`              | fixture reset → k6 → verification                    |
| `loadtest/scripts/fixtures/prepare-fixtures.sh`            | local hotel/room/inventory + verified identities     |
| `loadtest/scripts/fixtures/expire-hold.mjs`                | force a fixture hold past expiry and wait            |
| `loadtest/scripts/verify/verify-bookings.mjs`            | read-only invariant reconciliation                   |
| `loadtest/fixtures/`                              | fixture example, README, gitignored generated/       |
| `loadtest/scripts/infra/run-on-hetzner.sh`              | ephemeral create → run → collect → delete            |
| `loadtest/scripts/run/run-matrix.sh`                  | warm-up + rate sweep + boundary repeats              |
| `loadtest/scripts/run/resolve-experiment.mjs`         | one configuration contract (precedence, validation)  |
| `loadtest/scripts/analysis/compare-results.mjs`            | comparability refusal + capacity boundary report     |
| `loadtest/scripts/telemetry/observe-deployment.mjs`         | read-only prod deployment → `DEPLOYMENT_JSON`        |
| `loadtest/scripts/telemetry/check-traffic-spread.mjs`       | per-replica traffic evidence from Grafana            |
| `loadtest/experiments/prod-scaling-shared.json`   | A/B/C/D shared ladder for prod                       |
| `loadtest/experiments/`                           | JSON matrix definitions                              |
| `loadtest/reports/`                               | curated reports and the template                     |
| `loadtest/results/`                               | per-run artifacts (gitignored)                       |
| `loadtest/tests/`                                 | Node test runner suites                              |
| `loadtest/scripts/infra/get-token.sh`                   | Keycloak password grant + claim check                |
| `loadtest/cloud-init.yaml`                        | generator bootstrap (Docker, jq, rsync, k6 image)    |
| `deploy/k8s/monitoring/dashboards/`               | the three dashboard JSONs                            |
| `deploy/k8s/monitoring/alerts/README.md`          | rule definitions and threshold provenance            |
| `server/platform/metrics/`                        | what the API actually measures                       |

## Results dashboard

The read-only evidence viewer is static and does not start tests:

```bash
make loadtest-dashboard-build   # rebuild loadtest/dashboard/data/dashboard.json
make loadtest-dashboard         # serve the committed dataset at http://127.0.0.1:4173/
```

It reads local runs from `loadtest/results/` plus curated P2/P1 VM data from
`loadtest/dashboard/data/curated/`. Raw telemetry is not committed. A fresh
clone renders the curated capacity/VM views; local-run tables show `missing`
until those runs exist. See `loadtest/dashboard/README.md`.

## Regression schedule

- **Every harness/provider change:** `node --test loadtest/tests/*.test.mjs`
  and the affected backend unit suite. Do not put hardware-sensitive capacity
  assertions in shared CI.
- **Before a measured experiment:** smoke, settings preflight, fixture
  reconciliation and a telemetry-collector check. Refuse a run when the observed
  shape does not match the declaration.
- **On demand:** short correctness suites (refund cases, payout cases, hold
  bursts) and a moderate mixed workload. These are the routine regression
  checks because they are fast and invariant-based.
- **Dedicated experiment window:** capacity sweeps, repeated boundaries, the
  two-hour soak and explicit fault runs. Preserve failed-run artifacts; exclude
  an incident run from a clean steady-state comparison only with a recorded
  reason.

The 2026-12-11 completion report maps the 12 program checklist items to the
committed reports and run IDs. Production capacity execution remains outside the
plan's scope until the approval block in
`reports/2026-12-10-production-capacity-plan.md` is signed.
