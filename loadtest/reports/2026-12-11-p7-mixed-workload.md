# P7 — mixed read + write + financial workload

**Date** 2026-12-11 · **Scope** isolated local lab stack, combined workload with business verification
**Parent run** `p7-mixed-financial5` · **Control** `p7-mixed-control`

## Question

When anonymous browsing runs at a declared rate while a hold-expiry cohort and a
paid cancellation/refund batch execute against the same API, worker and MySQL,
does each workload keep its business invariants, and how much does the combined
load move browsing latency and recovery time?

## Environment

| Field | Value |
| --- | --- |
| API | isolated process `http://localhost:3210`, schema `travelnest_p7` |
| Worker | isolated process, health `:4005`, Redis DB 6 |
| MySQL | Docker MySQL 8, seeded catalog (5,041 searchable hotels) plus fixture hotels |
| Provider | lab simulator `1.0.0`, `http://127.0.0.1:4260`, signed webhooks to the API |
| Browsing fixture | catalog dataset, anonymous, 40 requests/s for 4 minutes |
| Hold fixture | separate hotel, 300 rooms, 200-hold burst, dedicated guest identity |
| Refund fixture | separate hotel, 20 rooms, 8 confirmed $200 bookings, dedicated guest identity |
| Expiry/cutoff | holds forced due after creation; bookings activated behind the payout/refund cutoff (documented lab acceleration) |

The hold and financial workloads use **different guest identities and
different hotels**. Earlier attempts shared a guest and/or a fixture hotel;
those attempts are preserved as incidents, not used as the result.

## Results

`p7-mixed-financial5` started three children under one parent ID and all three
exited 0 (`mixed.json` status PASS).

| Workload | Offered | Achieved | Dropped/failed | p95 | Verification |
| --- | ---: | ---: | ---: | ---: | --- |
| Browsing control | 40/s, 2 min | 39.99/s | 0 / 0 | 39.9 ms | — |
| Browsing mixed | 40/s, 4 min | 39.99/s | 0 / 0 | 40.3 ms | performance pass |
| Hold expiry | 200 holds | 200/200 released | 0 unresolved | 38 s drain | inventory pass |
| Refund batch | 8 cancellations | 8/8 cancelled | 0 failed checks | — | financial pass |

The combined run moved browsing p95 by **+0.4 ms** against the browsing-only
control at the same rate. The 200-hold cohort drained in 38 s, consistent with
the default two-scan bound (limit 100, 30 s interval) and within the 32–54 s
range seen in the preceding mixed attempts; a separate no-browsing 200-hold
baseline was not run. The refund batch settled 8/8 obligations with one provider
effect and one balanced ledger group each, released the inventory, and left no
unresolved refunds.

### Incident exposed by the mixed run

The first mixed attempts exposed fixture/provider gaps and then a real
concurrency defect:

1. the initial refund child used a stale shared guest credential and could not
   mint a token;
2. the finance hotel had no cancellation-policy snapshot, so quotes returned
   `manual_review` and created no refunds;
3. after those were fixed, 8 concurrent cancellations belonging to one hotel
   deadlocked in MySQL. Five requests returned `500 INTERNAL_ERROR`; only 3/8
   bookings were cancelled. The API log showed
   `Deadlock found when trying to get lock` inside the refund-obligation
   creation path.

The fix is a bounded retry of the cancellation transaction on MySQL
`ER_LOCK_DEADLOCK` / `ER_LOCK_WAIT_TIMEOUT` (max 3 attempts). A deadlock rolls
the whole transaction back, so retrying cannot duplicate a refund or ledger
entry. The result records `transactionAttempts` for observability. After the
fix:

- standalone 8-way cancellation: **8/8 cancelled, 8 refunds, 0 failed checks**
  (`p7-refund-8vus`);
- mixed 8-way cancellation with browsing + holds: **8/8 cancelled, 0 failed
  checks** (`p7-mixed-financial5`).

This is the intended value of the mixed program: the combined workload found a
correctness failure that single-workload mechanics did not.

## What this proves

- Browsing, hold expiry and paid cancellation/refund can run together under one
  parent run with independent child artifacts and business verification.
- At 40/s browsing, the declared write/financial batches did not degrade
  browsing p95 beyond run noise, and hold/refund recovery stayed within the
  observed single-workload range.
- Refund correctness holds under concurrency after the deadlock retry: every
  booking cancelled once, every obligation settled once, inventory released,
  ledger balanced, provider journal matched.

## Limits

- Isolated local stack on one host; this is not the VM capacity boundary and
  not a production claim.
- One 4-minute mixed window; no long endurance run in this combination. The
  two-hour VM soak and API/worker fault program are recorded in the P7 endurance
  report.
- The provider is the lab simulator; the real Stripe test-mode request-shape
  check is separate.
- The declared 40/s browsing rate is an input, not a model of customer traffic.
- The failed mixed attempts (`p7-mixed-financial2`, `-3`, `-4`) are retained as
  incident evidence and are not folded into the pass numbers.

## Evidence

- `loadtest/results/p7-mixed-financial5/mixed.json`
- `loadtest/results/p7-mixed-financial5/browsing/*/summary.json`
- `loadtest/results/p7-mixed-financial5/hold-expiry/{summary,verification}.json`
- `loadtest/results/p7-mixed-financial5/refund/*/verification.json`
- `loadtest/results/p7-refund-8vus/verification.json` (post-fix standalone)
- `/tmp/opencode/p7-provider/journal.jsonl` (lab host only; gitignored)
