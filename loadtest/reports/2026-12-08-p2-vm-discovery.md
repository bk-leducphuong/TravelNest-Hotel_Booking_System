# P2 VM discovery — D and current variants

**Date** 2026-12-08 · **Status** discovery in progress · **Lab** dedicated KVM/k3s VM, not production

## Environment

| Field | Value |
| --- | --- |
| Host | `admin-seta-B760M-D-DDR4`, i5-14500, 31 GiB, Ubuntu 24.04.5 |
| VM | 12 vCPU = 6 P-cores × SMT, 16 GiB, 96 GiB qcow2 |
| Cluster | k3s v1.36.5, single node, Argo CD GitOps |
| API image | `docker.io/leducphuong/travelnest-api@sha256:81b84b7611dfaa41c5c4077d46a9fd54c58e5c447f73fd86157d766531f7b432` |
| API D | 4 replicas × 1 CPU / 1 GiB |
| MySQL | 1 CPU / 3 GiB, **128 MiB** InnoDB buffer pool, liveness timeout **1 s** |
| Dataset | 5,040 hotels, 20,066 rooms, 601,980 inventory rows, 5,040 snapshots |
| Generator | k6 `grafana/k6:2.4.0` on host E-cores 12–19, host-network |
| Caveat | guest “12 vCPU” are 6 P-cores with hyperthreading; MySQL, Redis, NATS and ingress share them with API pods |

## Method

- **Variants** follow the plan: A 1×1 CPU, B 1×2, C 2×1, D 4×1; pool 10 per pod,
  1 GiB per pod. Aggregate API memory is 1/1/2/4 GiB, which is recorded rather
  than normalised.
- **Discovery** is a 3-minute ladder (1-minute 5/s warm-up), shared rates
  20/30/40/60/90/120/160/200, stopping at the first non-passing step. It picks
  the boundary to confirm; it is not capacity evidence.
- **Confirmation** is 10-minute executions, three total at the last passing and
  first non-passing rate, interleaved, with a 2-minute warm-up. A failed warm-up
  aborts the matrix instead of measuring a ladder from an unready baseline.
- **Fresh state:** each confirmation block starts from the sealed base overlay,
  so MySQL data and caches begin at the same point. One block still runs all six
  executions, so this is *fresh per block*, not per run — a deliberate deviation
  from plan 6.1.5 to keep the experiment inside one working day; it is recorded
  as a limitation, not hidden.
- **Boot gate:** the first fresh-boot attempt aborted in k6 setup with "no
  hotels found". Pod readiness came back while the containers were still
  restarting after the VM boot, and the API answered with an empty result set.
  A `wait-for-search.sh` gate now polls for a real seeded search response before
  any warm-up starts.
- **Generator:** k6 runs in Docker on host E-cores 12–19, host network. The
  generator is now described in `environment.json` and sampled for CPU/host
  load, so dropped iterations can be attributed rather than guessed. `maxVUs` is
  4 × rate, so when responses get slow enough the VU pool fills and iterations
  are dropped; sampled k6 CPU stayed ≤26%, which rules out a starved generator
  as the cause at 160/s.
- **Rollout:** every variant is a committed `vm-experiment` overlay revision
  applied by Argo CD; a mislabelled direct patch is excluded (below).

## D discovery — first pass

Run `capacity-p2-discovery-20261208T002241Z`:

| Rate | Result | Requests | Achieved | Dropped | Search p95 |
| ---: | --- | ---: | ---: | ---: | ---: |
| 20 | pass | 3,602 | 20.0/s | 0 | 49 ms |
| 30 | pass | 5,402 | 30.0/s | 0 | 48 ms |
| 40 | pass | 7,202 | 40.0/s | 0 | 48 ms |
| 60 | pass | 10,801 | 60.0/s | 0 | 48 ms |
| 90 | pass | 16,202 | 90.0/s | 0 | 45 ms |
| 120 | pass | 21,602 | 120.0/s | 0 | 45 ms |
| 160 | **fail** | 24,574 | 133.2/s | **4,228** | 13,508 ms |

At 160/s k6 achieved only 133/s: the app's 13.5 s p95 filled the VU pool
(`maxVUs` = 4 × rate), so iterations were dropped. **Dropped iterations here are
a consequence of slow responses, not a starved generator** — the sampler shows
k6 at ≤26% CPU and host load ≤4.7. The run is a saturation signal, not a clean
offered-rate boundary:

- 4 pods, total API CPU ~2.1 of 4 cores, event-loop p99 max 102 ms.
- DB pool `10/10` on every pod; waiting peaked at 1,021; 79% of samples had waiters.
- Server histogram p95 10 s; client search p95 13.5 s; failed checks 5.2%.

### Saturation signature (probes, not restarts)

The 200/s step of the excluded 4-replica run left Kubernetes events that pin the
mechanism down:

| Time (UTC) | Object | Event |
| --- | --- | --- |
| 02:19:47 | mysql-0 | readiness probe timed out after 1 s |
| 02:20:50 | mysql-0 | liveness probe timed out after 1 s |
| 02:21:36 | api pod | liveness `/health/live` deadline exceeded |
| 02:22:09–19 | all 4 api pods | readiness `/health/ready` deadline exceeded |

MySQL did **not** restart (last restart 2026-12-04, `Completed`). The 1 s probe
timeout is the Kubernetes default; under overload it times out even though the
server is alive, and a failed readiness probe removes the pod from the Service
endpoints. That gives the 10 s client stalls without a restart — exactly the
confounder P2 must separate from raw throughput. The probe-tolerance experiment
in 6.3 is therefore the right first MySQL change.

## A discovery — 1 replica × 1 CPU

Run `capacity-p2-discovery-20261208T022346Z` (proper GitOps variant A):

| Rate | Result | Requests | Achieved | Dropped | Search p95 | API CPU | Pool used | Pool waiting (max) |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 20 | pass | 3,602 | 20.0/s | 0 | 50 ms | — | — | — |
| 30 | pass | 5,401 | 30.0/s | 0 | 49 ms | — | — | — |
| 40 | pass | 7,202 | 40.0/s | 0 | 63 ms | — | — | — |
| 60 | pass | 10,801 | 60.0/s | 0 | 82 ms | 0.70 | 10/10 | 24 |
| 90 | **fail** | 15,937 | 88.5/s | 265 | 3,716 ms | 0.87 | 10/10 | 565 |

At 60/s the single pod already holds all 10 connections and waits in 5 of 35
samples. At 90/s its event-loop p99 reaches 181 ms, 86% of samples have pool
waiters (peak 565), server p95 is 7.3 s and 18.6% of checks fail. The 90/s run
also dropped 265 iterations (1.6%), so it is reported as a non-passing step, not
a precise boundary. **A boundary: 60/s passing, 90/s non-passing.**

## A confirmation — the discovery boundary did not survive

Run `capacity-p2-confirm-A-20261208T034007Z`, fresh overlay, 10-minute executions:

| Rate | Executions | Requests each | Dropped | Failed | Search p95 | API CPU | Event-loop p99 max | Pool waiting max |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 60 | 1 | 36,001 | 0 | 0 | 55 ms | — | — | — |
| 75 | 1 | 45,001 | 0 | 0 | 89 ms | 0.74 | 73 ms | 27 |
| 90 | 3 | 54,002 / 54,002 / 54,001 | 0 | 0 | 358 / 711 / 621 ms | 0.88–0.89 | 128–166 ms | 82–174 |

All three 90/s executions passed with the full offered rate sustained. MySQL
during the block: ~508 qps, ≤8 threads running, ≤22 connected, **0 slow
queries, 0 row-lock waits, 100% buffer-pool hit, 0 restarts**.

This **contradicts the 3-minute discovery**, where 90/s failed with 18.6% errors
and a 3.7 s p95. The discovery ran on the long-lived overlay after seven
previous rates; the confirmation ran on a freshly booted overlay. The difference
is host/DB warm state, not a changed workload — which is exactly the confounder
plan 6.1.5 asks to remove. **A's confirmed result is ≥90/s (lower bound)**; the
discovery's 60→90 boundary is rejected as a warm-state artifact.

### A at 120/s — three 10-minute failures

The 120/s neighbour was first confirmed on the fresh A overlay, then repeated
after the mailpit fix because the first block ran with the stale notification
retry storm. Both blocks agree.

| Block | Run (UTC) | Requests | Achieved | Dropped | Failed | Search p95 |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| contaminated worker | 04:41 | 62,622 | 103.8/s | 9,380 | 26.9% | 5,019 ms |
| contaminated worker | 04:54 | 63,130 | 104.6/s | 8,871 | 26.6% | 4,975 ms |
| contaminated worker | 05:07 | 61,320 | 101.5/s | 10,681 | 29.4% | 5,371 ms |
| **healthy worker** | 15:42 | 57,415 | 95.3/s | 14,587 | 29.6% | 6,040 ms |
| **healthy worker** | 15:55 | 57,348 | 95.5/s | 14,653 | 30.1% | 6,254 ms |
| **healthy worker** | 16:07 | 57,015 | 94.5/s | 14,987 | 29.6% | 6,196 ms |

Healthy-worker run: API **0.85 of 1 core** (not quota-throttled), event-loop p99
366 ms, pool 10/10 with **826 waiters in 83% of samples**, server p95 10 s.
MySQL at the same time: 376 qps, 7 threads, **0 buffer-pool reads**, no slow
queries — the database is idle while the API collapses.

So A's failure at 120/s is the single Node event loop, not MySQL and not the CPU
quota. The offered rate was not sustained (`maxVUs` 480 was reached), so 120/s is
a confirmed **non-passing** point, not a precise ceiling.

**A final: 90/s passes (3 × 10 min), 120/s fails (3 × 10 min, two independent
blocks).**

## B discovery — 1 replica × 2 CPU

Run `capacity-p2-discovery-20261208T024101Z`:

| Rate | Result | Requests | Achieved | Dropped | Search p95 | API CPU | Pool waiting (max) |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 20 | pass | 3,602 | 20.0/s | 0 | 49 ms | — | — |
| 30 | pass | 5,401 | 30.0/s | 0 | 47 ms | — | — |
| 40 | pass | 7,201 | 40.0/s | 0 | 46 ms | — | — |
| 60 | pass | 10,802 | 60.0/s | 0 | 53 ms | — | — |
| 90 | pass | 16,202 | 90.0/s | 0 | 70 ms | — | — |
| 120 | pass | 21,602 | 119.9/s | 0 | 111 ms | 1.19 | 24 |
| 160 | **fail** | 26,097 | 142.2/s | 2,705 | 4,635 ms | 1.14 | 1,079 |

B reaches 120/s using 1.19 of its 2 cores, with no queueing beyond a brief
24-wait spike; at 160/s it is pool-bound again (1,079 waiters, server p95 10 s)
and drops 2,705 iterations. Discovery boundary: 120/s passing, 160/s non-passing.

### B confirmation — 140 passes, 160 fails

Run `capacity-p2-confirm-B-20261208T162503Z`, fresh overlay, mailpit healthy,
10-minute executions:

| Rate | Executions | Result | Requests | Achieved | Dropped | Failed | Search p95 |
| ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 120 | 1 | pass | 72,002 | 120.0/s | 0 | 0 | 66 ms |
| 140 | 3 | **all pass** | 84,001 / 84,002 / 84,002 | 140.0/s | 0 | 0 | 65–70 ms |
| 160 | 3 | **all fail** | 95,152 / 86,329 / 95,108 | 157.8 / 143.1 / 157.8/s | 850 / 9,672 / 893 | 16.8% / 7.4% / 18.6% | 3.7–4.7 s |

At 140/s: MySQL 790 qps with 5–7 threads, API 1.21 of 2 cores, pool waiters
peaking at 136 (40% of samples) — close to its ten-connection limit but stable.
At 160/s: MySQL **drops** to 737 qps with only 8 threads, API CPU stays 1.22–1.30,
event-loop 54–66 ms, and pool waiters reach **1,059–1,125 in 86–95% of samples**.
This is not a MySQL CPU collapse (threads stay at 8); it is B's single pod and
its ten-connection pool saturating.

**B result: 140/s passes (3 × 10 min), 160/s fails (3 × 10 min).** The discovery
ladder had no 140 point, so its 120→160 gap hid the real boundary.

## C discovery — 2 replicas × 1 CPU

Run `capacity-p2-discovery-20261208T030526Z`:

| Rate | Result | Requests | Achieved | Dropped | Search p95 |
| ---: | --- | ---: | ---: | ---: | ---: |
| 20 | pass | 3,602 | 20.0/s | 0 | 50 ms |
| 30 | pass | 5,402 | 30.0/s | 0 | 49 ms |
| 40 | pass | 7,202 | 40.0/s | 0 | 48 ms |
| 60 | pass | 10,802 | 60.0/s | 0 | 47 ms |
| 90 | pass | 16,202 | 90.0/s | 0 | 45 ms |
| 120 | pass | 21,601 | 120.0/s | 0 | 48 ms |
| 160 | **fail** | 28,481 | 154.2/s | 321 | 3,094 ms |

C is the cleanest shape up to 120/s (p95 flat at 45–50 ms). At 160/s it fails on
latency thresholds with **0% HTTP check failures** (every request eventually
succeeded): per-pod pool 10/10 with 982 waiters, server p95 3.2 s. The 321
dropped iterations follow from slow responses filling the VU pool.
**C boundary: 120/s passing, 160/s non-passing.**

## C confirmation — 160 clean, 180 mixed

Run `capacity-p2-confirm-C-20261208T174201Z`, fresh overlay, mailpit healthy:

| Rate | Executions | Result | Requests | Achieved | Dropped | Failed | Search p95 |
| ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 120 | 1 | pass | 72,002 | 120.0/s | 0 | 0 | 40 ms |
| 140 | 1 | pass | 84,002 | 140.0/s | 0 | 0 | 46 ms |
| 160 | 3 | **all pass** | 96,002 / 96,001 / 96,002 | 160.0/s | 0 | 0 | 69 / 93 / 79 ms |
| 180 | 3 | **mixed (2 pass / 1 fail)** | 108,002 each | 180.0/s | 0 | 0 | 125 / 1,002 / 119 ms |

The two repeat 160/s runs were taken on a fresh boot after the 200/s collapse
(see below), and both sustained the full rate with no drops or failures.

The single 180/s failure is a **latency-only** threshold miss
(`hotel-rooms p95<1500`); there were **0 dropped iterations and 0 failed
checks**. It also carried pool waiters up to 364 (19% of samples) against 15–19
in the two passing runs.

| Rate | MySQL qps | MySQL threads | API CPU | Pool waiters |
| ---: | ---: | ---: | ---: | ---: |
| 160 | 901 | 6 | 1.52 | 12 |
| 180 pass | 1,013 | 6 | 1.73 | 19 |
| 180 fail | 1,011 | 5 | 1.75 | 364 |

MySQL reaches ~1,013 qps on its single CPU at 180/s, and the generator samples at
~30% CPU with host load ~6.3, so neither MySQL nor the generator is collapsing.

### C at 200/s — three failures

| Run (UTC) | Requests | Achieved | Dropped | Failed | Search p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 18:46 | 95,491 | 157.6/s | 24,510 | 0 | 10,791 ms |
| 18:58 | 89,581 | 147.4/s | 30,420 | 0 | 10,428 ms |
| 19:11 | 97,222 | 160.6/s | 22,779 | 4.9% | 8,619 ms |

Latest run: API 1.74 of 2 cores, event-loop p99 **238 ms**, pool 10/10 with
**1,381 waiters in 79% of samples**, server p95 10 s. MySQL fell to 860 qps with
11 threads — the API is the collapsing side at 200/s, not the database.

**C final: 160/s clean, 180/s mixed (2 of 3), 200/s non-passing (3 of 3).**

### C repeated 160/s after the 200/s collapse (discarded)

Two 160/s repeats were run immediately after the 200/s failures, on the same
boot. Both failed the same way as A at 120/s: 149/s achieved, event-loop p99
**262 ms**, **1,146 pool waiters in 72% of samples**, while MySQL was idle at
745 qps with 7 threads. The API pods had also restarted (liveness) during the
200/s collapse, minutes earlier.

This is the plan's 6.1.6 warning in practice: readiness turning green is not
recovery. A run after a collapse starts from a degraded baseline, so those two
repeats are **discarded** and 160/s is repeated on a fresh boot instead.

## Boundary summary

| Variant | Shape | Confirmed passing | Confirmed non-passing | Limiting factor |
| --- | --- | ---: | ---: | --- |
| A | 1 × 1 CPU | **90/s (3 × 10 min)** | **120/s (3 × 10 min)** | single Node event loop; 0.85 core, 826 waiters, MySQL idle |
| B | 1 × 2 CPU | **140/s (3 × 10 min)** | **160/s (3 × 10 min)** | one pod / 10-connection pool; 1,100 waiters, 7–19% failed |
| C | 2 × 1 CPU | **160/s (3 × 10 min)** | **200/s (3 × 10 min); 180/s mixed (2 of 3)** | API event-loop/pool collapse at 200 (238 ms lag, 1,381 waiters) |
| D | 4 × 1 CPU | **120/s (3 × 10 min)** | **160/s mixed (1 of 3), 200/s failed** | shared 1-CPU MySQL; 10 s p95, 748 waiters |

Only the 10-minute confirmation blocks are capacity evidence. The discovery
ladders were wrong in two places: A's 90/s failure was warm-state, and B's
120→160 gap hid a clean 140/s.

### What the four shapes say

- **One pod, one core:** the single event loop sets the ceiling near 90/s. MySQL
  is idle while the API collapses, so neither DB tuning nor a bigger pool helps.
- **One pod, two cores:** 140/s, but the ten-connection pool saturates at 160/s
  (1,100 waiters, MySQL only at 8 threads). Halving CPU per pod and adding a
  second pod (C) is better than doubling CPU on one pod.
- **Two pods, one core each:** 160/s stable, 180/s marginal, 200/s fails on the
  API event loop. This is the best measured shape. MySQL carries ~1,000 qps on
  its single CPU at 180/s without collapsing.
- **Four pods, one core each:** no better than two pods, and 160/s becomes
  bistable. The shared 1-CPU MySQL is the constraint: two CPU on MySQL turns the
  same 160/s into three sustained executions.

The practical scaling order for this workload is therefore: **2 pods before more
replicas, and MySQL CPU before a fourth replica.** A larger buffer pool is not
indicated (zero disk reads), and API CPU is not the constraint in C or D.

### Caveats

- Single host: 12 vCPU = 6 P-cores with SMT; MySQL, Redis, NATS and ingress share
  the P-cores with the API pods; k6 runs on the E-cores.
- Boundary outcomes can be bistable; mixed results are reported as mixed.
- The sealed base is not clean: it replays failed notification deliveries and
  its media/payout jobs hit schema drift. Mailpit must be applied after each
  boot, and financial experiments on this VM are not valid until the base is
  re-sealed.
- MySQL 2 CPU is a lab result, not a production recommendation.

## The first fresh D block was contaminated

The first fresh-overlay D block failed the 120/s anchor (676 dropped, 1.3%
failed, 4.4 s search p95). Per-minute server p95 across the run oscillated:

```
+  0s 45 ms   + 60s 91 ms   +120s 9054 ms  +180s 45 ms   +240s 178 ms
+300s 8418 ms +360s 596 ms  +420s 8381 ms  +480s 46 ms   +540s 3364 ms
```

Investigation found two pieces of stale state replayed from the sealed base:

1. **A notification retry storm.** The base has no `mailpit` Service, so every
   email delivery failed (`getaddrinfo EAI_AGAIN mailpit`) and was re-queued.
   Deploying a mailpit Service (port **587 → 1025**) made deliveries succeed and
   the storm stopped.
2. **Schema drift in background jobs.** The media and payout repeat jobs fail
   every 30 s with `Unknown column 'images.processing_profile'` and
   `Unknown column 'attempt_count'`. The base DB schema is older than the worker
   image. The read path is unaffected, but financial jobs on this VM are not
   trustworthy until the base is re-sealed.

Controlled re-run with mailpit healthy (`capacity-p2-d-120-20261208T054500Z`):

| Requests | Throughput | Dropped | Failed | Per-minute p95 | Pool max | MySQL |
| ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 72,001 | 119.996/s | 0 | 0 | 42–46 ms, flat | 8/10, 0 waiters | 679 qps, 0 slow, 100% hit |

So the earlier fresh-block failure was **environment contamination, not a D
ceiling**. The confirmation now runs only after the worker is healthy, and the
mailpit fix must be re-applied after any fresh boot (it is not in the sealed
base yet).

## D confirmation — 120 stable, 160 bistable

Run `capacity-p2-confirm-D-20261208T060007Z` (mailpit healthy, worker quiet,
same overlay as the clean 120 baseline):

| Rate | Executions | Result | Requests | Dropped | Failed | Search p95 |
| ---: | ---: | --- | ---: | ---: | ---: | ---: |
| 120 | 3 | **all pass** | 72,001 / 72,002 / 72,002 | 0 | 0 | 39 ms |
| 160 | 3 | **mixed** | 96,001 (pass) | 0 | 0 | 37.8 ms |
| 160 | — | **mixed** | 91,223 (fail) | 4,778 | 0 | 8,210 ms |
| 160 | — | **mixed** | 84,504 (fail) | 11,498 | 1.7% | 9,048 ms |

The 160/s failure is a **congestion collapse, not gradual degradation**.
Per-minute server p95 in the failed sweep:

```
+  0s 45 ms  + 60s 44 ms  +120s 46 ms  +180s 57 ms  +240s 8898 ms
+300s 10000 ms … +540s 10000 ms
```

The passing execution held 43 ms for all ten minutes. The system is bistable at
160/s: a perturbation tips it into a 10-second-latency regime that does not
recover inside the run.

Metrics separate cause from symptom:

| Execution | MySQL qps | MySQL threads | API CPU | Pool waiters |
| --- | ---: | ---: | ---: | ---: |
| 160 pass | 903 | 7 | 1.81 | 0 |
| 160 fail | 852 | 26 | 2.12 | 748 |
| 160 fail | 775 | 33 | 1.81 | 742 |

MySQL serves ~900 qps with 7 threads when healthy, but throughput **falls** while
concurrency triples during a collapse. Buffer-pool disk reads are **0** in all
three executions, so this is not cache or I/O. The shared 1-CPU MySQL is the
binding resource at 160/s; API CPU has headroom.

**D result: 120/s is stable (3 × 10 min). 160/s is mixed (1 of 3) and is not a
reliable passing rate.** Per the plan, the mixed outcome is reported as mixed,
not as the best run.

### Which MySQL experiments the evidence rules out

- **Buffer pool 128 → 512 MiB is not the next experiment.** All three 160/s
  executions recorded **0** buffer-pool disk reads with a 100% hit ratio, so a
  larger pool cannot explain or fix this collapse. Run it only if a later
  workload makes the working set miss.
- **Probe tolerance is not the mechanism at 160/s.** No MySQL probe events
  occur at 160/s; the 1 s timeouts appear only at 200/s, where the generator
  cannot sustain the offered rate. It remains a valid (smaller) experiment for
  the restart-safety question, not for this boundary.
- **The decisive change is MySQL CPU 1 → 2**, holding API shape, pool size,
  buffer pool and workload fixed. Results below.

## MySQL 1 → 2 CPU at 160/s — the collapse disappears

Three 10-minute executions, D shape, pool 10, buffer pool 128 MiB, workload
unchanged. Only the MySQL CPU limit changed.

| Run | Requests | Achieved | Dropped | Failed | Search p95 | MySQL threads | MySQL qps | Buffer-pool reads | API pool waiters |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 94,942 | 158.2/s | 1,060 | 0 | 67 ms | 6 | 893 | 1,211 | 177 (2.5%) |
| 2 | 96,002 | 160.0/s | 0 | 0 | 49 ms | 6 | 903 | 4 | 4 (0.4%) |
| 3 | 96,002 | 160.0/s | 0 | 0 | 67 ms | 6 | 903 | 0 | 33 (1.1%) |

Compare the 1-CPU executions at the same rate: threads **26–33**, qps **775–852**
(falling), pool waiters **742–748**, p95 **8–10 s**. With 2 CPU, MySQL
concurrency stays at **6** in every execution, qps holds at ~900, and server p95
stays at **46–49 ms**. API CPU is unchanged (~2.1–2.35 of 4), so the improvement
is not API-side.

Run 1 is the only one that fell short of the offered rate (1.1% dropped) and it
is also the only one with meaningful buffer-pool disk reads (1,211) — it ran
immediately after the MySQL restart, on a cold cache. Runs 2 and 3 read 4 and 0
pages and sustained 160/s exactly. The shortfall is attributed to the restart,
not to 2 CPU being insufficient.

**Conclusion:** the 1-CPU MySQL was the binding constraint at 160/s. Doubling
MySQL CPU removes the congestion collapse while the API shape, connection pool
and buffer pool stay fixed. This is a lab result, not a production
recommendation.

## Probe tolerance at 200/s — symptom removed, throughput unchanged

Two 3-minute D runs at 200/s, MySQL CPU and buffer pool fixed; only the
liveness/readiness probe timeout changed.

| Probe timeout | Requests | Achieved | Dropped | Failed | Search p95 | MySQL threads | MySQL probe events | Restarts |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: |
| 1 s | 23,280 | 125.2/s | 12,722 | 0 | 19,952 ms | 24 | readiness 14:52:22, liveness 14:54:27 | 0 |
| 5 s | 22,498 | 121.5/s | 13,504 | 7.2% | 21,026 ms | 30 | **none** | 0 |

With 1 s probes, `mysqladmin ping` timed out during the overload even though
MySQL stayed alive. With 5 s probes the MySQL events disappear; only API
readiness/liveness events remain. Throughput does not improve — the run still
collapses at 200/s, and MySQL restarts are zero at both settings.

So the probe timeout is a **symptom-avoidance knob**: a longer timeout stops
endpoint flapping and the risk of a probe-triggered restart, but adds no
capacity. The API remains the failing side at 200/s, which matches the earlier
C result.

## Connection budget — blocked by the pinned image

The P2.2 matrix (B pool 10 vs 20, C pool 5 vs 10) could not be run against the
current lab image. The repository supports `DB_POOL_MAX` (added 2026-12-06,
`77d0b846`), but the pinned image predates it:

```
$ kubectl exec deploy/api -- grep DB_POOL_MAX config/database.options.js
NO_DB_POOL_MAX_IN_IMAGE
```

The pod environment carried `DB_POOL_MAX=20` and the ConfigMap was updated, but
`db_pool_connections_max` stayed at **10** after a forced rollout, and the image
hardcodes `max: 10` in `getPool()`. The comparison therefore needs a new pinned
API image containing the config seam, followed by a re-baseline of at least the
affected boundary rates. Recorded as a limitation, not a result.

### Unblocking attempt — the rebuilt image regressed

A new image was built from the current tree (`server/infra/Dockerfile`,
linux/amd64) and pinned:

```
docker.io/leducphuong/travelnest-api@sha256:f372e151d813dd8031cbc634f4e71d96e691b2b685d691a99bbd003063e68f60
```

Inside the pod, `DB_POOL_MAX` is read and `db_pool_connections_max` responds, so
the seam works. On that image, **pool 10 and pool 20 both failed at 160/s**
(≈118–138/s achieved, 31–35% failed, ~1,200 waiters in both), which is a valid
same-image negative: doubling the pool does not help B.

But the rebuilt image cannot be used for the comparison. C at 120/s, same
database, minutes apart:

| Image | Achieved | Failed | Server p95 | MySQL threads | Buffer-pool reads |
| --- | ---: | ---: | ---: | ---: | ---: |
| original `81b84b…` | **120.0/s** | **0%** | 48 ms | 4 | 13 |
| rebuilt `f372e1…` | 76.8/s | 17% | 10 s | 22 | 4,996 |

The rebuilt image drives every one of its twenty connections into MySQL and
causes ~5,000 disk reads where the original keeps four threads and thirteen
reads. That is a **capacity regression in master relative to the deployed
image**, not a pool effect — likely extra per-request query work (media/catalog
joins and analytics changes are candidates). Until it is isolated, the rebuilt
image must not be used for capacity claims, and the 2×2 connection matrix stays
open.

The database itself also outgrew the lab buffer pool (`room_inventory` 184 MB,
`bookings` 166 MB, analytics 156 MB; 128 MiB pool, 7.6% pages free), but the
old-image run above shows it can still serve 120/s with 13 reads. The buffer
pool is a second, smaller confounder.

### Regression root cause — synchronous analytics inserts

The deployed image records its source revision in its OCI labels:
**`a6f81f9c`** (built 2026-12-03). Diffing that exact commit against master
(`git diff a6f81f9c..HEAD -- server`) points at the analytics move into the
monolith:

- Deployed image: `saveSearchLog` **publishes an event** on the platform bus.
  The API does not insert an analytics row.
- Master: `saveSearchLog` calls `analyticsModule.recordSearchLog`, which
  **awaits `AnalyticsSearchLogs.bulkCreate([row])`** on every search. Hotel
  detail does the same with `AnalyticsHotelViewEvents.bulkCreate([row])`.

Search-hotels is 30% and hotel-detail 25% of the mix, so at 160/s that is about
**88 analytical inserts per second** into `analytics_search_logs` (156 MB) and
`analytics_hotel_view_events` (47 MB), against a 128 MiB buffer pool. That write
churn is what produced ~5,000 disk reads and 22 busy MySQL threads on the rebuilt
image; the deployed image, with four threads and 13 reads, never touches those
tables during a read run.

This also reinterprets the pool results: the pool was full because every
connection was waiting on a database flushing dirty analytics pages, not because
the pool was too small. Doubling it simply allowed more inserts to queue at
MySQL.

**Fix direction:** decouple analytics ingestion from the request path (queue the
event and batch-insert in the worker, which already owns the analytics purge
job). Until that lands, master is not capacity-equivalent to the deployed image,
and a larger buffer pool only masks the added write load.

**Ablation proof.** The rebuilt image was run at 120/s with the two analytics
tables switched to `BLACKHOLE` (inserts succeed, nothing is stored); nothing else
changed.

| Image | Analytics tables | Achieved | Failed | Server p95 | MySQL threads | Buffer reads |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| original | InnoDB | **120.0/s** | 0% | 48 ms | 4 | 13 |
| rebuilt | InnoDB | 76.8/s | 17% | 10 s | 22 | 4,996 |
| rebuilt | **BLACKHOLE** | **120.0/s** | **0%** | 48 ms | 5 | 210 |

Diverting only the analytics inserts restores the rebuilt image to the deployed
image's performance. The synchronous inserts are the regression; the read path
itself is unchanged. The tables were restored to InnoDB afterwards and reseeded
(50k search logs, hotel view events).

### Date window caveat

The harness defaults the stay window to `today+7..today+9`. The seed covers a
30-day span, so every run above landed inside seeded inventory, but the window
moves each day and a fixed date eventually becomes invalid (`checkIn must be in
the future`). The preflight helper now computes the same relative window; any
long-lived experiment set must be re-seeded as the window approaches the end of
the seeded range.

### Schema drift fixed

The new image exposed missing migrations: `images.processing_profile` (trending
returned 500) and `payouts.attempt_count` (worker payout job failed). Both were
applied with `sequelize-cli db:migrate`; trending is 200 and the worker errors
stopped. Two catalog-owner data migrations remain pending because their expected
owner account does not exist in the lab DB; they do not affect the read path.

### A note on applying the MySQL experiment

The child Applications are generated by an ApplicationSet, so patching
`travelnest-mysql` to point at `deploy/k8s/infra/mysql/overlays/vm-experiment`
is reverted within seconds and a hand-patched StatefulSet is self-healed
mid-run. The CPU experiment therefore changes the shared
`deploy/k8s/infra/mysql/overlays/local` overlay temporarily and reverts it after
the block. The `vm-experiment` overlay is kept for a future environment where
the ApplicationSet can select it.

## D at 160/s — a clean pass on a quiet host

Run `capacity-p2-mysql-diag-20261208T033022Z` (D, 4 × 1 CPU, 3 minutes):

| Requests | Throughput | Dropped | Failed | Search p95 | Server p95 | API CPU | Pool waiting max |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 28,801 | 159.97/s | 0 | 0 | 59 ms | 47 ms | 2.14 / 4 cores | 4 (1% of samples) |

So D at 160/s was **mixed across three observations** before the confirmation:
failed once after a long ladder (10 s p95, 1,021 waiters), passed once
mid-ladder, and passed cleanly here. The 10-minute confirmation above shows both
outcomes are real — 160/s is bistable, not merely noisy.

## Invalid “A” run (excluded)

Run `capacity-p2-discovery-20261208T015708Z` was started after patching the
Deployment directly while Argo self-heal was still active. Argo reverted it to
4 replicas, so its manifest says A/1 replica but the observed environment and
metrics show 4. It is **excluded** from variant comparisons. It does show a
second 4-replica 160/s pass (28,802 requests, 0 dropped, server p95 46.5 ms,
pool waiting 0), which means D at 160/s is mixed and needs confirmation, not a
single-run boundary.

## Pool matrix at 120/s (fixed image)

The 160/s matrix was environment-limited: every cell collapsed regardless of
pool, so it could not compare pools. The matrix was repeated at the sustainable
rate on the rebuilt image with batched analytics (MySQL 2 CPU / 512 MiB):

| Cell | Runs | Result | Achieved | Dropped | Search p95 |
| --- | ---: | --- | ---: | ---: | ---: |
| C pool 10 (2 pods × 10) | 1 | pass | 119.98/s | 0 | 74 ms |
| C pool 5 (2 pods × 5) | 2 | pass / inconclusive | 119.99/s | 0 / 6 | 50–58 ms |
| B pool 10 (1 pod × 10) | 1 | fail | 119.86/s | 77 | 620 ms |
| B pool 20 (1 pod × 20) | 1 | fail | 115.36/s | 2,774 | 180 ms |

B pool 10 missed `trending-destinations p95 < 1000` (1,840 ms) and the strict
dropped rule; B pool 20 missed on failed checks (1.74%) and dropped iterations.
C was stable with either pool size.

**Conclusion:** the per-pod connection budget is not the lever at a sustainable
rate. Two pods with five connections each match two pods with ten, and one pod
fails with both ten and twenty. The single event loop is the constraint, which is
the plan's warning about attributing an event-loop bottleneck to the pool.

## Pending

- **Isolate the rebuilt-image regression.** At 120/s the original image serves
  120/s with 4 MySQL threads and 13 reads; the rebuilt image serves 77/s with 22
  threads and 4,996 reads. Compare the query counts and media/catalog changes
  between the deployed digest and master before any further capacity work on a
  rebuilt image.
- Re-run the connection-budget matrix on an image that is both pool-capable and
  free of that regression (for example a build at the `DB_POOL_MAX` commit
  `77d0b846`, or after fixing master).
- Re-seal the lab base with mailpit, current migrations, and a larger buffer
  pool (the DB now exceeds 128 MiB of hot pages).
- Fresh-overlay repeats of C at 180/s to decide whether the single miss is a
  cliff or variance.
- Do not present these numbers as production capacity: no prod run has been
  made, and the VM is a single host with shared P-cores.
