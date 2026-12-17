# P10 fresh-candidate cancellation and mixed workload

Updated 2026-12-16 from local P10 artifacts and the operator's rerun notes. Runs took place on 2026-12-15 UTC. This is isolated local evidence, separate from VM capacity and production.

## Latest clean rerun · p10-mixed-15m-c · PASS

The fresh candidate passed standalone eight-way cancellation and the complete clean mixed workload. All three mixed children exited 0 and `mixed.json` records `ok: true`.

| Child | Clean result |
| --- | --- |
| Browsing, 40/s × 15 minutes | 36,001 requests, 39.969/s, 0 drops, 0% failures, 100% checks; all latency thresholds pass |
| Hold expiry | 200 created/released, 0 unresolved, 33 s drain; 6/6 checks |
| Eight-way refund | 8/8 cancelled, 8 refunds/provider effects, balanced ledger and released inventory; 111 checks, 0 failures |

Clean browsing p95 values from local artifacts: search 104.3 ms, detail 84.3 ms, rooms 23.6 ms, availability 11.9 ms, trending 8.0 ms. Standalone `p10-refund-8way` also passed 111 verification checks with zero failures, failed requests or drops.

The operator reports a quiet host, a fresh 20-room financial fixture with eight newly paid $200 bookings, a new 300-room hold fixture, zero API errors in the window and all monitored queues drained to zero. The same image's clean pass supports host contention as the explanation for the earlier loaded-host runs; the reported competing processes included Chrome/ChatGPT and a stray grep. The isolated stack and simulator are stopped.

Earlier `p10-mixed-15m` and `p10-mixed-15m-b` remain failed parents, with browsing inconclusive on 22 and 45 dropped iterations respectively. Their refund and hold legs passed. The clean pass does not overwrite these records or the original P9 deadlock failure.

The cancellation and mixed rerun evidence requested for this candidate now passes. This one local 40/s, 15-minute pass does not change VM endurance: 90/s remains provisional, with only 1/3 two-hour soaks meeting zero-drop. The initial observations below are retained as historical evidence.

Clean artifacts: `loadtest/results/p10-mixed-15m-c/mixed.json`, child `summary.json` files, refund verification (111 checks), and hold verification (6 checks). Earlier `-b` artifacts remain in `loadtest/results/p10-mixed-15m-b/`.

## Candidate and conditions

The operator verified promoted master `50c0cb8c`, OCI revision `6f14947073eb…`, platform image `docker.io/leducphuong/travelnest-api@sha256:7c6f7faf…`, index `sha256:a4f02227…`. These are reported prefixes, not complete digest values. The exact pulled image ran as containers against `travelnest_p7`, API port 3210, worker 4005 and provider simulator 4260. No pending migrations were reported. The containers, host comparison APIs and simulator were stopped afterward.

## Initial execution · p10-mixed-15m (historical)

| Stage | Outcome | Evidence |
| --- | --- | --- |
| Standalone eight-way cancellation | PASS | Eight fresh paid $200 bookings on a 20-room fixture; 8/8 cancelled, 8 refunds and matching provider effects; ledger balanced, inventory released; 111 verification checks, 0 failures; 0 failed requests, 0 drops |
| Mixed eight-way cancellation | PASS | 8/8 cancelled, 8 refunds and provider effects; balanced ledger, released inventory; 111 verification checks, 0 failures |
| Mixed hold expiry | PASS | 200 holds on a 300-room fixture; 200 released, 0 unresolved; 41 s drain |
| Mixed browsing, 40/s for 15 min | INCONCLUSIVE | 39.946/s achieved, 22 dropped iterations; 0% request failures, 100% checks; every latency threshold passed |
| Mixed parent | FAIL | Browsing child exited 99 on the zero-drop threshold; successful business legs do not override the failed parent |

| Browsing endpoint | p95 (ms) | Threshold (ms) |
| --- | ---: | ---: |
| Search | 1673.3 | 2000 |
| Detail | 1394.2 | 1500 |
| Rooms | 1092.8 | 1500 |
| Availability | 550.7 | 1000 |
| Trending | 480.1 | 1000 |

The operator reported competing desktop load (Chrome approximately 68% CPU, load average approximately 4.6), a fresh 30-second container probe at search p95 approximately 1.6 s, and host Node at approximately 0.68 s for the same code. Zero API errors and a fast database were reported. Host interference is a plausible attribution, not a controlled demonstration of cause. These measurements do not establish regression-free browsing performance.

## Initial interpretation (before clean rerun)

The tested lock-order fix passed both fresh eight-way cancellation checks, including mixed business verification. The complete mixed workload still failed. Rerun the mixed workload on an otherwise idle host, preserving the same image, fixtures, limits and acceptance thresholds; capture host contention to evaluate the attribution. A complete performance pass still requires zero dropped iterations.

The original P9 refund failure remains historical evidence: 4/8 cancellations returned HTTP 500 from deadlocks before a separate retry reconciled all eight. P10 does not rewrite that execution. See [the P9 and VM report](2026-12-15-analytics-rerun-and-mixed.md).

The VM analytics conclusion is unchanged: 120/s failed two-hour endurance; 90/s remains provisional, with only one of three two-hour soaks meeting zero-drop (the others dropped 610 and 91 iterations). P10 local results do not validate or replace that capacity evidence.

## Artifact provenance

- `loadtest/results/p10-refund-8way/{summary,verdict,verification}.json`
- `loadtest/results/p10-mixed-15m/mixed.json`
- `loadtest/results/p10-mixed-15m/browsing/p10-mixed-15m-browsing/summary.json`
- `loadtest/results/p10-mixed-15m/refund/p10-mixed-15m-refund/{summary,verdict,verification}.json`
- `loadtest/results/p10-mixed-15m/hold-expiry/{summary,verification}.json`

Raw artifacts remain gitignored. The dashboard publishes compact aggregates with curated fallback for fresh clones; it does not publish booking identities or provider journals.
