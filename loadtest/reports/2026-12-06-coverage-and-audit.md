# Load-test program audit and coverage (P0)

> **Post-implementation update (2026-12-11):** the gaps recorded below are
> closed. See
> [`2026-12-11-program-completion.md`](./2026-12-11-program-completion.md) for
> the final checklist and evidence: real Stripe test mode, hold cohorts with
> restart/competing scans, payout concurrency/reconciliation, mixed
> browsing+hold+refund verification, worker telemetry in capacity runs, and the
> cancellation deadlock fix. This file remains the historical start-of-program
> audit and is not rewritten.

> This audit records the state **at the start of the P1–P7 implementation**.
> Later code slices (telemetry completion, analysis artifacts, provider
> simulator, hold-expiry and refund suites) are recorded in
> [`2026-12-06-p1-p7-implementation-status.md`](./2026-12-06-p1-p7-implementation-status.md);
> historical findings below are preserved as written.

Date: 2026-12-06. Scope: audit of the existing harness and the two historical
reports, as specified by `.local/load-testing-program-improvement-plan.md` §4.
No new load tests, infrastructure changes or provider calls were executed to
produce this audit; every claim below comes from source inspection or from
artifacts already produced on 2026-12-03/04.

## Measurement contract

Business units are separate from transport noise (HTTP requests, retries,
polling, scan jobs). A completed scan can process zero records and is not
completion.

| Workload    | Offered-load unit                                              | Useful-completion unit                      |
| ----------- | -------------------------------------------------------------- | ------------------------------------------- |
| Browsing    | API requests/s (one request per iteration)                     | Valid responses/s                           |
| Booking     | Booking attempts/min                                           | Correctly created or confirmed bookings/min |
| Hold expiry | Holds becoming eligible/s                                      | Distinct holds correctly released/s         |
| Refund      | Distinct refund obligations/min                                | Obligations correctly settled/min           |
| Payout      | Eligible payouts or bookings per batch, plus trigger frequency | Correctly settled payout transfers/min      |

Only browsing is currently measured in business units. Funnel and contention
runs issue HTTP requests whose count is not a bookings/min figure; that gap is
listed below rather than hidden.

## Coverage matrix

Statuses are distinct: `implemented` (code exists), `exercised` (a real run
happened), `correctness-verified` (invariants checked against the database or a
provider), `capacity-measured` (a boundary or lower bound exists),
`endurance-tested` (long hold), `recovery-tested` (a fault was injected and
recovery measured).

| Area                                  | implemented                 | exercised                               | correctness-verified                                | capacity-measured              | endurance | recovery |
| ------------------------------------- | --------------------------- | --------------------------------------- | --------------------------------------------------- | ------------------------------ | --------- | -------- |
| Browsing read path (5 endpoints)      | yes                         | yes                                     | partial (status/envelope only)                      | yes (2026-12-04)               | no        | no       |
| Capacity profile + matrix runner      | yes                         | yes                                     | n/a                                                 | yes                            | n/a       | n/a      |
| Soak / spike / recovery profiles      | yes                         | partial (2-min soak, no injected fault) | n/a                                                 | n/a                            | no        | no       |
| Booking funnel (no payment)           | yes                         | yes                                     | partial (booking rows, no financial reconciliation) | no (attempts/min not reported) | no        | no       |
| Paid funnel (Stripe test mode)        | yes                         | once, via CLI forwarding                | no                                                  | no                             | no        | no       |
| Six contention cases                  | yes                         | yes                                     | yes (inventory)                                     | n/a (correctness suite)        | no        | no       |
| Hold-expiry worker throughput/backlog | no dedicated driver         | no                                      | no                                                  | no                             | no        | no       |
| Refund/cancellation under load        | no (integration tests only) | no                                      | partial (Jest)                                      | no                             | no        | no       |
| Payout throughput/reconciliation      | no (integration tests only) | no                                      | partial (Jest)                                      | no                             | no        | no       |
| Mixed workload                        | no                          | no                                      | no                                                  | no                             | no        | no       |
| Provider simulator                    | no                          | no                                      | no                                                  | n/a                            | n/a       | no       |

Telemetry coverage (what a report can use to explain a boundary):

| Layer                                                      | Status                                                      |
| ---------------------------------------------------------- | ----------------------------------------------------------- |
| API per-pod `/metrics` (CPU, event loop, pool, histograms) | observed via `vm-metrics-scraper.sh` + `lib/telemetry/vm-metrics.mjs` |
| Worker metrics                                             | not collected                                               |
| MySQL (threads, buffer pool, I/O, restarts)                | hand-inspected during the D incident; not collected per run |
| Redis                                                      | not collected                                               |
| Generator CPU/memory/network                               | not collected (only k6's own summary)                       |
| Container/node throttling, OOM, restarts                   | not collected as a series (events read manually for D)      |

Artifacts: `manifest.json`, `summary.json`, `console.log`, `phases.json` and
`verification.json` (contention) exist. `environment.json` is new in this slice
(opt-in). `faults.json`, `provider-journal.json` and `analysis.json` do not exist
yet.

## Audit findings

1. **B at 120/s did not fail a latency threshold.** The 2026-12-04 report said
   the failure was "by the dropped-iteration and latency thresholds". The
   recorded client p95s were search 460 ms (limit 2000), detail 319 ms (1500),
   rooms 1014 ms (1500) and availability 448 ms (1000): every ceiling was met.
   The run failed on `dropped_iterations` (892) alone; latency and error-rate
   thresholds passed. Under the harness policy that makes the **offered-rate
   claim inconclusive**, while the latency rise (and the 787 queued pool
   requests) remains valid evidence of saturation. Corrected in the report with
   a provenance note. Confirmed against the raw artifact on 2026-12-06:
   `r120/summary.json` has `dropped_iterations ok=false`, every
   `http_req_duration`/`http_req_failed`/`checks` threshold `ok=true`, and
   `verdict.status = "inconclusive"`.
2. **`candidateRepeats` is a total execution count.** `run-matrix.sh` loops
   `seq 2 .. repeats`, so `3` means the boundary run plus two repeats. This
   matches the plan's normalization; it is now documented in the experiment
   schema comment, the runbook and a unit test.
3. **The experiment validator planned a warm-up before every rate** while the
   runner warms up once. `plannedRuns()` now returns one warm-up followed by one
   run per rate, with a test. This affected only the advertised plan
   (`validate-experiment.mjs` output), never an executed run.
4. **A and C are lower bounds, B's 90/s is a boundary.** A's and C's matrices
   ended without a failing rate; B passed 90/s and its 120/s step is
   inconclusive. Comparing 160/s (C, lower bound) with 90/s (B, boundary) is
   "at least 1.8x", not a measured capacity ratio; the report now says so.
5. **D's 200/s run is incident-contaminated, not a capacity boundary.** MySQL was
   terminated and restarted mid-run (liveness probe, 1 s timeout, 1 CPU, 128 MB
   buffer pool). Two later 160/s runs failed while MySQL was settling; after
   recovery, two independent 10-minute 160/s passes (plus 3-minute and 1-minute
   probes) were clean. The 2026-12-04 report documents the timeline and the
   re-tests; 200/s with a healthy database is still untested.
6. **Thresholds are versioned.** `ACCEPTANCE_POLICY_VERSION = 1` and the values
   live in `lib/thresholds.mjs`; `summary.json` embeds the values in force, so a
   historical run can be re-read without the current file. No threshold was
   relaxed to obtain a pass.
7. **Raw artifacts are local.** `loadtest/results/` is gitignored, so the run
   directories cited by the 2026-12-04 report exist only on the KVM host
   (`~/travelnest-loadtest/loadtest/results/`). Reports cite run IDs; anyone
   re-checking numbers needs that host (or a copied directory). Marked as an
   evidence gap rather than reconstructed.

## Changes in this slice

- `lib/telemetry/environment.mjs` + `scripts/telemetry/capture-environment.mjs`: observed
  environment capture with per-source `observed`/`unavailable` status, declared
  vs observed mismatch reporting, and refusal to write secret-like fields.
- `run.sh`: opt-in capture (`LOADTEST_CAPTURE_ENV=1`) that writes
  `environment.json` before k6 starts and never fails the run.
- `manifest.json`: `artifacts.environment` (null by default, linked when the file
  exists, including for older runs that add it later).
- `experiments/vm-scaling-shared.json`: the shared A–D ladder
  (20/30/40/60/90/120/160/180/200) with `candidateRepeats: 3`.
- `plannedRuns()` warm-up fix and its test.
- 2026-12-04 report: B verdict correction, "at least" wording, corrections
  appendix.

## Second slice: separated verdicts

`lib/analysis/verdict.mjs` + `scripts/analysis/run-verdict.mjs` produce `verdict.json` with four
independent verdicts and an overall status:

| dimension   | source                                   | failure rule                                                                       |
| ----------- | ---------------------------------------- | ---------------------------------------------------------------------------------- |
| performance | `summary.json` verdict                   | fail on hard thresholds; dropped iterations stay inconclusive                      |
| correctness | `verification.json`                      | any failed check fails; missing verification is inconclusive for contention/funnel |
| environment | `environment.json`                       | declared/observed mismatch fails; missing or partial capture is inconclusive       |
| evidence    | telemetry statuses in `environment.json` | advisory: never fails the run, always a caveat                                     |

`run.sh` writes it after k6 without touching the k6 exit status, and the
manifest links it as `artifacts.verdict`. Eight unit/CLI tests cover precedence,
the caveat path and the missing-artifact paths.

Known limitation: `run-contention.sh` exits before the shared verdict step, so a
contention run currently needs `run-verdict.mjs --run-dir ...` invoked explicitly
(correctness is then required). Wiring that runner is part of the next slice.

## Validation on the live cluster (2026-12-06)

- `capture-environment.mjs` against the running VM cluster: `status=complete`,
  API 4/4 replicas at CPU 1, image digest, MySQL `livenessProbe.timeoutSeconds=1`
  (the D incident's trigger is now recorded automatically), and every declared
  factor matching.
- Low-rate smoke (`p1-smoke-env`, 10/s for 2 min, 1,201 requests, 0 dropped):
  wrote `environment.json` and `verdict.json`, and the manifest links both.
  Verdict: performance pass, correctness not-applicable, environment pass,
  evidence inconclusive (no collector ran), overall **pass** with the two
  intended caveats ("bottleneck explanation unverified", "no correctness
  verification").
- Limitation found during validation: the API deployment does not expose its DB
  pool size as an environment variable, so `observed.api.env` is empty. The live
  value is the `db_pool_connections_max` gauge in `/metrics` (10 here), which
  belongs to the API collector rather than the spec capture.

## Third slice: worker / MySQL / Redis / container telemetry

`scripts/telemetry/vm-telemetry-collector.sh` samples, every 5 s inside the VM:

| source     | capture                                     | verified live                                                        |
| ---------- | ------------------------------------------- | -------------------------------------------------------------------- |
| worker     | `/metrics` on the worker health port (4001) | 186 `bullmq_queue_jobs` samples per body; `holdExpiry` had 1 delayed |
| MySQL      | `SHOW GLOBAL STATUS`                        | threads running 2, connected 11, 3.6 q/s                             |
| Redis      | `INFO`                                      | 16.3 MB, 62 clients                                                  |
| containers | `kubectl top pods`                          | 12 pods, worst 21m CPU                                               |

`lib/telemetry/telemetry.mjs` converts counters to rates, detects MySQL restarts when
`Uptime` goes backwards, keeps the worst gauge sample, and marks a source
`unavailable` with a reason when it produced no samples or only errors. An
absent queue metric is `null` ("metric absent"), not an empty queue.

Live run: 12 seconds, 12 records, all four sources `observed`, summarizer output
matches the cluster (idle queue depths, no restart). The collector is read-only
and never writes SQL text, credentials or container env.

## Remaining gaps before P1 is complete

- Telemetry is attached per run (`telemetry/` + summary) and the verdict derives
  evidence from it: live run `p1-generator-e2e2` had all five sources observed
  (API, worker, MySQL, Redis, containers, generator) and evidence PASS.
- Still missing for P1: Sequelize pool **acquisition latency**, cgroup
  throttling/OOM series (needs `/sys/fs/cgroup` or an exporter), and the
  `analysis.json` artifact (steady-state windows/steepness), which is scheduled
  with P7.
- `run-contention.sh` writes the separated verdict now, but the path has not
  been executed since the change (it needs a prepared fixture).
- Verdicts are still one k6 pass/fail. Separate performance, correctness,
  environment and evidence verdicts with an overall status are not implemented.
- Independent fresh-overlay confirmation runs and rotated ordering (P2) require
  orchestration; `candidateRepeats` currently repeats back-to-back on one
  overlay, which the shared experiment's notes state explicitly.
- No write/financial telemetry, fixtures or provider simulator (P3–P6).
