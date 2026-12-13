import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { plannedRuns, validateExperiment } from "../lib/config/experiment.mjs";

const LOADTEST_ROOT = path.resolve(import.meta.dirname, "..");

function experiment(overrides = {}) {
  return {
    schemaVersion: 1,
    name: "unit",
    suite: "read",
    profile: "capacity",
    target: "local",
    rates: [20, 40],
    measurement: { duration: "10m", timeUnit: "1s" },
    warmup: { enabled: true, rate: 5, duration: "2m" },
    candidateRepeats: 3,
    stopOnFailure: true,
    workload: { city: "Hanoi", dataset: "fixed" },
    ...overrides,
  };
}

test("plannedRuns warms up once and then runs each rate once", () => {
  const runs = plannedRuns(experiment());
  assert.deepEqual(
    runs.map((run) => `${run.kind}:${run.rate}`),
    ["warmup:5", "measurement:20", "measurement:40"],
  );
});

test("plannedRuns omits the warm-up when disabled and never plans repeats", () => {
  const runs = plannedRuns(experiment({ warmup: { enabled: false } }));
  assert.deepEqual(
    runs.map((run) => run.kind),
    ["measurement", "measurement"],
  );

  // candidateRepeats is a total count applied after results are known, so the
  // plan must not contain the repeats (or it would double-count executions).
  const withRepeats = plannedRuns(experiment({ candidateRepeats: 3 }));
  assert.equal(withRepeats.filter((run) => run.kind === "warmup").length, 1);
  assert.equal(withRepeats.length, 3);
});

test("candidateRepeats is a total execution count, not additional repeats", () => {
  const { ok, experiment: normalized } = validateExperiment(
    experiment({ candidateRepeats: 3 }),
  );
  assert.equal(ok, true);
  assert.equal(normalized.candidateRepeats, 3);

  const bad = validateExperiment(experiment({ candidateRepeats: 0 }));
  assert.equal(bad.ok, false);
  assert.match(
    bad.errors.map((error) => error.message).join(" "),
    /candidateRepeats/,
  );
});

test("schema v2 adds a neighbour confirmation policy without changing planned runs", () => {
  const { ok, experiment: normalized } = validateExperiment(
    experiment({
      schemaVersion: 2,
      variant: "C",
      confirmation: { enabled: true, confirmFailing: true, interleave: true },
    }),
  );
  assert.equal(ok, true);
  assert.equal(normalized.schemaVersion, 2);
  assert.equal(normalized.variant, "C");
  assert.deepEqual(normalized.confirmation, {
    enabled: true,
    confirmFailing: true,
    interleave: true,
  });
  assert.equal(plannedRuns(normalized).length, 3);

  const bad = validateExperiment(
    experiment({ schemaVersion: 2, confirmation: { confirmFailing: "yes" } }),
  );
  assert.equal(bad.ok, false);
  assert.match(bad.errors.map((error) => error.message).join(" "), /confirmFailing/);

  const unsupported = validateExperiment(experiment({ schemaVersion: 3 }));
  assert.equal(unsupported.ok, false);
  assert.match(unsupported.errors[0].message, /schemaVersion/);
});

test("the shared scaling ladder validates and plans one warm-up", () => {
  const definition = JSON.parse(
    readFileSync(
      path.join(LOADTEST_ROOT, "experiments/vm-scaling-shared.json"),
      "utf8",
    ),
  );
  const { ok, experiment: normalized } = validateExperiment(definition);
  assert.equal(ok, true);
  assert.deepEqual(normalized.rates, [20, 30, 40, 60, 90, 120, 160, 180, 200]);
  assert.equal(normalized.candidateRepeats, 3);

  const runs = plannedRuns(normalized);
  assert.equal(runs[0].kind, "warmup");
  assert.equal(runs.filter((run) => run.kind === "warmup").length, 1);
  assert.equal(runs.length, normalized.rates.length + 1);
});
