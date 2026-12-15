# Production baseline — Phase 1 safety check, 2026-12-15

Measured read-path capacity of the **live production** deployment (prod is the
only environment; there is no staging). This is Phase 1 of the
[production capacity plan](./2026-12-10-production-capacity-plan.md): a 10-minute
safety check at 20/40/60 rps on the current shape, stopping at the first failure.
**No deployment change was made for this run.**

## TL;DR

| rate | achieved | dropped iterations | failed requests | search p95 | rooms p95 | verdict |
| ---: | -------: | -----------------: | --------------: | ---------: | --------: | ------- |
| 20/s | 19.98/s | 0 | 0.00% | 810 ms | 387 ms | **pass** |
| 40/s | 24.43/s | 9 193 | 2.20% | 12 139 ms | 21 948 ms | **fail** |
| 60/s | — | — | — | — | — | not attempted (sweep stops on failure) |

The live 2×1 deployment sustains **20/s** for ten minutes and collapses at
**40/s**. The prod boundary is between 20 and 40 rps. This is far below the lab's
C result (160/s); Section "Why prod is slower" covers the likely reason and what
is still unverified.

Run directory:
`loadtest/results/prod-p1-baseline-20261215T025200Z` (matrix `r20`, `r40`;
run ids `r20`, `r40`; variant label `C`).

## Environment (observed, recorded in each manifest)

| item | value |
| --- | --- |
| Host | Hetzner CAX21 (VPS `travelnest-test`), 4 vCPU, 7.7 GiB RAM |
| API | **2 replicas × 1 CPU** (limit 1 CPU / 1Gi each), image `docker.io/leducphuong/travelnest-api:sha-49c62da`, probes 1 s, RollingUpdate `maxUnavailable: 0` |
| Deployment revision | `sha-49c62da` (frozen for the window; Argo Synced/Healthy) |
| MySQL | 1 CPU / 1Gi limit, **128 MiB InnoDB buffer pool**, `max_connections` 151, slow query log off; backup completed 2026-12-15T02:18Z |
| Prod data | `room_inventory` ≈ 6.2 M rows (583 MB data + 1 305 MB index), `bookings` ≈ 396 k, `booking_rooms` ≈ 414 k, `reviews` ≈ 249 k, `notifications` ≈ 249 k |
| Load generator | ephemeral Hetzner `cx23` in `hel1` (2 vCPU, 3 819 MiB), `grafana/k6:2.4.0` |
| Rate limiting | bypass token present; preflight passed; `rate_limited = 0` in both runs |
| Workload | anonymous browsing, `BROWSING_MIX_VERSION 1`, `fixed` dataset (Hanoi, pinned stay window) |
| Thresholds | `ACCEPTANCE_POLICY_VERSION 1` — unchanged before the run |

Every manifest carries the observed deployment (verified replicas/resources/
revision) from `observe-deployment.mjs`; the generator records its CPU and RAM.
The manifest window includes VM setup (~2.5 min) before the 10-minute k6 run.

## Method

- Experiment: `loadtest/experiments/prod-baseline.json` — warm-up 5/s for 2 min,
  then 20, 40, 60 rps at 10 min each, stop on first failure, one execution per
  rate.
- Runner: `run-matrix.sh --target prod --variant C --remote`; each rate runs on a
  fresh generator VM, results pulled back, VM deleted.
- Client artifact: `summary.json` per rate (normalized + raw k6 data),
  `analysis.json`/`verdict.json` generated after the run.
- Server evidence: API pod logs through `kubectl` (both replicas), pod restart
  and event inspection, MySQL inspection. **Grafana Cloud returned HTTP 503 for
  the Prometheus datasource during the post-run analysis**, so API CPU, event
  loop, pool and DB-duration metrics were not attached. This is a recorded gap,
  not an inferred pass.

## Results

### 20/s — PASS (10m)

12 002 requests, 19.977/s achieved, 0 dropped, 0.00% failed, checks 100%.

| endpoint | p95 |
| --- | ---: |
| search | 810 ms |
| hotel detail | 173 ms |
| rooms | 387 ms |
| room availability | 269 ms |
| trending | 156 ms |

`verdict.json`: performance **pass**; environment **inconclusive**
(`environment.json` not captured); evidence **inconclusive** (no telemetry).
Overall is therefore `inconclusive` — one clean 10-minute pass, not a capacity
claim.

### 40/s — FAIL (10m)

14 809 requests, 24.426/s achieved, **9 193 dropped iterations**, 2.20% failed
requests, checks 97.80%. Thresholds crossed: every per-endpoint p95 (`search
12 139 ms`, `detail 6 911 ms`, `rooms 21 948 ms`, `availability 9 937 ms`,
`trending 12 857 ms`), `http_req_failed`, `checks`, `dropped_iterations`.

Server side, from the surviving tail of the API logs
(03:14:50–03:22:28 UTC, both replicas):

- 8 885 response lines, **all HTTP 200**, no warn/error log lines;
- server `responseTime` p50 **5 821 ms**, p95 **19 424 ms**, p99 21 946 ms,
  max 23 689 ms;
- within the run window both replicas served traffic: 4 373 and 4 483 responses
  (per-pod balancing works);
- no API or MySQL pod restarts, no readiness/unhealthy events in 03:00–03:25.

K6 dropped 9 193 iterations because the iteration pool could not start at 40/s
while responses took seconds; the offered load was not sustained. The server
p95 of ~19 s shows this is server-side saturation, not a generator limit.

## Why prod is much slower than the lab

The lab (12 vCPU, MySQL 512 MB–3 GiB, ~602 k inventory rows, no other
workloads) showed C (2×1) passing 160/s. Prod differs in three material ways:

1. **Data volume**: prod `room_inventory` is ~10× the lab dataset (6.2 M rows,
   1.3 GB of index) against a **128 MiB** buffer pool on the same 4-core host.
   Search/availability reads that hit cache in the seeded lab can miss in prod.
2. **Shared host**: 2 API CPUs + 1 MySQL CPU + Redis, NATS, Keycloak, frontends
   and the API's analytics writes share 4 physical cores. The lab had 12 vCPU.
3. **Analytics writes** are batched through a queue in the current image
   (`4c1d3870`, included in `sha-49c62da`), but still write to the booking
   MySQL; the lab work showed they destabilise MySQL when co-located.

This run did **not** measure which of these binds: the API CPU, event-loop, pool
and DB-duration evidence was unavailable. Treat "database-bound" as a hypothesis
to test, not a finding.

## Limitations

- 20/s is a single 10-minute pass with no repeats; the 10-minute boundary
  (between 20 and 40) was not confirmed at intermediate rates.
- No `environment.json` (the prod runner captures only `DEPLOYMENT_JSON`), and no
  Grafana telemetry (503 during analysis). `verdict.json` marks performance and
  evidence accordingly.
- API container logs rotate at ~10 MiB; only the tail of the 40/s run survived.
- The sweep stopped at the first failure, so 60/s was never attempted.
- The 20/s endpoint p95 for search is 810 ms against a 2 000 ms ceiling; there is
  headroom, but the lab's ~50 ms at the same rate shows how different the
  environments are.

## Next experiment

1. **Refine and confirm the boundary without changing prod**: 25, 30, 35 rps at
   ten minutes, stopping at the first failure, then three interleaved executions
   at the last passing and first failing rate (`candidateRepeats: 3`).
2. **Capture the missing evidence during the run**: scrape each API pod's
   `/metrics` (port 9464) every 5–10 s via `kubectl port-forward`, and set
   `LOADTEST_CAPTURE_ENV=1` with a prod-capable `kubectl` wrapper. Restore
   Grafana access if possible.
3. **Before asking for higher rates or variants**, settle the plan's open
   preconditions: MySQL probe timeout 1 s → 5 s, analytics isolation (or an
   explicit reduced-rate bound), and the approval block's max rate/variants/abort
   owner.
4. **Then test the axis**: with the base now at 2 replicas, the remaining
   comparisons are D (4×1, needs approval per the plan) and B (1×2); but if the
   boundary is MySQL-bound, MySQL CPU/buffer-pool changes are the higher-value
   experiment and must be measured separately.
