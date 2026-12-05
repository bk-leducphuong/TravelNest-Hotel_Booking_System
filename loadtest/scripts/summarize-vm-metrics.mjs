#!/usr/bin/env node
/**
 * Summarize the per-pod samples collected by `vm-metrics-scraper.sh`.
 *
 *   node scripts/summarize-vm-metrics.mjs results/vm-A/metrics-A.jsonl
 *   node scripts/summarize-vm-metrics.mjs results/.../metrics-A.jsonl \
 *     --run-dir results/capacity-.../r30
 *   node scripts/summarize-vm-metrics.mjs --json metrics-A.jsonl metrics-B.jsonl
 *
 * `--run-dir` narrows the window to that run's `manifest.json`
 * (`startedAt`..`finishedAt`), which is how a matrix rate step is separated from
 * the warm-up and the neighbouring rates in one continuous scrape file.
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { summarizeMetrics, toMarkdown } from "../lib/vm-metrics.mjs";

function usage(message) {
  if (message) process.stderr.write(`summarize-vm-metrics: ${message}\n`);
  process.stderr.write(
    "usage: summarize-vm-metrics.mjs [--json|--markdown] [--run-dir <dir>] <metrics.jsonl>...\n",
  );
  process.exitCode = 2;
  return 2;
}

function readSamples(file) {
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line))
    .filter((entry) => typeof entry.metrics === "string");
}

/** Window from a run manifest, or `{}` when the manifest has no timestamps. */
function windowFromRunDir(runDir) {
  const manifestPath = path.join(runDir, "manifest.json");
  if (!existsSync(manifestPath)) throw new Error(`missing ${manifestPath}`);
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  return { from: manifest.startedAt, to: manifest.finishedAt };
}

const args = process.argv.slice(2);
const format = args.includes("--json") ? "json" : "markdown";
const runDirIndex = args.indexOf("--run-dir");
const runDir = runDirIndex === -1 ? null : args[runDirIndex + 1];

if (runDirIndex !== -1 && !runDir) usage("--run-dir needs a directory");

const files = args.filter((arg, index) => {
  if (arg === "--json" || arg === "--markdown") return false;
  if (arg === "--run-dir") return false;
  if (runDirIndex !== -1 && index === runDirIndex + 1) return false;
  return true;
});

if (files.length === 0) usage("at least one metrics file is required");

let window = {};
if (runDir) {
  try {
    window = windowFromRunDir(runDir);
  } catch (error) {
    process.stderr.write(`summarize-vm-metrics: ${error.message}\n`);
    process.exit(1);
  }
}

// Files are summarized independently: one scrape file is one configuration, and
// merging two would silently mix replicas from different deployments.
const summaries = files.map((file) => {
  const samples = readSamples(file);
  if (samples.length === 0) throw new Error(`no metric samples in ${file}`);
  return { file, summary: summarizeMetrics(samples, window) };
});

if (format === "json") {
  process.stdout.write(
    `${JSON.stringify({ window, runs: summaries }, null, 2)}\n`,
  );
} else {
  for (const { file, summary } of summaries) {
    process.stdout.write(`### ${path.basename(file)}\n`);
    process.stdout.write(
      `window ${summary.window.from} → ${summary.window.to} (${summary.window.seconds.toFixed(0)}s)\n\n`,
    );
    process.stdout.write(`${toMarkdown(summary)}\n\n`);
    process.stdout.write(
      `server histogram: p95 ${summary.totals.p95Ms.toFixed(1)} ms, ` +
        `p99 ${summary.totals.p99Ms.toFixed(1)} ms, ` +
        `errors ${summary.totals.errors}/${summary.totals.requests}\n\n`,
    );
  }
}
