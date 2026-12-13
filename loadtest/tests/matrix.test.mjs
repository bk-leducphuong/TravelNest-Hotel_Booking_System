import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { buildMatrix, mixedRates, parseRunsTsv } from "../lib/analysis/matrix.mjs";

const SCRIPT = path.resolve(
  import.meta.dirname,
  "..",
  "scripts",
  "analysis/matrix-summary.mjs",
);

const tsv = [
  ["warmup", "5", "passed", "/r/warmup", "warmup"],
  ["measurement", "20", "passed", "/r/r20", "sweep"],
  ["measurement", "30", "passed", "/r/r30", "sweep"],
  ["measurement", "40", "failed", "/r/r40", "sweep"],
  ["confirmation", "30", "passed", "/r/r30-confirm2", "passing"],
  ["confirmation", "40", "failed", "/r/r40-confirm2", "failing"],
  ["confirmation", "30", "failed", "/r/r30-confirm3", "passing"],
  ["confirmation", "40", "failed", "/r/r40-confirm3", "failing"],
]
  .map((row) => row.join("\t"))
  .join("\n");

test("parseRunsTsv keeps roles and skips malformed rows", () => {
  const runs = parseRunsTsv(`${tsv}\nnot-a-run\tx\ty\tz`);
  assert.equal(runs.length, 8);
  assert.equal(runs[0].kind, "warmup");
  assert.equal(runs[4].role, "passing");
  assert.equal(runs[4].rate, 30);
});

test("confirmation counts include the sweep execution", () => {
  const runs = parseRunsTsv(tsv);
  const matrix = buildMatrix({
    matrixId: "m1",
    target: "local",
    variant: "C",
    startedAt: "2026-12-06T10:00:00.000Z",
    finishedAt: "2026-12-06T11:00:00.000Z",
    experiment: { name: "unit" },
    runs,
    lastPassingRate: 30,
    firstFailingRate: 40,
    confirmation: { enabled: true, confirmFailing: true, interleave: true },
  });

  assert.equal(matrix.schemaVersion, 2);
  assert.equal(matrix.variant, "C");
  assert.deepEqual(matrix.confirmation.passing, {
    rate: 30,
    total: 3,
    confirmations: 2,
    passed: 2,
    failed: 1,
  });
  assert.deepEqual(matrix.confirmation.failing, {
    rate: 40,
    total: 3,
    confirmations: 2,
    passed: 0,
    failed: 3,
  });
  assert.deepEqual(matrix.mixedRates, [30]);
  assert.equal(matrix.lowerBoundOnly, false);
});

test("a matrix without a failing rate reports only a lower bound", () => {
  const runs = parseRunsTsv(
    ["measurement\t20\tpassed\t/r/r20\tsweep"].join("\t"),
  );
  const matrix = buildMatrix({
    matrixId: "m2",
    target: "local",
    startedAt: null,
    finishedAt: null,
    runs,
    lastPassingRate: 20,
    firstFailingRate: null,
    confirmation: { enabled: false },
  });

  assert.equal(matrix.lowerBoundOnly, true);
  assert.equal(matrix.confirmation.enabled, false);
  assert.deepEqual(mixedRates(runs), []);
});

test("the CLI writes matrix.json from runs.tsv", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "tn-matrix-"));
  const experimentPath = path.join(dir, "experiment.json");
  writeFileSync(experimentPath, JSON.stringify({ name: "unit" }));
  writeFileSync(path.join(dir, "runs.tsv"), `${tsv}\n`);

  execFileSync(process.execPath, [
    SCRIPT,
    "--matrix-dir",
    dir,
    "--experiment",
    experimentPath,
    "--target",
    "local",
    "--last-passing",
    "30",
    "--first-failing",
    "40",
    "--confirmation-enabled",
    "true",
    "--confirm-failing",
    "true",
  ]);

  const matrix = JSON.parse(
    readFileSync(path.join(dir, "matrix.json"), "utf8"),
  );
  assert.equal(matrix.lastPassingRate, 30);
  assert.equal(matrix.confirmation.passing.total, 3);
  assert.deepEqual(matrix.mixedRates, [30]);
});
