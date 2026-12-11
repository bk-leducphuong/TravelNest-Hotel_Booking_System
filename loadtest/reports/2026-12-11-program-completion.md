# Load-testing program completion — 2026-12-11

**One-page summary:** [`../../RESULTS.md`](../../RESULTS.md)

**Status** all 12 checklist items in
`.local/load-testing-program-improvement-plan.md` now have executed evidence.
Production capacity execution is still **outside this pass** and blocked on the
approval block in
[`2026-12-10-production-capacity-plan.md`](./2026-12-10-production-capacity-plan.md).

**Branches** `master` `67612ee2`, `develop` `a6ba3a2e`.

## What this pass added

| Area | Delivered evidence |
| --- | --- |
| P1 | VM run `p1-vm-telemetry-20261211` captured API pods, worker queues/event loop/pool, MySQL, Redis, containers, pods and generator; `node` is explicitly unavailable. The run is incident-contaminated (84.9/s, 20,890 dropped, p95 5.66 s) so its evidence verdict passes but it is not a capacity claim (`2026-12-11-p1-vm-telemetry.md`). |
| P3 | Real Stripe **test mode**: $1.00 PaymentIntent, idempotent create replay, refund, idempotent refund replay, retrieval and webhook signature/tamper checks (`2026-12-11-p3-stripe-test-mode.md`). |
| P4 | 100/500/1,000-hold cohorts, a worker restart during drain, competing scans from two workers, mixed browsing + holds, and a scan-limit 100 vs 250 comparison (`2026-12-11-p4-worker-recovery.md`). |
| P6 | Multi-hotel batch generation, overlapping generation, same-payout race, accepted-then-lost response, restart after claim in a fresh process, duplicate transfer events, balance contention and a concurrent refund obligation (`2026-12-11-p6-payout-suite.md`). |
| P7 | Browsing + 200 holds + 8 paid cancellations/refunds under one parent run with independent verification of all three children (`2026-12-11-p7-mixed-workload.md`). |
| Fix | The mixed run exposed a MySQL deadlock in concurrent cancellations. `cancelBooking` now retries a rolled-back transaction on `ER_LOCK_DEADLOCK` / `ER_LOCK_WAIT_TIMEOUT` (max 3) and reports `transactionAttempts`; 8/8 cancellations pass standalone and mixed. |
| Harness | New `trigger-hold-scan.mjs`, `run-payout-cases.mjs`, `prepare-payout-batch-fixtures.mjs`, `check-stripe-test-mode.mjs`, `lab/run-soak.sh`; `run-mixed` passes MySQL/token/deadline/fault flags; payout fixtures accept `netAmount`; payout verification accepts an explicitly declared `expectedPending` reserve. |

## Phase status

| Phase | Implementation | Executed evidence | Residual |
| --- | ---: | ---: | --- |
| P0 audit | 100% | 100% | historical audit preserved |
| P1 telemetry/verdicts | 100% | 95% | VM run is a 10-minute evidence capture, not a new capacity claim; the local pipeline marks its missing host/container sources explicitly |
| P2 scaling/MySQL | 95% | 90% | A–D + 120/s pool matrix + two-hour soaks; optional fresh-overlay rotation and exact 2×2 boundary repeats remain refinements |
| P3 fixtures/provider | 100% | 100% | real test mode covers payment/refund; real Connect transfer remains simulator-only |
| P4 worker | 100% | 95% | concurrency/scan-limit profiling beyond 100 vs 250 is optional |
| P5 refunds | 100% | 90% | required cases + 8-way concurrency; an increasing-rate volume sweep is optional |
| P6 payouts | 100% | 95% | component suite; admin HTTP/scheduler latency not claimed |
| P7 endurance/faults | 100% | 90% | mixed financial run + prior 2 h soak/API fault/spike; sustained >100/s with analytics writes still needs storage isolation |
| P8 reports/rollout | 100% | 90% | reports, runbook, Make targets and regression schedule updated; production plan unsigned |

## Checklist (12/12)

| Item | Evidence |
| --- | --- |
| Historical scope and threshold discrepancy audited | `2026-12-06-coverage-and-audit.md` (historical, preserved) |
| Shared rates, controlled factors and three-run confirmation | `2026-12-08-p2-vm-discovery.md`; experiments under `loadtest/experiments/` |
| Telemetry captures API, workers, DB and generator with missing-data status | VM `p1-vm-telemetry-20261211` (`2026-12-11-p1-vm-telemetry.md`); local `p1-local-telemetry`; each source is `observed` or `unavailable` with a reason |
| MySQL restart investigated; tuning isolated | `2026-12-08-p2-vm-discovery.md`; `2026-12-10-p7-endurance-soak.md` |
| Fixture/provider supports independent API/worker | `loadtest/provider-sim/`; P5/P6/P7 isolated schemas and Redis DBs |
| Hold-expiry backlog/drain/restart | `2026-12-11-p4-worker-recovery.md` (100/500/1,000, restart, competing, mixed) |
| Refund cases reconcile inventory/provider/ledger | `2026-12-07-local-financial-path.md`; `2026-12-11-p7-mixed-workload.md` (8-way post-fix) |
| Payout cases reconcile allocation/balances/transfer/settlement | `2026-12-11-p6-payout-suite.md` |
| Mixed workload exposes interference without losing verification | `2026-12-11-p7-mixed-workload.md`; all children exit 0 and verify |
| Meaningful soak, spike and fault recovery | `2026-12-08-p7-local-fault-soak.md`; `2026-12-10-p7-endurance-soak.md`; P4 restart |
| Reports distinguish lower bounds, non-passing rates, incidents, hypotheses | P2/P7 reports keep failed attempts and thresholds; the mixed incident is retained |
| Harness compatible; examples/runbook updated | `loadtest/tests/*` (192 pass, 2 skipped); `RUNBOOK.md`, Make targets, lab README |

## Verification

- `yarn workspace @travelnest/server test:unit`: **1,120 passed**, 2 skipped.
- `node --test loadtest/tests/*.test.mjs`: **192 passed**, 2 skipped.
- P6: 8/8 cases pass; 9 paid payouts map to 9 transfer effects, 0 failed
  checks, 0 unresolved.
- P7 mixed: browsing 39.99/s with 0 dropped/0 failed, 200/200 holds released,
  8/8 refunds settled, 0 failed checks.
- P3: 9/9 Stripe test-mode checks pass (`pi_3UlL…`, `re_3UlL…` test objects).
- P1 VM: API (4 pods), worker, MySQL, Redis, containers, pods and generator
  observed; `node` unavailable with a reason. Evidence verdict **pass**;
  performance **fail** on the incident-contaminated 84.9/s window, retained as
  a finding and not used as a capacity result.

## Remaining, explicitly outside this completion

1. **Production capacity run** — the plan requires the user's approval; the
   approval block is blank and no production load was run.
2. **Sustained >100/s with analytics writes** — the two-hour soak showed the
   analytics writes still contend with the read path in one MySQL instance.
   Isolate analytics storage or switch retention to partition-drop before
   quoting sustained capacity.
3. Optional P2 fresh-overlay rotation, P5 increasing-rate sweep, P4
   concurrency/scan-limit profiling, and a real test-mode Connect transfer.

## Commits and artifacts

- `master` `67612ee2` — P3–P7 suites, worker telemetry capture, deadlock retry,
  P1 VM telemetry and the final completion report.
- `develop` `a6ba3a2e` — merge of the same work.
- Reports: `2026-12-11-p3-stripe-test-mode.md`, `-p4-worker-recovery.md`,
  `-p6-payout-suite.md`, `-p7-mixed-workload.md`.
- Raw runs are gitignored under `loadtest/results/`; the committed reports cite
  the run IDs (`p4-burst-*`, `p4-restart-500`, `p4-competing-500`,
  `p6-cases`, `p7-mixed-financial5`, `p7-refund-8vus`,
  `p1-vm-telemetry-20261211`).
