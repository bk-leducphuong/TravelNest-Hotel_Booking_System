# Analytics candidate VM rerun and mixed-workload failure

Updated 2026-12-15. Candidate application revision: **b15afc18**.

The VM figures below are curated from the supplied lab rerun summary, rather
than independently recalculated from remote raw samples. VM artifacts remain
on the lab host under `loadtest/results/analytics-fix-20261213T155309Z-*`;
baseline/deployment notes and the two harness fixes are recorded in the lab's
`rerun/20261213/` records. Local mixed metrics and verdicts are extracted from
artifacts under `loadtest/results/`.

## VM deployment and controls

- Isolated KVM/k3s lab (`experiment_computer_2`), not production.
- API and worker pinned to the index digest prefix `sha256:33ff7064…`, tag
  `sha-b15afc1`; supplied OCI revision label `b15afc18`. Only the digest prefix
  was supplied here; the dashboard does not invent the complete digest.
- Two API replicas, each 1 CPU / 1 GiB; one worker; API pool 10 per replica.
- MySQL: 2 CPU and 512 MiB buffer pool; zero pending migrations.
- Fresh `base-seeded-20261210.qcow2` before every run (SHA-256 prefix
  `09ee087f…`). Equivalent baseline state was restored, not reused after purge.
- The checked-in VM overlay was stale (old image `81b84b…`, four replicas).
  Argo project/auto-sync issues required the lab's `p2-set-variant` procedure;
  the observed deployment was recorded in each manifest.
- The lab harness patch fixed collector output-path shadowing (node telemetry)
  and ConfigMap settings being cleared by `secretRef`. These fixes belong to
  the evidence-producing harness; do not silently assume unpatched captures
  have the same coverage.

## VM results

| Experiment | Executions | Duration each | Verdict | Dropped iterations | Latency / interpretation |
| --- | ---: | --- | --- | ---: | --- |
| Readiness, 40/s | 1 | 5 min | pass | 0 | All eight telemetry sources observed |
| Diagnostic A, 120/s; ingestion off, retention off | 2 | 10 min | pass | 0 each | Search p95 within reported diagnostic range 37–38 ms |
| Diagnostic B, 120/s; ingestion on, retention off | 2 | 10 min | pass | 0 each | Same reported diagnostic range |
| Diagnostic C, 120/s; ingestion on, retention on | 3 | 10 min | pass | 0 each | 50,000 search + 50,000 view rows deleted per run; `moreMayRemain=false` |
| Normal operation, 120/s | 1 | 2 h | fail | 6,403 | Trending p95 1,500 ms; reported CPU-quota feedback loop |
| Normal operation, 90/s | 3 | 10 min | pass | 0 each | Search p95 34–35 ms |
| 90/s endurance: clean execution | 1 | 2 h | pass | 0 | One clean execution |
| 90/s endurance: 610-drop execution | 1 | 2 h | inconclusive | 610 | Reported brief GC-driven event-loop pause |
| 90/s endurance: 91-drop execution | 1 | 2 h | inconclusive | 91 | Reported brief GC-driven event-loop pause |

The endurance rows identify outcomes, not chronological execution order.
Unreported per-execution IDs and percentiles remain unspecified.

**90/s is a provisional operating target, with only 1 of 3 two-hour runs meeting
zero-drop. It is not consistently verified zero-drop capacity.** The other two
executions remain inconclusive; the acceptance rule was not relaxed.

120/s is not sustainable at the tested two-by-one-CPU API shape. Short analytics
A/B/C passes do not establish endurance. MySQL remained healthy in the supplied
rerun observations (zero slow queries and restarts), with analytics queues at
zero waiting/failed. This supports the analytics remediation under the tested
conditions; the reported remaining limit is CPU quota/event-loop behavior.

Diagnostic cells A/B/C are analytics controls, not historical API shapes A–D.
The old P2/P7 curves use different images/conditions and remain historical.

## Fifteen-minute local mixed regression

Parent: `p9-mixed-15m-b`. Control: `p9-control-40-15m`.
This is an isolated local stack, separate from the VM capacity experiment.

| Workload | Observed | Verdict |
| --- | --- | --- |
| Browsing control | 39.998/s, search p95 43.4 ms, zero dropped | performance pass |
| Browsing mixed | 39.987/s, search p95 109.5 ms, zero dropped | performance pass |
| Hold expiry | 200/200 released, zero unresolved, 34 s drain | pass |
| Original refund HTTP workload | 4/8 cancellations returned HTTP 500 from `ER_LOCK_DEADLOCK`; three-attempt retry exhausted in `createObligation` / `ledger_accounts.findByPk` | fail |
| Mixed parent | Refund child exit code 99, `ok=false` | fail |

The original refund summary and stored verdict remain failed. The currently
stored `verification.json` is a **later post-retry** check: after a separate
four-way retry, all eight bookings were cancelled, eight refunds matched eight
provider effects, the ledger balanced and inventory was released (111 checks,
zero failures). That reconciliation pass does not turn the original mixed run
or its HTTP requests into a pass.

`p9-refund-repro` is a separate failed reproduction: its artifacts record 4/8
cancelled, four refunds/effects, and one failed inventory-release check. It is
not the successful four-way follow-up and must not be relabeled as such.

Local browsing verdicts also name environment and evidence as inconclusive:
`environment.json` and telemetry were not captured. A browsing performance pass
is therefore not a fully verified overall pass.

## Fix status and remaining evidence

Cancellation lock-order fix **6f149470** was committed after these runs. Its
unit/integration concurrency tests are separate from load evidence. A fresh
standalone eight-way cancellation and fifteen-minute mixed rerun on the fixed
image remain pending in this evidence set. Preserve the original failure when
adding those later results.

Production is separate: a Phase 1 baseline is recorded in
[the production baseline report](./2026-12-15-prod-baseline.md). VM rates must
not be presented as production capacity, and this report does not upgrade the
separate production baseline's conclusions.

## Local artifacts

- `loadtest/results/p9-control-40-15m/{summary,verdict}.json`
- `loadtest/results/p9-mixed-15m-b/mixed.json`
- `loadtest/results/p9-mixed-15m-b/browsing/p9-mixed-15m-b-browsing/summary.json`
- `loadtest/results/p9-mixed-15m-b/hold-expiry/{summary,verification}.json`
- `loadtest/results/p9-mixed-15m-b/refund/p9-mixed-15m-b-refund/{summary,verdict,verification}.json`
- `loadtest/results/p9-refund-repro/{summary,verdict,verification}.json`

Raw artifacts and provider journals remain outside Git. The committed curated
snapshot keeps the failure and operating-rate caveat visible on a fresh clone.

## Follow-up: P10 fresh candidate

The subsequent [P10 rerun](2026-12-16-p10-candidate-rerun.md) passed standalone and mixed eight-way cancellation verification after the lock-order fix. Its mixed parent still failed because browsing dropped 22 iterations. Statements above about post-fix validation pending describe the P9 evidence at that time; the original failure and provisional VM 90/s conclusion are retained.

The later clean `p10-mixed-15m-c` rerun passed all three children with zero browsing drops. See the latest P10 report above; earlier failed parents remain historical records.
