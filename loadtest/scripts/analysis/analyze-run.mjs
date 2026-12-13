#!/usr/bin/env node
/**
 * Write `analysis.json` for one run.
 *
 *   node scripts/analysis/analyze-run.mjs --run-dir results/run-x
 *   node scripts/analysis/analyze-run.mjs --run-dir results/run-x --json
 *
 * Inputs are artifacts already on disk. Missing inputs produce an explicit
 * `unavailable` section with the reason, so an old run can be re-analyzed
 * without pretending it had per-pod telemetry. Exit status is 0 whenever the
 * artifact was written; 2 for usage errors.
 */

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { buildAnalysis } from "../../lib/analysis/analysis.mjs";
import { parseFlags, writeJson } from "../../lib/runtime.mjs";

function usage(message) {
  if (message) process.stderr.write(`analyze-run: ${message}\n`);
  process.stderr.write(
    "usage: analyze-run.mjs --run-dir <dir> [--out <file>] [--json]\n",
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

function recoveryEnvelope() {
  const raw = process.env.LOADTEST_RECOVERY_ENVELOPE;
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (parseError) {
    process.stderr.write(
      `analyze-run: ignoring invalid LOADTEST_RECOVERY_ENVELOPE: ${parseError.message}\n`,
    );
    return null;
  }
}

function readJsonl(file) {
  const samples = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (line.trim() === "") continue;
    try {
      samples.push(JSON.parse(line));
    } catch {
      // A truncated final line from an interrupted collector is missing data,
      // not a reason to discard every good sample in the file.
    }
  }
  return samples;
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
if (!flags["run-dir"]) {
  usage("--run-dir is required");
  process.exit(2);
}

const runDir = path.resolve(flags["run-dir"]);

const manifest = readJson(path.join(runDir, "manifest.json"));
const summary = readJson(path.join(runDir, "summary.json"));
const phases = readJson(path.join(runDir, "phases.json"));
const faults = readJson(path.join(runDir, "faults.json"));
const verification = readJson(path.join(runDir, "verification.json"));
const telemetry = readJson(path.join(runDir, "telemetry", "summary.json"));

let apiSamples = [];
const telemetryDir = path.join(runDir, "telemetry");
if (existsSync(telemetryDir)) {
  for (const name of readdirSync(telemetryDir)) {
    if (!name.endsWith(".jsonl")) continue;
    for (const sample of readJsonl(path.join(telemetryDir, name))) {
      if (typeof sample.metrics === "string") apiSamples.push(sample);
    }
  }
}

const analysis = buildAnalysis({
  manifest,
  summary,
  phases,
  apiSamples,
  telemetry,
  faults,
  verification,
  recoveryEnvelope: recoveryEnvelope(),
});

const out = path.resolve(flags.out ?? path.join(runDir, "analysis.json"));
writeJson(out, analysis);

execFileSync(
  process.execPath,
  [
    path.join(import.meta.dirname, "../run/run-record.mjs"),
    "update",
    "--run-dir",
    runDir,
    "--patch-json",
    JSON.stringify({ artifacts: { analysis: "analysis.json" } }),
  ],
  { stdio: "ignore" },
);

if (flags.json) {
  process.stdout.write(`${JSON.stringify(analysis, null, 2)}\n`);
} else {
  const api = analysis.steadyState.api;
  process.stdout.write(
    `analysis: ${analysis.runId ?? path.basename(runDir)}\n`,
  );
  process.stdout.write(
    `  steady-state ${analysis.steadyState.basis}` +
      (analysis.steadyState.from
        ? ` (${analysis.steadyState.from} → ${analysis.steadyState.to}, ${Math.round(
            analysis.steadyState.seconds,
          )}s)`
        : "") +
      "\n",
  );
  process.stdout.write(
    `  api          ${api.status.toUpperCase()}` +
      (api.status === "observed"
        ? `: ${api.intervals} intervals, ${api.meanRps?.toFixed?.(1) ?? "-"}/s mean, p95 ${api.p95Ms?.toFixed?.(0) ?? "-"} ms`
        : ` - ${api.detail}`) +
      "\n",
  );
  process.stdout.write(
    `  recovery     ${analysis.recovery.status.toUpperCase()}` +
      (analysis.recovery.faults?.length
        ? ` (${analysis.recovery.faults.map((fault) => `${fault.id ?? fault.action}: ${fault.status}`).join(", ")})`
        : "") +
      "\n",
  );
  process.stdout.write(`  artifact     ${out}\n`);
}
process.exit(0);
