# Local P7 fault, spike and soak mechanics

**Date** 2026-12-08 · **Commit** `eaf4e91b` (dirty due an unrelated uncommitted harness file)

## Questions

1. Does an API interruption under load recover to a declared latency/throughput
   envelope, with the failure interval visible in client and server telemetry?
2. Does a bounded peak above the normal rate stay correct and recover?
3. Does a short sustained load stay stable while API/MySQL/Redis telemetry is
   collected?

These are local mechanics checks. The soak is **10 minutes**, not the plan's
two-hour endurance run; do not present it as endurance evidence.

## Environment

| Field | Value |
| --- | --- |
| API | second local process on `:3204`, main seeded dev DB, metrics `:9470` |
| Worker | not part of the read-only runs; worker/provider interruption is covered by P5 |
| Telemetry | `local-telemetry-collector.sh`, 2 s: API `/metrics`, MySQL status, Redis INFO |
| Dataset | fixed Hanoi, stay 2026-12-10→12 |
| Target | `http://localhost:3204`, local |

## API interruption

| Field | Value |
| --- | --- |
| Run | `p7-api-recovery2` |
| Profile | recovery, 10 req/s, 4 minutes |
| Fault | killed and restarted the API; actual gap 23:44:31.858→23:44:35.513 (3.7 s) |
| Requests | 2,402 completed, 0 dropped, failure rate 1.33%, check rate 98.67% |
| Outage impact | 34 failed checks across all endpoints during the restart gap |
| Server evidence | API observed (70 intervals), MySQL observed, Redis observed |
| Recovery envelope | ≥80% baseline RPS and ≤2× baseline p95, 3 consecutive 60 s windows |
| Baseline | 10.0 req/s, p95 45.9 ms |
| Recovery | **recovered**, 3 clean windows, 120.3 s after fault end |
| Verdict | performance FAIL (the intentional restart crossed error thresholds), evidence PASS |

The 120 s recovery time is a consequence of the three-consecutive-window
definition: the 60 s window containing the 3.7 s outage fails, then the next
three windows pass. The service itself was back at baseline traffic within one
scrape interval.

## Spike

| Field | Value |
| --- | --- |
| Run | `p7-spike` |
| Shape | 15/s normal → 30/s peak (20 s ramp, 30 s hold, 20 s down, 60 s recovery) |
| Requests | 3,000 at 19.8/s mean, 0 dropped, 0 failed, 0 throttled |
| Peak steady window | 30.0/s mean, p95 46 ms |
| Verdict | performance **PASS**, evidence **PASS**, environment inconclusive (no capture) |

## Short soak

| Field | Value |
| --- | --- |
| Run | `p7-soak-short` |
| Shape | steady 15 req/s for 10 minutes |
| Requests | 9,002 completed, 0 dropped, 0 failed, 0 throttled |
| Steady window | 513 s, 235 API intervals |
| Throughput | mean 15.00 req/s, min 14.56, max 15.56, CV **1.4%** |
| Search p95 | 36.2 ms; API-interval p95 45.8 ms, trend **flat** (−0.008 ms/min) |
| API resources | 0.20 CPU cores mean, event-loop p99 max 18 ms, pool 8/10 max, waiting **0** |
| MySQL | threads running ≤4, connected ≤10, slow queries 0, lock waits 0, buffer-pool hit 99.99995%, 0 restarts, ~101 qps |
| Redis | used memory ≤22.5 MB, connected ≤8, evictions 0, blocked 0 |
| Verdict | performance **PASS**, evidence **PASS**, environment inconclusive (no capture) |

No latency drift, no pool queueing, no lock waits and no restarts over the
10 minutes. This is a plumbing/stability check, not endurance evidence.

## Limits

- One local API process, one machine, shared MySQL/Redis; not a cluster or
  production result.
- No environment capture, so the overall verdict is inconclusive even when
  performance/evidence pass.
- Worker/container/node telemetry was absent in the read-only runs.
- The 10-minute soak cannot establish memory/GC endurance or multi-hour backlog
  stability.
- P5 already covers worker pause/restart and provider decline/lost-response at
  the financial path level; this report does not repeat them.
