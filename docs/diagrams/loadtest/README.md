# Load-testing diagrams

Architecture, component and run-lifecycle views of the TravelNest load-testing
program, updated 2026-12-12. They describe the **lab** setup and harness; they
are not a production deployment claim. Production capacity has not been run.

| Diagram            | Editable source                        | Rendered                                            |
| ------------------ | -------------------------------------- | --------------------------------------------------- |
| Lab architecture   | [architecture.mmd](architecture.mmd)   | [SVG](architecture.svg) · [PNG](architecture.png)   |
| Harness components | [components.mmd](components.mmd)       | [SVG](components.svg) · [PNG](components.png)       |
| One run lifecycle  | [run-lifecycle.mmd](run-lifecycle.mmd) | [SVG](run-lifecycle.svg) · [PNG](run-lifecycle.png) |

The one-page results are in [`../../../RESULTS.md`](../../../RESULTS.md);
detailed evidence is under [`../../../loadtest/reports/`](../../../loadtest/reports/).
Commands and caveats are in [`../../../loadtest/RUNBOOK.md`](../../../loadtest/RUNBOOK.md).

## Architecture

![Load-test lab architecture](architecture.svg)

The diagram separates the three environments that must never be confused:

- **Operator host / harness** — resolves the experiment, runs k6 or a Node
  driver, prepares fixtures, collects telemetry and produces the run artifacts.
- **Isolated local lab** — disposable API/worker/MySQL/Redis/provider-simulator
  stacks used for correctness (holds, refunds, payouts, mixed workload). These
  are the `p4`/`p6`/`p7` schemas and Redis DBs in the reports.
- **KVM / k3s capacity lab** — the single-node lab used for capacity and
  endurance: Traefik, API pods, worker, MySQL, Redis and Mailpit, with in-guest
  collectors.
- **External provider** — real Stripe **test mode** is used only for the
  low-volume contract check; the stateful simulator is the default for financial
  suites.
- **Production** is shown as blocked. It is never an implicit target and no
  production load was run in this program.

The arrows show the main flows, not every scrape or SQL query. In particular,
the local provider simulator delivers signed webhooks back to the API, and the
collectors/verifiers read from the targets before writing evidence.

## Components

![Load-test harness components](components.svg)

This is a **responsibility map**, not a call graph. Five layers:

1. **Entry points** — `run.sh`/`run-matrix.sh`, `run-mixed.mjs`,
   `run-hold-expiry.mjs`, `trigger-hold-scan.mjs`, `run-payout-cases.mjs`,
   `check-stripe-test-mode.mjs`, `lab/run-soak.sh`.
2. **Orchestration and contracts** — `resolve-experiment.mjs` applies
   flags > environment > target file > defaults; `experiments/*.json` declares
   rates, shapes and thresholds; `run-record.mjs`/`manifest.mjs` pin run ID,
   commit and time window.
3. **Workloads** — k6 profiles for reads, booking funnel, contention and
   cancellation/refund; Node drivers for hold expiry, scans, payouts and the
   Stripe contract check; `run-mixed.mjs` starts cooperating children.
4. **Targets** — local isolated stack, VM k3s lab, and the Stripe test API.
   Production is explicitly blocked.
5. **Evidence and review** — collectors, independent verifiers, the artifact
   contract (`manifest`, `summary`, `environment`, `faults`, `analysis`,
   `verification`), verdicts and curated reports.

Key harness files:

- `loadtest/scripts/run.sh`, `loadtest/scripts/run/run-matrix.sh`, `loadtest/scripts/run/run-mixed.mjs`
- `loadtest/scripts/run/resolve-experiment.mjs`, `loadtest/lib/config/config.mjs`
- `loadtest/k6/{read-path,booking-funnel,booking-contention,cancellation-refund}.js`
- `loadtest/scripts/run/{run-hold-expiry,run-payout-cases}.mjs`, `loadtest/scripts/verify/trigger-hold-scan.mjs`
- `loadtest/scripts/fixtures/{prepare-fixtures,prepare-financial-fixtures,prepare-payout-fixtures,prepare-payout-batch-fixtures}.mjs`
- `loadtest/provider-sim/`
- `loadtest/scripts/telemetry/{vm-metrics-scraper,vm-telemetry-collector,local-telemetry-collector}.sh`
- `loadtest/lib/verify/{verification,refund-verification,payout-verification,worker-analysis,provider-journal}.mjs`
- `loadtest/scripts/telemetry/attach-telemetry.mjs`, `loadtest/scripts/analysis/{analyze-run,run-verdict}.mjs`

## Run lifecycle

![One load-test run lifecycle](run-lifecycle.svg)

One measured run follows the same sequence:

1. Resolve the target, load shape and fixture from flags and environment.
2. Prepare and reconcile hotels, bookings, holds, refund obligations and payout
   history; validate the fixture before starting the clock.
3. Start the collectors, then the workload.
4. Let k6 or the Node driver produce `summary.json`, `console.log` and
   `phases.json`; collectors write telemetry JSONL with per-source status.
5. Run the independent verifier against MySQL and the provider journal.
6. Combine **performance, correctness, environment and evidence** into
   `verdict.json`. A performance failure is not allowed to erase a correctness
   failure, and missing telemetry is not zero.
7. Keep the run directory, then write or update the curated report.

## Conventions

- Source of truth is the `.mmd` file; SVG and PNG are rendered artifacts.
- Raw runs are gitignored under `loadtest/results/`; committed reports cite the
  run IDs so each number has provenance.
- `performance` is rate-dependent; `correctness` is binary; `environment` and
  `evidence` explain whether the run can support the claim.
- Failed attempts and incident-contaminated runs are retained as findings, not
  deleted.

## Regeneration

With Mermaid CLI (`mmdc`) installed:

```sh
cd docs/diagrams/loadtest
for f in architecture components run-lifecycle; do
  mmdc -i "$f.mmd" -o "$f.svg" -b white
  mmdc -i "$f.mmd" -o "$f.png" -b white -s 2
done
```

If Chrome must be selected explicitly, pass `-p <puppeteer-config.json>` with an
`executablePath` pointing at the installed browser, as described in the other
diagram READMEs.
