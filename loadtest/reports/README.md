# Load-test reports

**Start here:** [`../RESULTS.md`](../RESULTS.md) — the one-page answer, with the
eight facts that matter, what we can and cannot say, and the evidence map.

Raw runs are gitignored (`loadtest/results/`). Curated reports are committed here
so a number has provenance: who ran it, against what, and which run IDs back it.

A report is written when a question is answered, not after every run. Use
[`template.md`](./template.md) as the skeleton.

## Rules

- Every number links to a run ID. The run directory is local, so keep the
  `manifest.json` and `summary.json` for as long as the report is quoted.
- Never present a single run as a capacity or regression result.
- State the environment: target, replicas, CPU/memory limits, dataset, generator
  location and CPU, commit, and cache policy.
- State the sample counts per endpoint before a percentile.
- A failing run is a finding. Do not loosen thresholds until it passes; explain
  the failure and the next experiment instead.
- No credentials, tokens, guest data or full environment dumps. Use the
  sanitized fields from `manifest.json`, not shell history.

## Where the numbers come from

| File                  | Contents                                                                     |
| --------------------- | ---------------------------------------------------------------------------- |
| `manifest.json`       | What was intended and observed: run ID, commit, target, load, generator      |
| `summary.json`        | Normalized results (`endpoints`, `achieved`, `thresholds`, `verdict`)        |
| `console.log`         | k6 console output, including checks and aborts                               |
| `verification.json`   | Correctness invariants for write experiments (once implemented)              |
| `environment.json`    | Observed replicas, limits, probes, pool budgets (opt-in; per-source status)  |
| `verdict.json`        | Separate performance/correctness/environment/evidence verdicts and caveats   |
| `analysis.json`       | Steady-state window, API interval series, recovery timing, repeat statistics |
| `faults.json`         | Explicit lab faults with actual start/end, target, expected impact, outcome  |
| `traffic-spread.json` | Per-replica requests from Grafana for a run window                           |
| `telemetry/`          | Raw collector samples plus `summary.json` (missing sources stay named)       |

`summary.json` embeds the raw k6 data under `raw`, so a threshold can be
re-derived later without re-running anything.

## Current program reports

| Report | Question |
| --- | --- |
| [`2026-12-11-program-completion.md`](./2026-12-11-program-completion.md) | Final 12-item checklist and evidence map |
| [`../dashboard/README.md`](../dashboard/README.md) | Read-only results dashboard (`make loadtest-dashboard`) |
| [`2026-12-11-p1-vm-telemetry.md`](./2026-12-11-p1-vm-telemetry.md) | VM capacity run with API, worker, MySQL and generator telemetry |
| [`2026-12-11-p3-stripe-test-mode.md`](./2026-12-11-p3-stripe-test-mode.md) | Real Stripe test-mode request shapes and idempotency |
| [`2026-12-11-p4-worker-recovery.md`](./2026-12-11-p4-worker-recovery.md) | Hold cohorts, drain, restart, competing scans, mixed browsing |
| [`2026-12-11-p6-payout-suite.md`](./2026-12-11-p6-payout-suite.md) | Payout batches, races, lost response, restart, refund contention |
| [`2026-12-11-p7-mixed-workload.md`](./2026-12-11-p7-mixed-workload.md) | Browsing + holds + refunds under one parent run |
| [`2026-12-10-p7-endurance-soak.md`](./2026-12-10-p7-endurance-soak.md) | Two-hour soaks and MySQL analytics contention |
| [`2026-12-10-production-capacity-plan.md`](./2026-12-10-production-capacity-plan.md) | Production run plan; approval block unsigned |
| [`2026-12-08-p2-vm-discovery.md`](./2026-12-08-p2-vm-discovery.md) | A–D boundaries, MySQL tuning and the 120/s pool matrix |
