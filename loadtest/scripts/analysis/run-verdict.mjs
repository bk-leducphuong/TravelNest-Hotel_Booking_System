#!/usr/bin/env node
/**
 * Write `verdict.json`: performance, correctness, environment and evidence
 * verdicts kept separate, with an overall status and explicit caveats.
 *
 *   node scripts/analysis/run-verdict.mjs --run-dir results/run-x
 *   node scripts/analysis/run-verdict.mjs --run-dir results/run-x --json
 *
 * Reads only artifacts that already exist (`manifest.json`, `summary.json`,
 * `environment.json`, `verification.json`). Missing artifacts are classified,
 * never assumed: a write suite without verification is inconclusive, a read run
 * without telemetry can still pass performance with an "unexplained" caveat.
 *
 * Exit status: 0 when a verdict was written (whatever it says), 2 for usage
 * errors. The load run's exit status stays k6's; this is a separate judgment.
 */

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { validateEnvironment } from "../../lib/telemetry/environment.mjs";
import {
  buildVerdict,
  correctnessFromVerification,
  environmentFromRecord,
  evidenceFromSignals,
  performanceFromSummary,
} from "../../lib/analysis/verdict.mjs";

function usage(message) {
  if (message) process.stderr.write(`run-verdict: ${message}\n`);
  process.stderr.write(
    "usage: run-verdict.mjs --run-dir <dir> [--out <file>] [--json]\n",
  );
  process.exitCode = 2;
  return 2;
}

function parseFlags(argv) {
  const flags = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "-h" || arg === "--help") return { help: true };
    if (arg === "--json") {
      flags.json = true;
      continue;
    }
    if (!arg.startsWith("--")) return { error: `unexpected argument: ${arg}` };
    const name = arg.slice(2);
    const value = argv[index + 1];
    if (value === undefined) return { error: `--${name} needs a value` };
    flags[name] = value;
    index += 1;
  }
  return { flags };
}

function readJson(file) {
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

const { flags, error, help } = parseFlags(process.argv.slice(2));
if (help) {
  usage();
  process.exit(0);
}
if (error) usage(error);
if (!flags["run-dir"]) usage("--run-dir is required");

const runDir = path.resolve(flags["run-dir"]);
const manifest = readJson(path.join(runDir, "manifest.json"));
const summary = readJson(path.join(runDir, "summary.json"));
const environment = readJson(path.join(runDir, "environment.json"));
const verification = readJson(path.join(runDir, "verification.json"));
const telemetry = readJson(path.join(runDir, "telemetry", "summary.json"));

const suite = manifest?.suite ?? null;
const correctnessRequired = suite === "contention" || suite === "funnel" || suite === "refund";

const verdict = buildVerdict({
  runId: manifest?.runId ?? path.basename(runDir),
  dimensions: {
    performance: performanceFromSummary(summary),
    correctness: correctnessFromVerification(verification, {
      required: correctnessRequired,
    }),
    environment: environmentFromRecord(environment, validateEnvironment),
    evidence: evidenceFromSignals({ environment, telemetry }),
  },
});

const out = path.resolve(flags.out ?? path.join(runDir, "verdict.json"));
const temporary = `${out}.tmp`;
writeFileSync(temporary, `${JSON.stringify(verdict, null, 2)}\n`);
renameSync(temporary, out);

// The manifest may already be finalized (analysis needs finishedAt), so link
// the verdict explicitly instead of relying on finish-time discovery.
if (existsSync(path.join(runDir, "manifest.json"))) {
  try {
    execFileSync(
      process.execPath,
      [
        path.join(import.meta.dirname, "../run/run-record.mjs"),
        "update",
        "--run-dir",
        runDir,
        "--patch-json",
        JSON.stringify({ artifacts: { verdict: "verdict.json" } }),
      ],
      { stdio: "ignore" },
    );
  } catch {
    // A read-only artifact directory still keeps verdict.json itself.
  }
}

if (flags.json) {
  process.stdout.write(`${JSON.stringify(verdict, null, 2)}\n`);
} else {
  process.stdout.write(`run ${verdict.runId}\n`);
  for (const [name, value] of Object.entries(verdict.dimensions)) {
    const reason = value.reasons.length > 0 ? ` - ${value.reasons[0]}` : "";
    process.stdout.write(
      `  ${name.padEnd(12)} ${value.status.toUpperCase()}${reason}\n`,
    );
  }
  process.stdout.write(
    `  overall      ${verdict.overall.status.toUpperCase()}\n`,
  );
  for (const reason of verdict.overall.reasons)
    process.stdout.write(`    - ${reason}\n`);
  for (const caveat of verdict.caveats)
    process.stdout.write(`  caveat       ${caveat}\n`);
  process.stdout.write(`  artifact     ${out}\n`);
}

process.exit(0);
