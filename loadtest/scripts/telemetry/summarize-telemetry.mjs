#!/usr/bin/env node
/**
 * Summarize the worker/MySQL/Redis/container samples from
 * `scripts/telemetry/vm-telemetry-collector.sh`.
 *
 *   node scripts/telemetry/summarize-telemetry.mjs results/run-x/telemetry/*.jsonl
 *   node scripts/telemetry/summarize-telemetry.mjs telemetry.jsonl --run-dir results/run-x
 *   node scripts/telemetry/summarize-telemetry.mjs --json telemetry.jsonl
 *
 * `--run-dir` restricts the window to that run's `manifest.json`
 * (`startedAt`..`finishedAt`), which is how one collector file spanning several
 * rate steps is separated per step.
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { summarizeTelemetry } from "../../lib/telemetry/telemetry.mjs";

function usage(message) {
  if (message) process.stderr.write(`summarize-telemetry: ${message}\n`);
  process.stderr.write(
    "usage: summarize-telemetry.mjs [--json] [--run-dir <dir>] <telemetry.jsonl>...\n",
  );
  process.exitCode = 2;
  return 2;
}

function readSamples(file) {
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line));
}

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
  if (arg === "--json" || arg === "--markdown" || arg === "--run-dir")
    return false;
  if (runDirIndex !== -1 && index === runDirIndex + 1) return false;
  return true;
});
if (files.length === 0) usage("at least one telemetry file is required");

let window = {};
if (runDir) {
  try {
    window = windowFromRunDir(runDir);
  } catch (error) {
    process.stderr.write(`summarize-telemetry: ${error.message}\n`);
    process.exit(1);
  }
}

const samples = files.flatMap(readSamples);
const summary = summarizeTelemetry(samples, window);

if (format === "json") {
  process.stdout.write(`${JSON.stringify({ window, ...summary }, null, 2)}\n`);
} else {
  const round = (value, digits = 1) =>
    value === null || value === undefined
      ? "n/a"
      : Number(value).toFixed(digits);

  process.stdout.write(
    `window ${summary.window.from ?? "n/a"} -> ${summary.window.to ?? "n/a"}\n\n`,
  );
  process.stdout.write("| source | status | samples | key numbers |\n");
  process.stdout.write("| --- | --- | ---: | --- |\n");

  const worker = summary.sources.worker;
  process.stdout.write(
    `| worker | ${worker.status} | ${worker.samples ?? 0} | ` +
      (worker.status === "observed"
        ? `cpu ${round(worker.cpuCores, 2)} cores, eventloop p99 ${round(worker.eventloopP99MaxMs)} ms, ` +
          `pool waiting ${worker.poolWaitingMax}, queue waiting ` +
          `${worker.queuesMax ? worker.queuesMax.waiting : "n/a (metric absent)"} |`
        : `${worker.detail} |`) +
      "\n",
  );

  const mysql = summary.sources.mysql;
  process.stdout.write(
    `| mysql | ${mysql.status} | ${mysql.samples ?? 0} | ` +
      (mysql.status === "observed"
        ? `threads running ${mysql.threadsRunningMax}, connected ${mysql.threadsConnectedMax}, ` +
          `qps ${round(mysql.queriesPerSecond)}, slow ${mysql.slowQueries ?? "n/a"}, ` +
          `lock waits ${mysql.rowLockWaits ?? "n/a"}, deadlocks ${mysql.deadlocks ?? "n/a"}, ` +
          `buffer hit ${mysql.bufferPoolHitRatio == null ? "n/a" : `${round(mysql.bufferPoolHitRatio * 100)}%`}, ` +
          `restarts ${mysql.restarts} |`
        : `${mysql.detail} |`) +
      "\n",
  );

  const redis = summary.sources.redis;
  process.stdout.write(
    `| redis | ${redis.status} | ${redis.samples ?? 0} | ` +
      (redis.status === "observed"
        ? `memory ${round(redis.usedMemoryMaxMb)} MB, clients ${redis.connectedClientsMax} |`
        : `${redis.detail} |`) +
      "\n",
  );

  const containers = summary.sources.containers;
  process.stdout.write(
    `| containers | ${containers.status} | ${containers.samples ?? 0} | ` +
      (containers.status === "observed"
        ? `${Object.keys(containers.pods).length} pods, worst cpu ` +
          `${Math.max(0, ...Object.values(containers.pods).map((pod) => pod.cpuMillicores ?? 0))}m |`
        : `${containers.detail} |`) +
      "\n",
  );

  const node = summary.sources.node;
  process.stdout.write(
    `| node | ${node.status} | ${node.samples ?? 0} | ` +
      (node.status === "observed"
        ? `cpu busy ${node.cpuBusyFraction == null ? "n/a" : `${round(node.cpuBusyFraction * 100)}%`}, ` +
          `load1 ${round(node.load1Max, 2)}, mem available ${node.memoryAvailableMinFraction == null ? "n/a" : `${round(node.memoryAvailableMinFraction * 100)}%`}, ` +
          `disk ${round(node.diskUsedPercentMax)}%, ` +
          `throttled ${node.cgroupThrottle?.fraction == null ? "n/a" : `${round(node.cgroupThrottle.fraction * 100)}%`}, ` +
          `oom ${node.cgroupOomKills ?? "n/a"} |`
        : `${node.detail} |`) +
      "\n",
  );

  const pods = summary.sources.pods;
  process.stdout.write(
    `| pods | ${pods.status} | ${pods.samples ?? 0} | ` +
      (pods.status === "observed"
        ? `${pods.podsObserved} pods, restarted ${pods.restartedPods.length > 0 ? pods.restartedPods.join(",") : "none"}, ` +
          `not ready ${pods.notReadyPods.length > 0 ? pods.notReadyPods.join(",") : "none"}, ` +
          `worst restarts ${pods.worstRestarts} |`
        : `${pods.detail} |`) +
      "\n",
  );

  const generator = summary.sources.generator;
  process.stdout.write(
    `| generator | ${generator.status} | ${generator.samples ?? 0} | ` +
      (generator.status === "observed"
        ? `cpu ${round(generator.cpuPercentMax)}%, rss ${round(generator.memMaxMb)} MB, load1 ${round(generator.load1Max, 2)} |`
        : `${generator.detail} |`) +
      "\n",
  );

  process.stdout.write(
    `\nmissing: ${summary.missing.length > 0 ? summary.missing.join(", ") : "none"}\n`,
  );
}
