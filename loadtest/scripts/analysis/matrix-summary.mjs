#!/usr/bin/env node
/**
 * Build `matrix.json` from the runner's TSV log.
 *
 *   node scripts/analysis/matrix-summary.mjs --matrix-dir results/capacity-x \
 *     --experiment experiments/vm-scaling-shared.json --target local \
 *     --last-passing 160 --first-failing 180 --variant C
 *
 * The runner writes `runs.tsv`; this script owns the mapping from that log to
 * the artifact, so confirmation counts and mixed outcomes are testable without
 * running k6. Exit status 0 on success, 2 for usage errors.
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { buildMatrix, parseRunsTsv } from "../../lib/analysis/matrix.mjs";
import { parseFlags, writeJson } from "../../lib/runtime.mjs";

function usage(message) {
  if (message) process.stderr.write(`matrix-summary: ${message}\n`);
  process.stderr.write(
    "usage: matrix-summary.mjs --matrix-dir <dir> --experiment <json> --target <name>\n" +
      "         [--variant <name>] [--last-passing <rate>] [--first-failing <rate>]\n" +
      "         [--confirmation-enabled true|false] [--confirm-failing true|false]\n" +
      "         [--interleave true|false] [--started-at <iso>] [--finished-at <iso>]\n",
  );
  process.exitCode = 2;
  return 2;
}

function bool(value, fallback = false) {
  if (value === undefined) return fallback;
  return value === "true" || value === "1";
}

const { flags, error } = parseFlags(process.argv.slice(2), {
  booleans: ["help"],
});
if (error) {
  usage(error);
  process.exit(2);
}
if (flags.help) {
  usage();
  process.exit(0);
}
for (const required of ["matrix-dir", "experiment", "target"]) {
  if (!flags[required]) {
    usage(`--${required} is required`);
    process.exit(2);
  }
}

const matrixDir = path.resolve(flags["matrix-dir"]);
const experimentPath = path.resolve(flags.experiment);
const runsPath = path.join(matrixDir, "runs.tsv");
if (!existsSync(experimentPath) || !existsSync(runsPath)) {
  process.stderr.write(
    `matrix-summary: missing ${existsSync(experimentPath) ? runsPath : experimentPath}\n`,
  );
  process.exit(2);
}

const experiment = JSON.parse(readFileSync(experimentPath, "utf8"));
const runs = parseRunsTsv(readFileSync(runsPath, "utf8"));
const matrix = buildMatrix({
  matrixId: flags["matrix-id"] ?? path.basename(matrixDir),
  target: flags.target,
  variant: flags.variant ?? null,
  startedAt: flags["started-at"] ?? null,
  finishedAt: flags["finished-at"] ?? new Date().toISOString(),
  experiment,
  runs,
  lastPassingRate: flags["last-passing"] ?? null,
  firstFailingRate: flags["first-failing"] ?? null,
  confirmation: {
    enabled: bool(flags["confirmation-enabled"], true),
    confirmFailing: bool(flags["confirm-failing"]),
    interleave: bool(flags.interleave),
  },
});

writeJson(path.join(matrixDir, "matrix.json"), matrix);
process.exit(0);
