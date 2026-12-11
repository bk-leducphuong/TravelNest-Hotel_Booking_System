# P4 — hold-expiry backlog, drain, restart and competing scans

**Date** 2026-12-11 · **Scope** isolated local lab stack, worker recovery behavior
**Suite** `run-hold-expiry.mjs`, `trigger-hold-scan.mjs`, `run-mixed.mjs`

## Question

When holds become due in controlled cohorts, does the real BullMQ
`holdExpiry` scanner release every hold exactly once, how long does the backlog
take to drain, does a worker restart lose or duplicate work, do competing scans
stay correct, and does the same cohort change browsing behavior?

## Environment

| Field | Value |
| --- | --- |
| API | isolated local process, `http://localhost:3200`, schema `travelnest_p4` |
| Worker | isolated process, health `:4003`; Redis DB 4; default scan limit 100, interval 30 s, concurrency 2 |
| MySQL | Docker MySQL 8 on `localhost:3306`; separate schema, seeded catalog for browsing |
| Fixture | `p4-hold-1000`, one hotel / one room type, 1,000 rooms, stay 2026-12-13→15, two verified Keycloak guests |
| Expiry | `expires_at` moved one second into the past after creation (documented lab acceleration) |
| Measurement | completion = a distinct hold with `status=expired` and `released_at`; a completed scan with zero released holds is not completion |

All runs forced expiry, then polled MySQL until every created hold was released
or the deadline expired. `verification.json` also checks distinct hold records,
`held_rooms + booked_rooms <= total_rooms`, and `held_rooms = 0` after release.

## Results

| Run | Shape | Released | p95 due→release | Drain | Unresolved | Verdict |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| `p4-burst-100` | burst 100 | 100/100 | 11 s | 11 s | 0 | pass |
| `p4-burst-500` | burst 500 | 500/500 | 132 s | 132 s | 0 | pass |
| `p4-burst-1000` | burst 1,000 | 1,000/1,000 | 272 s | 272 s | 0 | pass |
| `p4-restart-500` | burst 500 + worker restart | 500/500 | 126 s | 126 s | 0 | pass |
| `p4-competing-500` | burst 500 + 3 competing scans, 2 workers | 500/500 | 111 s | 111 s | 0 | pass |
| `p4-burst-1000-limit250` | burst 1,000, scan limit 250 | 1,000/1,000 | 97 s | 97 s | 0 | pass |

The default scan limit (100) and 30 s interval explain the shape: 500 holds
need roughly five scans and 1,000 need roughly ten. With the limit raised to
250, the 1,000-hold drain fell from **272 s to 97 s** with the same worker and
database — the scan batch size, not worker CPU, is the bound at these cohort
sizes.

### Worker restart

`p4-restart-500` started after the due cohort was forced, ran
`/tmp/.../p4-worker-restart.sh` as an explicit `--fault-command` (the only worker
was stopped, restarted and health-checked in 2.6 s), and then resumed polling.
`faults.json` records the action, target, start/end and `outcome=observed`.
All 500 holds still released exactly once; no hold was lost and the inventory
returned to zero. The driver fails the run if the fault command itself fails, so
an unexercised restart cannot be reported as a pass.

### Competing scans

Two worker processes consumed the same `holdExpiry` queue while
`trigger-hold-scan.mjs` added three real `scan-expired-holds` jobs. The normal
30 s repeatable scanner was also active. All 500 holds released once, the
inventory checks passed, and no duplicate release effect appeared. This is a
correctness result, not a throughput result: the queue serializes a single scan
job at a time even with two workers.

### Mixed interference

`p4-mixed-500` ran anonymous browsing at **40 requests/s for 3 minutes**
alongside a 500-hold burst through `run-mixed.mjs`.

| Workload | Offered | Achieved | Dropped/failed | p95 |
| --- | ---: | ---: | ---: | ---: |
| Browsing control (`p4-mixed-control`) | 40/s | 39.98/s | 0 / 0 | 41.5 ms |
| Browsing mixed | 40/s | 39.99/s | 0 / 0 | 41.8 ms |
| Hold expiry mixed | 500 holds | 500 released | 0 unresolved | 132 s |

At this declared rate the write cohort did not measurably move browsing p95
(+0.3 ms, within run noise), and the hold drain matched the no-browsing 500
cohort (132 s). This does **not** show that writes never interfere; the rate is
deliberately below the VM capacity boundary, and the local stack is not the VM.

## Evidence and limits

- Raw artifacts: `loadtest/results/<run-id>/` (`summary.json`,
  `analysis.json`, `verification.json`, `console.log`, `faults.json` for the
  restart run). Results are gitignored.
- The worker scan interval, limit and concurrency are production defaults; the
  only lab adjustment is forcing `expires_at` rather than waiting 15 minutes.
- The scan-limit comparison changes one worker setting at a time; per-worker
  concurrency was not varied.
- The local API/worker share one host with MySQL; this is a correctness and
  drain measurement, not a capacity boundary.
- Worker/API/MySQL telemetry was not attached to these local runs; the VM
  capacity run carries the P1 telemetry evidence.

## Conclusion

Hold expiry drains known cohorts completely, survives a worker restart and
competing scans without lost or double-released inventory, and remains correct
under a declared browsing load. The scan batch size is the practical drain-rate
lever: 250 cuts a 1,000-hold drain from 272 s to 97 s. The next worker
experiment, if needed, is concurrency/scan-limit profiling with the same harness,
not a larger blind burst.
