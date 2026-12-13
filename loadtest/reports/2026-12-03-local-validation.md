# Local harness validation — every suite, profile and contention case

**Date** 2026-12-03 (Asia/Ho_Chi_Minh; run IDs/timestamps in UTC) · **Commit**
`649f60d` with a dirty working tree (the harness and the inventory fix are not
committed) · **Author** load-test session

## Question and hypothesis

Can every implemented suite and profile run end to end against the local stack,
and what does the local deployment sustain? Hypothesis: the local API sustains at
least 30 anonymous reads/s, and every concurrent-booking invariant holds.

This is a **local** validation. It is not a staging or production capacity claim:
the generator shares the host with the API, there is no Cloudflare/tunnel hop, and
there is one API replica.

## Environment

| Field        | Value                                                                 |
| ------------ | --------------------------------------------------------------------- |
| Target       | `local` — API `http://localhost:3000` (host Node process, **no Kubernetes**) |
| Contention   | second API instance on `:3100` with the inventory fix                 |
| Paid funnel  | `:3100` + `stripe listen --forward-to …/api/v1/webhooks/stripe`       |
| Generator    | same host, k6 `grafana/k6:2.4.0` container with `--network host`      |
| Storage      | Docker MySQL 3306, Redis 6379, Keycloak 8080                          |
| Dataset      | Hanoi, fixed stay window 2026-12-09 → 2026-12-11                       |
| Data volume  | 5,040 hotels, 20,184 rooms, 605,520 inventory rows                    |
| Cache        | warm; the capacity matrix ran a 2-minute 2/s warm-up first            |
| k6 image     | `grafana/k6:2.4.0`                                                    |
| Commit       | `649f60d29166b63c02b6d7a1bf13c4236e5d7377` (dirty)                     |

## Results

### Read baseline (`baseline-local-full`)

10m31s, 12 peak VUs, 5,157 requests at 8.17/s, 0 failed, 0 throttled.

| Endpoint              | Samples | p50  | p95   | p99   |
| --------------------- | ------- | ---- | ----- | ----- |
| search-hotels         | 1,548   | 33ms | 39ms  | 46ms  |
| hotel-detail          | 1,290   | 9ms  | 14ms  | 18ms  |
| hotel-rooms           | 1,032   | 16ms | 20ms  | 23ms  |
| room-availability     | 1,029   | 8ms  | 10ms  | 12ms  |
| trending-destinations | 257     | 1ms  | 3ms   | 4ms   |

Verdict **PASS**; sample split is exactly 30/25/20/20/5.

### Capacity matrix (`capacity-browsing-capacity-20261202T181901Z`)

Committed experiment: warm-up 2m @ 2/s, then 10 minutes per rate, stop on failure,
3 repeats at the highest passing rate.

| Rate | Requests | Achieved | Dropped | Failed | search p95 | detail p95 | Verdict |
| ---- | -------- | -------- | ------- | ------ | ---------- | ---------- | ------- |
| 5/s  | 3,001    | 5.001/s  | 0       | 0%     | 35.2ms     | 10.6ms     | pass    |
| 10/s | 6,002    | 10.002/s | 0       | 0%     | 34.3ms     | 10.3ms     | pass    |
| 20/s | 12,002   | 20.001/s | 0       | 0%     | 33.3ms     | 9.6ms      | pass    |
| 30/s | 18,002   | 30.0/s   | 0       | 0%     | 32.8ms     | 9.5ms      | pass    |
| 30/s (rep 2) | 18,002 | 30.0/s | 0   | 0%     | 33.0ms     | 9.5ms      | pass    |
| 30/s (rep 3) | 18,002 | 30.0/s | 0   | 0%     | 32.8ms     | 9.5ms      | pass    |

- **Highest passing rate: 30/s. First failing rate: none. This is a LOWER BOUND,
  not a maximum.**
- Latency is flat and slightly *improves* with rate, which is the warm-cache effect
  of 40 minutes of continuous load, not extra capacity.
- Three repetitions at 30/s passed with identical request counts and a p95 spread
  of 0.2ms.
- The generator had pre-allocated 60 VUs / maximum 120 and dropped zero
  iterations, so the generator was not the limiter.

### Soak, spike, recovery

| Run                    | Shape                                   | Requests | Achieved | search p95 | Markers | Verdict |
| ---------------------- | --------------------------------------- | -------- | -------- | ---------- | ------- | ------- |
| `soak-local-full`      | 20/s for 2m (short soak)                | 2,402    | 19.7/s   | 33.0ms     | 1       | pass    |
| `spike-local-full`     | 20 → 24/s, 60s ramp, 120s peak, 300s recovery | 12,721 | 21.1/s | 32.9ms | 5 | pass |
| `recovery-local-full`  | 15/s for 5m                             | 4,502    | 14.9/s   | 33.6ms     | 1       | pass    |

The 2-minute soak is a mechanics check, not an endurance result. Recovery held
load but **no fault was injected**; it proves the profile, not recovery time.

### Concurrent booking correctness (`contention-all-local-*`)

All six cases ran in one sweep; each was followed by `verification.json` (10–15
checks, all passing).

| Case                      | Accepted | Sold out | In progress | Replay | Unexpected | Window | Verification |
| ------------------------- | -------- | -------- | ----------- | ------ | ---------- | ------ | ------------ |
| `last-room`               | 1        | 9        | 0           | 0      | 0          | 1ms    | 11/11 pass   |
| `limited-stock`           | 5        | 15       | 0           | 0      | 0          | 2ms    | 11/11 pass   |
| `hold-expiry`             | 1        | 9        | 0           | 0      | 0          | 1ms    | 13/13 pass   |
| `duplicate-booking`       | 1        | 0        | 4           | 0      | 0          | 0ms    | 10/10 pass   |
| `cancellation-retry`      | 1        | 0        | 0           | 4      | 0          | 0ms    | 11/11 pass   |
| `duplicate-payment-event` | 1        | 0        | 2           | 0      | 0          | 0ms    | 15/15 pass   |

Zero inventory, duplicate-booking, duplicate-payment or ledger violations. The
`hold-expiry` case was released by the real BullMQ worker. The payment case used a
real Stripe test PaymentIntent and a correctly signed event; there is no unsigned
webhook bypass.

### Booking funnel, paid (`funnel-local-pay-2`)

4 minutes, 552 requests at 2.29/s, 0 failed, `funnel_broken = 0`, **PASS**.

Local Stripe CLI delivery took 27–141 seconds per event. The funnel's confirmation
poll was hard-coded at 25s, so the first run failed `funnel_broken < 3`; the
timeout is now configurable and forwarded to k6 (`STRIPE_CONFIRM_TIMEOUT_S`), and
the re-run passed at 180s. **The confirmation timings from this run are inflated
by the CLI and are not representative of production.**

## Bottleneck hypothesis

None observable below 30/s. Event loop, MySQL and Redis were not measured
server-side (Alloy only scrapes the cluster; local runs do not reach Grafana), so
the flat client latency is the only evidence. The next limiter must be found by
raising the rate or by collecting server account the next run.

## Limitations

- **No Kubernetes was involved.** The API was a host `node server.js` process with
  no pod, no cgroup CPU/memory limit, no Service/Ingress and no replica set. The
  Docker containers were infrastructure only (MySQL, Redis, Keycloak, NATS, MinIO,
  Mailpit). These numbers cannot be compared with the k8s deployment.
- The frontends (Vite on 5173, Nuxt admin on 8000) were running on the host but no
  test used them; every request went to the API.
- Localhost only: no Cloudflare/tunnel, no network latency; client p95 ≈ server p95.
- Generator and API share one laptop; CPU and disk are not isolated.
- One API replica, no scaling comparison (M3 still has no staging environment).
- No time-aligned server-side metrics: connection pool, event loop lag, MySQL
  duration and queue depth are unverified for these windows.
- Cache was warm; the first minute of the matrix is not cold-start behaviour.
- The matrix stopped at 30/s by design; it did not search upward.
- Soak is 2 minutes, not 2 hours; recovery had no fault; both are mechanics checks.
- Stripe test mode only; webhook delivery was through the CLI, not a deployed endpoint.
- Results correspond to a dirty working tree; number provenance is this session.

## Next experiments

1. Extend the capacity matrix upward (40, 50, 60/s) to find a local boundary.
2. A 2-hour soak at 20/s with RSS/heap and pool sampling from `/metrics`.
3. Recovery with a normal rolling restart of one replica on a multi-replica
   deployment, using the phase timestamps in `phases.json`.
4. M3 once a staging environment exists: 1×1, 1×2, 2×1, 4×1 with the same dataset
   and generator, comparing capacity and connection growth.

## Reproduction

```bash
# baseline
./loadtest/scripts/run.sh --target local --profile baseline --run-id baseline-local-full

# full matrix
./loadtest/scripts/run/run-matrix.sh --target local

# endurance
./loadtest/scripts/run.sh --target local --profile soak --rate 20 --duration 2m
./loadtest/scripts/run.sh --target local --profile spike --rate 20
./loadtest/scripts/run.sh --target local --profile recovery --rate 15 --duration 5m

# contention (fixture, worker, patched API)
yarn dev:bullmq-worker
make loadtest-fixtures ROOMS=5 GUESTS=20
make loadtest-contention TARGET=local FIXTURE=<fixture> CASE=all

# paid funnel (needs stripe listen on :3100 and its webhook secret)
STRIPE_CONFIRM_TIMEOUT_S=180 ./loadtest/scripts/run.sh --funnel --pay --target local --duration 4m
```

The runs happened on this working tree while it was uncommitted (the manifests
record `dirty: true` at base `649f60d`). The same tree is the load-testing change
set committed immediately after this report.

Raw artifacts stay in `loadtest/results/<run-id>/` (gitignored).
