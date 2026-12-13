#!/usr/bin/env node
/**
 * Attach collector files to a run as `telemetry/`, summarize them, and link the
 * artifact in the manifest.
 *
 *   node scripts/telemetry/attach-telemetry.mjs --run-dir results/run-x telemetry-a.jsonl
 *   node scripts/telemetry/attach-telemetry.mjs --run-dir results/run-x \
 *     /tmp/tn-telemetry/*.jsonl /tmp/tn-metrics/*.jsonl
 *
 * Raw files are copied (never moved) so the collector's own copy stays intact.
 * The summary uses the run's manifest window, so one file spanning warm-up and
 * several rate steps can be attached to the specific step it belongs to.
 *
 * Exit status: 0 when the artifact was written, 2 for usage errors, 1 when a
 * file is unreadable or contains invalid JSONL.
 */

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { summarizeTelemetry } from "../../lib/telemetry/telemetry.mjs";

function usage(message) {
  if (message) process.stderr.write(`attach-telemetry: ${message}\n`);
  process.stderr.write(
    "usage: attach-telemetry.mjs --run-dir <dir> [--json] <telemetry.jsonl>...\n",
  );
  process.exitCode = 2;
  return 2;
}

function readSamples(file) {
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line, index) => {
      try {
        return JSON.parse(line);
      } catch (error) {
        throw new Error(
          `${file}:${index + 1} is not valid JSON: ${error.message}`,
        );
      }
    });
}

const args = process.argv.slice(2);
const json = args.includes("--json");
const runDirIndex = args.indexOf("--run-dir");
const runDir = runDirIndex === -1 ? null : args[runDirIndex + 1];
if (!runDir) usage("--run-dir is required");

const files = args.filter((arg, index) => {
  if (arg === "--json" || arg === "--run-dir") return false;
  if (runDirIndex !== -1 && index === runDirIndex + 1) return false;
  return true;
});
if (files.length === 0) usage("at least one telemetry file is required");

const runPath = path.resolve(runDir);
const manifestPath = path.join(runPath, "manifest.json");
if (!existsSync(manifestPath)) {
  process.stderr.write(`attach-telemetry: no manifest at ${manifestPath}\n`);
  process.exit(1);
}
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const window = { from: manifest.startedAt, to: manifest.finishedAt };

const telemetryDir = path.join(runPath, "telemetry");
mkdirSync(telemetryDir, { recursive: true });

for (const file of files) {
  if (!existsSync(file)) {
    process.stderr.write(`attach-telemetry: missing ${file}\n`);
    process.exit(1);
  }
  copyFileSync(file, path.join(telemetryDir, path.basename(file)));
}

// Re-summarize everything in the directory, not just this call's files: a run
// may attach the generator inline and other collectors later.
const attached = readdirSync(telemetryDir)
  .filter((name) => name.endsWith(".jsonl"))
  .sort();
const samples = attached.flatMap((name) =>
  readSamples(path.join(telemetryDir, name)),
);

const summary = summarizeTelemetry(samples, window);
const summaryPath = path.join(telemetryDir, "summary.json");
const temporary = `${summaryPath}.tmp`;
writeFileSync(temporary, `${JSON.stringify(summary, null, 2)}\n`);
renameSync(temporary, summaryPath);

execFileSync(
  process.execPath,
  [
    path.join(
      path.dirname(new URL(import.meta.url).pathname),
      "../run/run-record.mjs",
    ),
    "update",
    "--run-dir",
    runPath,
    "--patch-json",
    JSON.stringify({ artifacts: { telemetry: "telemetry/" } }),
  ],
  { stdio: "ignore" },
);

if (json) {
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
} else {
  process.stdout.write(
    `telemetry: ${files.length} file(s) -> ${summaryPath}\n`,
  );
  for (const [name, value] of Object.entries(summary.sources)) {
    process.stdout.write(
      `  ${name.padEnd(10)} ${value.status.toUpperCase()}\n`,
    );
  }
  process.stdout.write(
    `  missing    ${summary.missing.length > 0 ? summary.missing.join(", ") : "none"}\n`,
  );
}
process.exit(0);
