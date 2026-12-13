#!/usr/bin/env node
/**
 * Write `analysis.json` for a capacity matrix: repeat statistics per rate.
 *
 *   node scripts/analysis/analyze-matrix.mjs --matrix-dir results/capacity-.../
 *
 * Reads `matrix.json` and each run's `summary.json`. A run directory without a
 * summary is counted as missing and named, never silently dropped from the
 * denominator. Exit status 0 when the artifact was written, 2 for usage.
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { analyzeMatrix, repeatStats } from "../../lib/analysis/analysis.mjs";
import { parseFlags, writeJson } from "../../lib/runtime.mjs";

function usage(message) {
  if (message) process.stderr.write(`analyze-matrix: ${message}\n`);
  process.stderr.write(
    "usage: analyze-matrix.mjs --matrix-dir <dir> [--out <file>] [--json]\n",
  );
  process.exitCode = 2;
  return 2;
}

function readJson(file) {
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

const { flags, error } = parseFlags(process.argv.slice(2), {
  booleans: ["json", "help"],
});
if (error) {
  usage(error);
  process.exit(2);
}
if (flags.help) {
  usage();
  process.exit(0);
}
if (!flags["matrix-dir"]) {
  usage("--matrix-dir is required");
  process.exit(2);
}

const matrixDir = path.resolve(flags["matrix-dir"]);
const matrix = readJson(path.join(matrixDir, "matrix.json"));
if (!matrix) {
  process.stderr.write(`analyze-matrix: no matrix.json in ${matrixDir}\n`);
  process.exit(2);
}

const runs = [];
const missing = [];
for (const run of matrix.runs ?? []) {
  if (run.kind === "warmup") continue;
  const summary = readJson(path.join(run.dir, "summary.json"));
  if (!summary) {
    missing.push({ rate: run.rate, dir: run.dir });
    continue;
  }
  runs.push({ rate: run.rate, kind: run.kind, summary });
}

const analysis = {
  ...analyzeMatrix(matrix, { runs }),
  missing,
  generatedAt: new Date().toISOString(),
};

const out = path.resolve(flags.out ?? path.join(matrixDir, "analysis.json"));
writeJson(out, analysis);

if (flags.json) {
  process.stdout.write(`${JSON.stringify(analysis, null, 2)}\n`);
} else {
  process.stdout.write(`matrix analysis: ${matrix.matrixId}\n`);
  for (const rate of analysis.rates) {
    process.stdout.write(
      `  ${String(rate.rate ?? "-").padStart(4)}/s  ` +
        `runs ${rate.count} (pass ${rate.passed}, fail ${rate.failed}, inconclusive ${rate.inconclusive})  ` +
        `rps median ${rate.requestsPerSecond.median ?? "-"}  ` +
        `worst p95 median ${rate.worstEndpointP95Ms.median ?? "-"} ms\n`,
    );
  }
  if (missing.length > 0) {
    process.stdout.write(
      `  missing summaries: ${missing.map((entry) => `${entry.rate}/s`).join(", ")}\n`,
    );
  }
  process.stdout.write(`  artifact ${out}\n`);
}
process.exit(0);
