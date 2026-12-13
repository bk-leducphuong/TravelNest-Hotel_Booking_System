# Experiments

An experiment is a JSON description of a **matrix**: a warm-up, one
constant-arrival-rate run per rate, and how to repeat the boundary rate. JSON, not
YAML, so Node can validate it without adding a dependency.

`scripts/run/run-matrix.sh` is the only consumer. It validates the file before
creating any VM or sending any request, and it never treats an experiment as a
claim about supported capacity — only measured, repeated runs are.

## Schema

```json
{
  "schemaVersion": 2,
  "name": "browsing-capacity",
  "suite": "read",
  "profile": "capacity",
  "target": "local",
  "variant": "C",
  "workload": { "city": "Hanoi", "dataset": "fixed" },
  "measurement": { "duration": "10m", "timeUnit": "1s" },
  "warmup": { "enabled": true, "rate": 2, "duration": "2m" },
  "rates": [5, 10, 20, 30],
  "candidateRepeats": 3,
  "confirmation": { "enabled": true, "confirmFailing": true, "interleave": true },
  "stopOnFailure": true
}
```

| Field                 | Meaning                                                                                                 |
| --------------------- | ------------------------------------------------------------------------------------------------------- |
| `schemaVersion`       | `1` or `2`. Version 2 adds `variant` and `confirmation`; version 1 files still run.                      |
| `name`                | Used in the artifact directory: `results/capacity-<name>-<timestamp>/`. Sanitized for the filesystem.    |
| `suite` / `profile`   | Fixed at `read` / `capacity` for now. Only the browsing workload has a measured-rate executor.           |
| `target`              | `local`, `staging` or `prod`. `--target` on the runner overrides it; `run-matrix.sh` requires one.       |
| `variant`             | Optional deployment label (`A`, `B`, `C`, `D`). Recorded in every manifest and in `matrix.json`.          |
| `workload.dataset`    | `fixed` (one city, one stay window) or `diverse` (a bounded spread, to expose hot-cache dependence).     |
| `measurement.duration`| Length of each measurement run. 10 minutes is the default; shorter runs often fail the sample minimum.   |
| `measurement.timeUnit`| Rate unit, `1s` or `1m`.                                                                                 |
| `warmup`              | One extra run before the sweep. Its artifacts are kept but never mixed into a measurement percentile.    |
| `rates`               | Experiment inputs, not claims. Sorted ascending by the validator.                                       |
| `candidateRepeats`    | Total measured executions per confirmed rate (3 = sweep run + two confirmations).                        |
| `confirmation`        | `confirmFailing` re-runs the first non-passing rate; `interleave` alternates passing/failing confirms.   |
| `stopOnFailure`       | Stop the discovery sweep at the first failing rate (default `true`). The failure is boundary evidence.  |

`workload.city` is optional; when present it is passed to every run.

## Running

```bash
make loadtest-matrix TARGET=local
make loadtest-matrix TARGET=staging EXPERIMENT=loadtest/experiments/capacity.json
./loadtest/scripts/run/run-matrix.sh --target local --dry-run    # resolve every rate, start nothing
```

Artifacts:

```
loadtest/results/capacity-browsing-capacity-20261201T101500Z/
  warmup/          warm-up run (if enabled)
  r5/  r10/  r20/  one run directory per measurement
  r20-confirm2/    confirmation at the last passing rate
  r30-confirm2/    confirmation at the first failing rate (when enabled)
  matrix.json      rates, statuses, last passing / first failing, confirmation counts
  analysis.json    median/range per rate and mixed-outcome rates
```

`matrix.json` records `lastPassingRate`, `firstFailingRate` and
`lowerBoundOnly`. A matrix that never fails reports a **lower bound**, not a
maximum. `mixedRates` names rates that both passed and failed across their
executions; a report must show that spread rather than choose the best run.

## Interpreting the result

- `pass` means every threshold passed for the whole interval and no iteration was
  dropped.
- `inconclusive` means the run cannot support a claim: iterations were dropped
  (the generator could not offer the rate) or there were too few samples.
- `fail` means a threshold was crossed (latency, errors, throttling).

Do not raise `maxVUs` to hide an application slowdown. If iterations are dropped,
first check the generator's CPU and the requested rate; only then increase
`--preallocated-vus` / `--max-vus`. The runner records generator CPU and memory in
`manifest.json`.

## Adding an experiment

Copy `capacity.json` and change the rates, dataset and target. Keep the
`schemaVersion`, suite and profile. Commit curated results as reports under
`loadtest/reports/`; raw runs stay gitignored.
