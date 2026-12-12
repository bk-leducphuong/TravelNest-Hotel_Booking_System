# TravelNest load-test results dashboard

A **read-only** evidence viewer for the load-testing program. It does not run
tests, start containers or talk to a cluster. It reads a sanitized dataset built
from committed reports and local run artifacts.

## Run it

```bash
# from the repository root
make loadtest-dashboard
# or:
node loadtest/dashboard/serve.mjs
```

Open <http://127.0.0.1:4173/>.

`make loadtest-dashboard` serves the committed `data/dashboard.json`.
`make loadtest-dashboard-build` refreshes it from the local runs and curated
inputs. The served dataset is committed so a fresh clone works immediately; do
not rebuild on a clone that does not have the raw runs unless you intend to
replace the local-run tables with `missing`.

Do not open `index.html` with `file://`; browsers block the `fetch` of
`data/dashboard.json`. The tiny `serve.mjs` exists so no extra dependency is
needed.

## Views

| View | Answers |
| --- | --- |
| **Overview** | Three findings, method and glossary; expandable detailed findings, run index and evidence checklist |
| **Capacity & latency** | Tested rates by API shape, confirmed boundaries, p95 vs offered rate, achieved vs offered rate, pool matrix |
| **Incidents & recovery** | D@160 congestion collapse timeline, P1 VM telemetry capture, recovery experiments |
| **Correctness** | Hold cohorts, payout cases, mixed run, refund reconciliation, Stripe test-mode checks, telemetry source coverage |

The capacity lanes and the D@160 timeline are **curated from the committed
reports** because those raw runs live on the lab host. Local run artifacts
(P4/P6/P7/P3/P1-local) are read directly. The dataset records which sources are
`local`, `curated` or `missing`.

## Reviewing the evidence

The overview introduces the workload, passing criteria and terminology. The
capacity view separates original-image 10-minute confirmations from two-hour
endurance runs and rebuilt-image pool experiments. A 120/s soak with dropped
iterations is explicitly not a zero-drop pass. D at 200/s is a short probe,
excluded from the confirmed-fail boundary column.

Report links open a local text-only Markdown reader (`report.html`). The server
exposes only `RESULTS.md`, `loadtest/RUNBOOK.md`, the provider simulator README
and Markdown files directly under `loadtest/reports/` through `/evidence/`.
Raw results and environment files are not part of that evidence route. Restart
an already-running dashboard server after updating its code. Hosting the files
with another static server also requires publishing that documentation route.

## Build inputs

| Input | Source |
| --- | --- |
| Program narrative, facts, checklist | `data/curated/program.json` |
| P2 capacity points and incident timeline | `data/curated/p2.json` from `loadtest/reports/2026-12-08-p2-vm-discovery.md` |
| P1 VM aggregate and source statuses | `data/curated/p1-vm.json` from `loadtest/reports/2026-12-11-p1-vm-telemetry.md` |
| Recovery rows | `data/curated/recovery.json` from the P7 fault/soak reports |
| P4 cohorts/restart/competing/mixed | `loadtest/results/p4-*` |
| P6 payout cases | `loadtest/results/p6-cases` |
| P7 mixed and 8-way refund | `loadtest/results/p7-mixed-financial5`, `p7-refund-8vus` |
| P3 Stripe test mode | `loadtest/results/stripe-test-mode-20261211` |
| P1 local telemetry | `loadtest/results/p1-local-telemetry` |

Raw results are gitignored. A fresh clone still renders the curated capacity/VM
views; the local-run tables show `missing` until the runs exist.

## Refresh after a new run

1. Run the experiment as described in `loadtest/RUNBOOK.md`.
2. Keep the run directory under `loadtest/results/<run-id>/`.
3. Rebuild:
   ```bash
   make loadtest-dashboard-build
   ```
4. If the new run is a new experiment type, add a small extractor block in
   `build-dashboard.mjs` and a row in the relevant dataset. Keep units, verdicts
   and the four dimensions separate.

Do not add raw telemetry JSONL to git. The dashboard needs compact aggregates and
source statuses, not 20 MB collector files.

## Design rules

- **Read-only.** No test execution, no cluster access.
- **Evidence first.** Tables carry the numbers; charts are a reading aid.
- **Curated, not automatic.** A run is included deliberately, with a run ID and
  a source. The builder does not scan every file in `loadtest/results`.
- **Comparability is explicit.** Capacity comparisons only use 10-minute
  confirmation blocks; discovery ladders and discarded repeats are excluded.
- **Missing data is named.** `node` is `unavailable` in the P1 VM run, not zero.
- **Incidents are visible.** The P1 VM run is evidence pass / performance fail and
  is not used as a capacity result.
- **No production claim.** Production capacity has not been run.

## Vendor

`vendor/chart.umd.min.js` is Chart.js v4.4.6, MIT licensed; the license text is in
`vendor/CHARTJS-LICENSE.md`. It is vendored so the dashboard works offline and
does not require a build step.
