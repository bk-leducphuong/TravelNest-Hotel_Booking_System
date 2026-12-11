# TravelNest load-test results — one page

**Updated** 2026-12-12 · **Scope** lab results only. Production capacity has **not** been run.

The lab demonstrates **120 requests/s** of anonymous browsing as a stable rate.
**160/s is not durable.** Hold expiry, refunds, payouts and a mixed
browsing + holds + refunds workload all keep their business invariants; one real
cancellation deadlock was found and fixed. The remaining risk is **sustained
traffic above ~100/s when analytics writes share the same MySQL instance**.

## The eight facts that matter

| # | Fact |
| --- | --- |
| 1 | Stable browsing rate on the VM: **120/s**. Two pods × 1 CPU passed cleanly; one pod × 2 CPU was marginal. |
| 2 | **160/s is not durable** (138–147/s achieved, 8–13 % dropped) regardless of connection pool size. |
| 3 | The **API pool size is not the lever**; the single API process is. |
| 4 | On the isolated local stack, hold expiry released **100/100, 500/500 and 1,000/1,000** holds. Scan limit 250 cut the 1,000-hold drain from **272 s to 97 s**. |
| 5 | On the isolated local stack, a worker restart and three competing scans did **not** lose or double-release inventory. |
| 6 | On isolated stacks, refunds pass the required cases; an **8-way cancellation deadlock** was fixed with a bounded transaction retry and now passes standalone and mixed. |
| 7 | Payouts (**component benchmark**): **8/8 cases** pass; **9 paid payouts map to 9 provider transfers** with balanced ledgers. |
| 8 | Mixed local run: **40/s browsing + 200 holds + 8 paid cancellations/refunds** all pass. Browsing p95 **40.3 ms** vs **39.9 ms** control. |

## What we can say

- On the lab, 120/s browsing is repeatable; 160/s is not.
- The MySQL liveness probe and analytics writes were the destructive failure
  modes, not the API pool.
- Hold expiry, refunds and payouts are correct under the tested cohorts,
  concurrency and restarts.
- The telemetry pipeline captures API, worker, MySQL, Redis, containers, pods
  and generator, and names missing sources instead of reporting zero.

## What we cannot say

- **Production capacity is unknown.** No production load was run; the approval
  block in `loadtest/reports/2026-12-10-production-capacity-plan.md` is blank.
- **Sustained >100/s with analytics writes is unproven.** The mitigation soak
  removed restarts but still showed 96/s, 25 % dropped and 590 slow queries.
- P6 is a **component benchmark** (services, not admin HTTP or the scheduler).
- P3 verifies real Stripe **test-mode** request shapes and idempotency; it is
  not a Stripe benchmark and does not test a real Connect transfer.
- The 10-minute VM telemetry run is **evidence pass / performance fail**:
  84.9/s, 20,890 dropped, p95 5.66 s. It is incident-contaminated and is not a
  capacity result.

## Evidence map

| Question | Report | Key run |
| --- | --- | --- |
| Can we capture every layer? | `2026-12-11-p1-vm-telemetry.md` | `p1-vm-telemetry-20261211` |
| What is the browsing boundary? | `2026-12-08-p2-vm-discovery.md` | A–D + 120/s pool matrix |
| Do holds drain and recover? | `2026-12-11-p4-worker-recovery.md` | `p4-burst-*`, `p4-restart-500`, `p4-competing-500` |
| Do refunds stay correct? | `2026-12-07-local-financial-path.md`, `2026-12-11-p7-mixed-workload.md` | `p7-refund-8vus`, `p7-mixed-financial5` |
| Do payouts reconcile? | `2026-12-11-p6-payout-suite.md` | `p6-cases` |
| Does mixed load keep correctness? | `2026-12-11-p7-mixed-workload.md` | `p7-mixed-financial5` |
| Does real Stripe accept the shapes? | `2026-12-11-p3-stripe-test-mode.md` | `stripe-test-mode-20261211` |
| What remains open? | `2026-12-11-program-completion.md` | 12/12 checklist + residual risks |

Architecture and component diagrams: [`docs/diagrams/loadtest/`](docs/diagrams/loadtest/README.md).

## Verify a number

```bash
# A hold run: performance + correctness
jq '{achieved,latencyMs,drainSeconds,verdict}' loadtest/results/p4-burst-1000/summary.json
jq '{ok,checks:[.checks[]|select(.ok==false)]}' loadtest/results/p4-burst-1000/verification.json

# The mixed run: parent + children
cat loadtest/results/p7-mixed-financial5/mixed.json
jq '{achieved,latencyMs}' loadtest/results/p7-mixed-financial5/browsing/*/summary.json

# Payout cases: which case failed?
jq -r '.cases[]|[.case,.ok]|@tsv' loadtest/results/p6-cases/summary.json
```

Raw runs are gitignored under `loadtest/results/`. The VM run lives on the lab
host at `~/tn-loadtest-d0aa/loadtest/results/p1-vm-telemetry-20261211/`.

## Still open

1. Production capacity run — requires the signed approval block.
2. Isolate analytics storage (or use partition-drop retention) before quoting
   sustained >100/s with writes.
3. Optional refinements: fresh-overlay P2 rotation, an increasing-rate P5 sweep,
   deeper P4 concurrency profiling, and a real Stripe test-mode Connect transfer.

## Interactive view

The same evidence is available as a read-only static dashboard:

```bash
make loadtest-dashboard
# http://127.0.0.1:4173/
```

The served dataset is committed. After new runs, refresh it with
`make loadtest-dashboard-build`; the builder reads the local run artifacts and
the curated P2/P1 VM report data. It does not run tests. See
`loadtest/dashboard/README.md` for the data sources, refresh steps and design
rules.
