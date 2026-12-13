import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const LOADTEST_ROOT = path.resolve(import.meta.dirname, "..");

const STUB = `#!/usr/bin/env bash
set -euo pipefail
rate=""
run_id=""
root=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --rate) rate="$2"; shift 2 ;;
    --run-id) run_id="$2"; shift 2 ;;
    --results-root) root="$2"; shift 2 ;;
    *) shift ;;
  esac
done
dir="$root/$run_id"
mkdir -p "$dir"
status="passed"
exit_code=0
if [[ "$rate" -ge 40 ]]; then status="failed"; exit_code=99; fi
cat >"$dir/manifest.json" <<JSON
{"runId":"$run_id","suite":"read","profile":"capacity","target":{"name":"local","baseUrl":"http://localhost:3000"},"generator":{"name":"local"},"workload":{"dataset":"fixed","cities":["Hanoi"],"windows":[],"mixVersion":1},"commit":{"sha":"test"},"k6":{"image":"grafana/k6:2.4.0"},"deployment":{},"startedAt":"2026-12-06T10:00:00.000Z","finishedAt":"2026-12-06T10:01:00.000Z"}
JSON
cat >"$dir/summary.json" <<JSON
{"run":{"runId":"$run_id","profile":"capacity"},"offered":{"ratePerSecond":$rate,"duration":"60s"},"achieved":{"requests":1000,"requestsPerSecond":$rate,"droppedIterations":0,"failureRate":0},"endpoints":[],"verdict":{"status":"$( [[ "$status" == "passed" ]] && echo pass || echo fail)","reasons":[]}}
JSON
exit "$exit_code"
`;

test("the matrix runner confirms both sides of the first failing rate", () => {
  const root = mkdtempSync(path.join(tmpdir(), "tn-matrix-run-"));
  const loadtest = path.join(root, "loadtest");
  cpSync(LOADTEST_ROOT, loadtest, {
    recursive: true,
    filter: (source) =>
      !source.includes(`${path.sep}results`) &&
      !source.includes(`${path.sep}tests`),
  });
  writeFileSync(path.join(loadtest, "scripts", "run.sh"), STUB);
  chmodSync(path.join(loadtest, "scripts", "run.sh"), 0o755);

  const experiment = path.join(loadtest, "experiments", "unit-confirm.json");
  writeFileSync(
    experiment,
    JSON.stringify({
      schemaVersion: 2,
      name: "unit-confirm",
      suite: "read",
      profile: "capacity",
      target: "local",
      rates: [10, 20, 40],
      measurement: { duration: "1m", timeUnit: "1s" },
      warmup: { enabled: true, rate: 5, duration: "30s" },
      candidateRepeats: 3,
      confirmation: { enabled: true, confirmFailing: true, interleave: true },
      stopOnFailure: true,
      workload: { dataset: "fixed" },
    }),
  );

  execFileSync(
    path.join(loadtest, "scripts", "run/run-matrix.sh"),
    ["--target", "local", "--experiment", experiment],
    { cwd: root, stdio: "pipe" },
  );

  const matrixDir = path.join(
    loadtest,
    "results",
    readdirSync(path.join(loadtest, "results"))[0],
  );
  const matrix = JSON.parse(
    readFileSync(path.join(matrixDir, "matrix.json"), "utf8"),
  );
  assert.equal(matrix.lastPassingRate, 20);
  assert.equal(matrix.firstFailingRate, 40);
  assert.deepEqual(matrix.confirmation.passing, {
    rate: 20,
    total: 3,
    confirmations: 2,
    passed: 3,
    failed: 0,
  });
  assert.deepEqual(matrix.confirmation.failing, {
    rate: 40,
    total: 3,
    confirmations: 2,
    passed: 0,
    failed: 3,
  });
  assert.deepEqual(matrix.mixedRates, []);

  const runs = readFileSync(path.join(matrixDir, "runs.tsv"), "utf8")
    .trim()
    .split("\n");
  assert.equal(runs.length, 8); // warm-up + 3 sweep + 2 passing + 2 failing
  assert.ok(
    JSON.parse(readFileSync(path.join(matrixDir, "analysis.json"), "utf8"))
      .rates.length >= 3,
  );
});
