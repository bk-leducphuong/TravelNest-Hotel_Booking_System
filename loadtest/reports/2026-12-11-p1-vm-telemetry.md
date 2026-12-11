# P1 — VM capacity run with worker, database and generator telemetry

**Date** 2026-12-11 · **Run** `p1-vm-telemetry-20261211` · **Scope** evidence
capture on the KVM/k3s lab, not a new capacity claim

## Question

Can a full VM capacity run capture API pods, the worker, MySQL, Redis,
containers, pods and the generator, keep per-source missing data explicit, and
show the same slowdown at every layer?

## Environment

| Field | Value |
| --- | --- |
| API | 4 pods × 1 CPU, digest `sha256:59571a6b…` (queued analytics image) |
| Worker | 1 pod, tag `analytics-queue-20261210` |
| MySQL | 2 CPU / 512 MiB buffer pool / 3 GiB limit, 5 s probes |
| Workload | browsing soak, 120 requests/s for 10 minutes |
| Generator | separate host, cpuset `12-19`, sampled every 2 s |
| Collection | API scraper + `vm-telemetry-collector.sh` every 5 s; combined artifact `telemetry/summary.json` |

## Result

The run was **incident-contaminated** by the known analytics-write contention,
not a clean capacity result.

| Layer | Observed |
| --- | --- |
| Client | 84.90 requests/s achieved, **20,890 dropped iterations**, 1.825 % failed checks, search p95 **5,660 ms** |
| API (4 pods) | 50,115 requests, 0 server errors, p95 **5,953 ms**, p99 10,000 ms, event-loop p99 116 ms |
| API pool | max waiting **1,018**, acquisition p95 **1,994 ms**, 1,411 acquisition errors, limit 10 per pod |
| MySQL | 100 samples, threads running 34 / connected 52, **76 slow queries**, qps 550.7, buffer hit 100 %, **0 restarts** |
| Worker | 100 samples, 0.03 CPU cores, event-loop p99 13.7 ms, pool waiting 0; queues **failed 576**, completed 5,348, waiting 1, active 3, delayed 12 |
| Containers | 13 pods, worst CPU 2,006 m |
| Pods | 13 observed, **no restarts in the run window** (worst cumulative restart count 10) |
| Generator | 198 samples, CPU 45.1 %, RSS 438 MB, host load1 13.09 |
| Node | **unavailable** — `no node samples` (recorded, not zero) |

Verdicts: **evidence pass**, performance fail on the k6 thresholds, environment
inconclusive (the environment capture did not include the generator). Overall
fail because performance failed; the failure is retained rather than excluded.

The API and database layers show why the client failed: 1,018 pool waiters and
~2 s acquisition p95 at the API, 76 MySQL slow queries, while the worker queue
accumulated 576 failed jobs. This is the same shared-MySQL contention described
in the two-hour soak report; batching analytics moved the writes off the request
path but did not remove the database contention.

## What the capture proves

- The VM pipeline now records API, worker, MySQL, Redis, containers, pods and
  generator in one run, with a source that could not be sampled (`node`) named
  as unavailable instead of reported as zero.
- A slowdown is visible at every layer: client p95 5.66 s, API p95 5.95 s and
  pool saturation, MySQL slow queries, worker failed queue depth, and generator
  load.
- The run is correctly classified as incident-contaminated; the two-hour soak
  report remains the capacity conclusion, not this 10-minute window.

## Evidence

- Host artifacts: `~/tn-loadtest-d0aa/loadtest/results/p1-vm-telemetry-20261211/`
  (`summary.json`, `environment.json`, `telemetry/summary.json`,
  `telemetry-summary.md`, `telemetry-vm-api.jsonl`, `telemetry-vm-all.jsonl`,
  `generator.jsonl`; gitignored).
- `telemetry/summary.json` is authoritative for per-source status; the Markdown
  re-summary includes `generator.jsonl` after the 2026-12-11 script fix.
- Reproduce with `loadtest/lab/run-soak.sh`; it refuses a shape mismatch or a
  non-ready worker before starting.
