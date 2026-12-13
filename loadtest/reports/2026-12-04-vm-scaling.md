# TravelNest API capacity on single-node k3s (KVM), 2026-12-04

Measured API read capacity for four API deployment shapes on a disposable
single-node k3s cluster, using the repository's k6 read-path harness. The
question was not "what is the maximum" but **which axis of scaling actually
moves throughput**: pod CPU, pod count, or the shared database.

## TL;DR

| config | shape          | highest passing rate          | what stopped it                                                                  |
| ------ | -------------- | ----------------------------- | -------------------------------------------------------------------------------- |
| A      | 1 pod x 1 CPU  | **30/s** (lower bound)        | ladder ended; pod used 0.50 of 1 core                                            |
| B      | 1 pod x 2 CPU  | **90/s**                      | at 120/s: 118.5/s achieved, 892 dropped, event-loop p99 180 ms, pool waiters 787 |
| C      | 2 pods x 1 CPU | **160/s** (lower bound)       | ladder ended; pods used 1.49 of 2 cores                                          |
| D      | 4 pods x 1 CPU | **160/s** (two 10-min passes) | at 200/s: MySQL killed and restarted; API sat at 1.80 of 4 cores                 |

The scaling lever is **pod count, not pod CPU**, until the shared MySQL becomes
the ceiling. A single Node process could not use the second core: doubling one
pod's CPU moved 30 -> 90/s and then stalled at 120/s with CPU to spare, while
two 1-CPU pods reached 160/s at the same total CPU.

## Environment

| item              | value                                                                                                                                      |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Kubernetes        | k3s **v1.36.5+k3s1**, single node, QEMU/KVM guest                                                                                          |
| Guest             | 12 vCPU (pinned to host P-cores 0-11), 16 GiB, qcow2 on NVMe                                                                               |
| Load generator    | k6 in Docker on the host, pinned to E-cores 12-19                                                                                          |
| Network path      | QEMU user-mode, loopback forwards; `api.travelnest.local:8080` -> 127.0.0.1:8080                                                           |
| API image         | `docker.io/leducphuong/travelnest-api@sha256:81b84b7611dfaa41c5c4077d46a9fd54c58e5c447f73fd86157d766531f7b432` (identical in all variants) |
| Rate limiting     | disabled (`RATE_LIMIT_ENABLED=false`), verified by the `rate_limited` threshold staying at 0                                               |
| Frontends         | excluded; only the API and its dependencies run                                                                                            |
| Analytics service | excluded; the API serves its documented empty trending fallback                                                                            |
| Data              | 5,040 hotels, 20,066 rooms, 601,980 inventory rows, 5,040 search snapshots, 2 date windows from the `fixed` fixture                        |
| DB                | MySQL 8.0, 1 CPU / 3 GiB limit, default 128 MB InnoDB buffer pool, pool 10 per API pod                                                     |

Each variant boots a **fresh overlay of one sealed, seeded disk image**, so the
cluster starts from an identical state (same data, same images, same config)
and the only intended difference is the committed `vm-experiment` patch.

## Method

- Workload: the anonymous browsing mix, frozen at `BROWSING_MIX_VERSION 1`
  (search 30%, detail 25%, rooms 20%, availability 20%, trending 5%).
- Profile: constant arrival rate (`capacity`), 10 minutes per rate, 2-minute
  warm-up, thresholds from `lib/thresholds.mjs` (p95 per endpoint, 0.99 checks,
  <1% failed, no dropped iterations, no rate limiting).
- Matrices stop at the first failing rate and repeat the last passing rate
  (`candidateRepeats`), so each boundary has at least one replicate.
- The API's live Deployment is verified before each run (replicas, CPU, image)
  and recorded in the run manifest; the runner refuses to start on a mismatch.
- Server-side evidence comes from `scripts/telemetry/vm-metrics-scraper.sh`, which samples
  each API pod's `/metrics` every 5 s inside the VM. `scripts/telemetry/summarize-vm-metrics.mjs`
  turns that into requests, rps, CPU cores, event-loop p99, RSS and pool state,
  plus a p95 recomputed from the API's own histogram.

## Results

### A - 1 pod, 1 CPU

| rate         | achieved | dropped | failed | cores (of 1) | event-loop p99 | pool used/idle/waiting | p95 search |
| ------------ | -------- | ------- | ------ | ------------ | -------------- | ---------------------- | ---------- |
| 5/s          | 5.0/s    | 0       | 0.00%  | 0.13         | 18.7 ms        | 2/7/0                  | 50 ms      |
| 10/s         | 10.0/s   | 0       | 0.00%  | 0.24         | 20.0 ms        | 2/7/0                  | 49 ms      |
| 20/s         | 20.0/s   | 0       | 0.00%  | 0.42         | 34.5 ms        | 10/10/4                | 46 ms      |
| 30/s         | 30.0/s   | 0       | 0.00%  | 0.51         | 63.7 ms        | 10/10/0                | 49 ms      |
| 30/s (rep 2) | 30.0/s   | 0       | 0.00%  | 0.50         | 55.6 ms        | 10/10/7                | 49 ms      |
| 30/s (rep 3) | 30.0/s   | 0       | 0.00%  | 0.50         | 70.8 ms        | 10/10/5                | 49 ms      |

No failing rate at 30/s: this is a **lower bound**. Note that the pool is
already saturated (`used = 10`, the cap) at 20/s, and the event-loop tail rises
with it even though half the CPU quota is unused - the 1-CPU CFS quota alone
produces 55-71 ms tail stalls.

### B - 1 pod, 2 CPU

| rate       | achieved | dropped | failed | cores (of 2) | event-loop p99 | pool used/idle/waiting | p95 search / rooms |
| ---------- | -------- | ------- | ------ | ------------ | -------------- | ---------------------- | ------------------ |
| 40/s       | 40.0/s   | 0       | 0.00%  | 0.58         | 17.8 ms        | 8/10/0                 | 44 / 22 ms         |
| 60/s       | 60.0/s   | 0       | 0.00%  | 0.64         | 18.7 ms        | 10/10/0                | 43 / 14 ms         |
| 90/s       | 90.0/s   | 0       | 0.00%  | 0.81         | 23.2 ms        | 10/10/11               | 53 / 10 ms         |
| 90/s (rep) | 90.0/s   | 0       | 0.00%  | 0.85         | 25.8 ms        | 10/10/10               | 58 / 23 ms         |
| 120/s      | 118.5/s  | 892     | 0.00%  | 1.11         | **180.1 ms**   | 10/10/**787**          | **460 / 1014 ms**  |

120/s is a failure by `dropped_iterations` (892) **alone**: the arrival-rate
executor could not place every iteration. Every client latency ceiling was still
met (search 460 ms < 2000, detail 319 < 1500, rooms 1014 < 1500, availability
448 < 1000) and no request errored, so per the harness policy the offered-rate
claim is **inconclusive**, not a clean capacity boundary - while the latency rise
and the 787 queued pool requests remain direct evidence of saturation. The pod
still had ~0.9 core of quota free, so the wall is the single Node event loop plus
a saturated 10-connection pool, not CPU.

### C - 2 pods, 1 CPU each

| rate        | achieved | dropped | failed | cores (of 2) | event-loop p99 | pool used/idle/waiting | p95 search / rooms |
| ----------- | -------- | ------- | ------ | ------------ | -------------- | ---------------------- | ------------------ |
| 60/s        | 60.0/s   | 0       | 0.00%  | 0.84         | 42.3 ms        | 7/10/0                 | 46 / 18 ms         |
| 90/s        | 90.0/s   | 0       | 0.00%  | 1.09         | 67.2 ms        | 10/10/16               | 69 / 60 ms         |
| 120/s       | 120.0/s  | 0       | 0.00%  | 1.19         | 48.4 ms        | 10/10/13               | 42 / 41 ms         |
| 160/s       | 160.0/s  | 0       | 0.00%  | 1.49         | 60.6 ms        | 10/10/4                | 61 / 71 ms         |
| 160/s (rep) | 159.9/s  | 0       | 0.00%  | 1.48         | 55.7 ms        | 10/10/19               | 66 / 74 ms         |

No failing rate at 160/s for 2 pods sharing 2 cores - the same total CPU as B,
but **at least** 1.8x the throughput (160/s is C's lower bound; 90/s is B's last
passing rate, not a lower bound). 160/s is a **lower bound** for C (the ladder
stopped there).

### D - 4 pods, 1 CPU each

| rate  | achieved | dropped | failed | cores (of 4) | event-loop p99 | pool used/idle/waiting | p95 search / rooms |
| ----- | -------- | ------- | ------ | ------------ | -------------- | ---------------------- | ------------------ |
| 160/s | 160.0/s  | 0       | 0.00%  | 1.80         | 24.7 ms        | 8/10/0                 | 38 / 14 ms         |
| 200/s | 105.3/s  | 56,042  | 6.98%  | -            | -              | -                      | 25,558 / 41,247 ms |

At 160/s the API used **1.80 of 4 cores** and produced the best latency of the
experiment (p95 6-38 ms at 40 rps per pod). The 200/s run did not fail like a
rate boundary: **MySQL was killed and restarted mid-run**.

Timeline from events and container state:

- 16:19-16:29: 160/s passes cleanly.
- 16:30-16:40: 200/s run. At 16:36:10 the `mysql-0` container is terminated and
  restarted (exit 0 after SIGTERM; `restartCount` 3).
- 16:40-16:50: the scheduled 160/s repeat runs while MySQL is still failing
  liveness/readiness probes (108/s, 5.9% errors, p95 9-34 s, pool waiters 1069).
- 16:51-17:01: a 160/s confirmation run also failed (111/s, 28.7k dropped, 0%
  errors, p95 18-32 s) while MySQL was still settling after the crash.

Because a post-crash failure at a rate that had already passed is not a rate
finding, the rate was re-tested after recovery:

| check                               | result                                                            |
| ----------------------------------- | ----------------------------------------------------------------- |
| 1-min probe, 120/s                  | 119.9/s, 0 dropped, p95 search 40 ms                              |
| 1-min probe, 160/s                  | 159.9/s, 0 dropped, p95 search 38 ms                              |
| 3-min probe, 160/s                  | 160.0/s, 0 dropped, p95 search 37 ms; MySQL `Threads_running` 2-4 |
| **10-min probe, 160/s**             | **160.0/s, 0 dropped, 0.00% failed, p95 search 37 ms**            |
| internal probes at t=6m of that run | `/health/ready` 2 ms, search 24-60 ms                             |

So 160/s is stable for 4 pods once MySQL is healthy; the two failures after the
crash are attributable to the database's post-restart state, not to 160/s. During
the 10-minute pass, requests issued from inside the VM to the ingress were fast
at the same moment k6 was driving 160/s, which rules out the API and the
QEMU/slirp network path as the cause of the earlier multi-second stalls.

What did kill MySQL at 200/s: 1 CPU, a default **128 MB** InnoDB buffer pool, and
a liveness probe with `timeoutSeconds: 1`, `periodSeconds: 10`,
`failureThreshold: 3`. Under 200 rps the `mysqladmin ping` could not answer
within 1 s, kubelet restarted mysqld, and the restart turned a slow query path
into multi-second stalls and errors. The API pods queued on the pool (waiting 1069) while their CPU stayed at 1.6 of 4 cores.

## Findings

1. **Adding CPU to one pod stops paying early.** A (0.50 core at 30/s) -> B
   (0.81 core at 90/s) tripled throughput, but at 120/s B hit 180 ms event-loop
   lag and 787 pool waiters with ~0.9 core still free. Node's single event loop,
   not the CPU quota, is the vertical ceiling. That 120/s step failed only on
   dropped iterations (latency ceilings were still met), so it is saturation
   evidence plus an inconclusive offered-rate claim, not a measured maximum.
2. **Adding pods scales until the database.** B (1x2) and C (2x1) have the same
   total CPU; C reached 160/s against B's 90/s wall. Two pods mean two event
   loops and two 10-connection pools.
3. **The database caps the system before the API tier does.** D passed 160/s with
   1.80 of 4 cores (the same rate as C, but at half the per-pod load), and
   200/s exhausted MySQL, which restarted and collapsed the run. Past two pods,
   the binding constraint is the shared MySQL (1 CPU, 128 MB buffer pool, 1 s
   liveness probe), not the API. Whether 4 pods could serve 200/s with a healthy
   database is untested here - the measurement stopped at the DB incident.
4. **The pool per pod (10) is a quiet limiter.** A saturates `used = 10` at 20/s;
   by 120/s on one pod the wait queue reached 787. Pool size and pod count are
   coupled: more pods multiply connections, but also multiply contention on the
   same MySQL.
5. **Degradation is a cliff, not a slope.** Below saturation p95 stays flat
   (C: 42-74 ms across 60-160/s). Past it, p95 rises to hundreds of ms (B at
   120/s: 460-1014 ms - still under the client ceilings, but with 892 dropped
   iterations) and to seconds when the database itself is disrupted (D:
   9-41 s).

## Threats to validity

- **Single node.** API, MySQL, Redis, MinIO, Keycloak, ingress and k3s share 12
  vCPUs; at 200/s the database competed with its own clients. Absolute numbers
  would be higher on separate nodes, but the _shape_ (event loop, then DB) is
  the durable result.
- **MySQL is untuned for this dataset**: 128 MB buffer pool for 600k inventory
  rows, and a 1 s liveness timeout. D's 200/s failure is partly a configuration
  limit; raising the buffer pool and the liveness timeout is the first change
  before concluding anything about 200/s. Two 160/s runs measured _after_ the
  crash also failed, so a restarted MySQL is slow to return to steady state;
  they were re-tested and excluded rather than treated as rate results.
- **The generator and the QEMU network path were checked** because the failures
  had 0% errors and low server CPU. During a 10-minute 160/s pass, requests from
  inside the VM to the same ingress answered in 2 ms (health) and 24-60 ms
  (search) while k6 drove 160/s, so neither slirp nor k6 explains the earlier
  multi-second stalls.
- **Different ladders per variant** (A 5-30, B 40-120, C 60-160, D 160-280), so
  "lower bound" rows are not equal-depth measurements. Shared points exist for
  B/C (60, 90, 120) and C/D (160).
- **One measurement per rate** except at boundaries (two or three runs). Run-to-
  run variance is visible in the C and D replicates but not quantified.
- **k6 can be the constraint at the top end**: at 120/s (B) and 200/s (D) the
  generator dropped iterations, which the harness reports as inconclusive/failed
  rather than as an API failure. B's 120/s is corroborated by server-side pool
  and event-loop exhaustion; D's 200/s is corroborated by the MySQL restart.
- **Analytics is not deployed**, so `trending-destinations` exercises the API's
  fast-fail fallback (1-16 ms), not the real analytics path. Frontends are
  excluded, so no static assets or SSR are in the numbers.

## Reproduce

```bash
# on the KVM host
cd ~/travelnest-vm
./boot-variant.sh <label> <replicas> <cpu>     # fresh overlay from base-seeded.qcow2
./run-variant.sh <label> <replicas> <cpu> loadtest/experiments/vm-scaling.json

# summarize server-side evidence for one rate
node loadtest/scripts/telemetry/summarize-vm-metrics.mjs <metrics.jsonl> --run-dir <rate-dir>
```

Commits that define the variants and ladders: `89a726ec`, `8ae36142` (B),
`cc052284`, `68499aa4` (C), `4a8055a3`, `c4a7d251` (D); the analytics fail-fast
shim is `c5867ac6`; the metrics tooling is `1d3802e5` and `b0c5c5a0`.

Artifacts (host `~/travelnest-loadtest/loadtest/results/`):
`capacity-browsing-capacity-20261204T103129Z` (A),
`capacity-vm-scaling-20261204T142740Z` (B),
`capacity-vm-scaling-20261204T152301Z` (C),
`capacity-vm-scaling-20261204T161751Z` (D matrix),
`vm-D-160-confirm` and `vm-D-probe-{3m,10}`, `vm-D-slirp-test` (D re-tests),
`vm-baseline-A`, plus each run's `manifest.json` and `metrics-*.jsonl`.

## Corrections

- **2026-12-06 (P0 audit).** The B section originally said the 120/s step failed
  "by the dropped-iteration and latency thresholds". Re-reading the recorded
  p95s against `ACCEPTANCE_POLICY_VERSION 1` shows every latency ceiling was
  met; the step failed on `dropped_iterations` alone, which makes the
  offered-rate claim inconclusive rather than a clean boundary. The text now
  says so and keeps the latency/pool evidence as saturation evidence.
- **2026-12-06 (P0 audit).** C's "1.8x the throughput" is now "at least 1.8x",
  because C's 160/s is a lower bound and B's 90/s is its last passing rate; a
  ratio between a lower bound and a boundary is not a measured capacity ratio.
- No numbers, run IDs or thresholds changed. The evidence is the same; only the
  interpretation of the B 120/s verdict was wrong.
