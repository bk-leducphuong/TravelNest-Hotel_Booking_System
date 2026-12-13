#!/usr/bin/env node
/**
 * Run cooperating workloads under one parent run.
 *
 *   node loadtest/scripts/run/run-mixed.mjs --target local --browsing-rate 20 \
 *     --browsing-duration 10m --hold-expiry-fixture ... --count 100
 *
 * Each child keeps its own manifest/summary/verification; `mixed.json` links
 * them under one parent id with shared start/end timestamps. The child exit
 * statuses stay visible: one failed workload does not disappear behind a
 * combined percentage.
 *
 * The mixed ratio is declared, never presented as real customer traffic.
 */

import { spawn } from "node:child_process";
import { createWriteStream, mkdirSync } from "node:fs";
import path from "node:path";
import { parseFlags, printAndExit, writeJson } from "../../lib/runtime.mjs";
import { utcStamp } from "../../lib/dates.mjs";

const BOOLEANS = [
  "help",
  "dry-run",
  "no-browsing",
  "no-hold-expiry",
  "no-refund",
];

function usage(message) {
  if (message) process.stderr.write(`run-mixed: ${message}\n`);
  process.stderr.write(
    "usage: run-mixed.mjs --target local [--browsing-rate 20] [--browsing-duration 10m]\n" +
      "         [--hold-expiry-fixture FILE --count N | --rate N --duration 60s]\n" +
      "         [--mysql-env-file FILE] [--token TOKEN] [--deadline-seconds 300]\n" +
      "         [--fault-command SHELL] [--fault-action TEXT] [--fault-target TEXT]\n" +
      "         [--refund-fixture FILE] [--parent-id ID] [--dry-run]\n",
  );
  process.exitCode = 2;
  return 2;
}

function runChild({ name, command, args, cwd, logDir, env = {} }) {
  const log = createWriteStream(path.join(logDir, `${name}.console.log`));
  const child = spawn(command, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.pipe(log);
  child.stderr.pipe(log);
  return new Promise((resolve) => {
    child.on("close", (code, signal) => {
      log.end();
      resolve({ name, code: code ?? -1, signal: signal ?? null });
    });
  });
}

const { flags, error } = parseFlags(process.argv.slice(2), {
  booleans: BOOLEANS,
});
if (error) {
  usage(error);
  process.exit(2);
}
if (flags.help) {
  usage();
  process.exit(0);
}
if (!flags.target) {
  usage("--target is required (prod is never an implicit default)");
  process.exit(2);
}

const target = flags.target;
const browsingRate = Number(flags["browsing-rate"] ?? 20);
const browsingDuration = flags["browsing-duration"] ?? "10m";
const parentId = flags["parent-id"] ?? `mixed-${utcStamp()}`;
const resultsRoot = path.resolve(
  flags["results-root"] ?? path.resolve(import.meta.dirname, "..", "..", "results"),
);
const parentDir = path.join(resultsRoot, parentId);
const holdFixture = flags["hold-expiry-fixture"] ?? null;
const refundFixture = flags["refund-fixture"] ?? null;

if (
  !flags["no-browsing"] &&
  (!Number.isFinite(browsingRate) || browsingRate <= 0)
) {
  usage("--browsing-rate must be positive");
}

const children = [];
if (flags["no-browsing"] !== true) {
  children.push({
    name: "browsing",
    command: path.join(import.meta.dirname, "../run.sh"),
    args: [
      "--target",
      target,
      "--profile",
      "capacity",
      "--rate",
      String(browsingRate),
      "--duration",
      browsingDuration,
      "--run-id",
      `${parentId}-browsing`,
      "--results-root",
      path.join(parentDir, "browsing"),
    ],
  });
}
if (holdFixture && flags["no-hold-expiry"] !== true) {
  children.push({
    name: "hold-expiry",
    command: process.execPath,
    args: [
      path.join(import.meta.dirname, "run-hold-expiry.mjs"),
      "--fixture",
      holdFixture,
      "--out-dir",
      path.join(parentDir, "hold-expiry"),
      ...(flags.count ? ["--count", String(flags.count)] : []),
      ...(flags.rate ? ["--rate", String(flags.rate)] : []),
      ...(flags.duration ? ["--duration", String(flags.duration)] : []),
      ...(flags["base-url"] ? ["--base-url", flags["base-url"]] : []),
      ...(flags["mysql-env-file"]
        ? ["--mysql-env-file", flags["mysql-env-file"]]
        : []),
      ...(flags.token ? ["--token", flags.token] : []),
      ...(flags["deadline-seconds"]
        ? ["--deadline-seconds", String(flags["deadline-seconds"])]
        : []),
      ...(flags["fault-command"]
        ? ["--fault-command", flags["fault-command"]]
        : []),
      ...(flags["fault-action"]
        ? ["--fault-action", flags["fault-action"]]
        : []),
      ...(flags["fault-target"]
        ? ["--fault-target", flags["fault-target"]]
        : []),
    ],
  });
}
if (refundFixture && flags["no-refund"] !== true) {
  children.push({
    name: "refund",
    command: path.join(import.meta.dirname, "run-refund.sh"),
    args: [
      "--target",
      target,
      "--fixture",
      refundFixture,
      "--run-id",
      `${parentId}-refund`,
      "--results-root",
      path.join(parentDir, "refund"),
    ],
  });
}

if (children.length === 0) {
  usage("nothing to run: enable browsing, hold-expiry or refund");
  process.exit(2);
}

if (flags["dry-run"]) {
  printAndExit([
    `mixed plan: ${parentId}`,
    `  target       ${target}`,
    `  parent       ${parentDir}/`,
    ...children.map(
      (child) =>
        `  child        ${child.name}: ${child.command} ${child.args.join(" ")}`,
    ),
    "  note         rates are declared inputs, not a model of real customer traffic",
    "",
    "dry run: nothing was started.",
  ]);
  process.exit(0);
}

mkdirSync(parentDir, { recursive: true });
const startedAt = new Date().toISOString();
process.stdout.write(
  `mixed run ${parentId}: ${children.length} child workload(s)\n`,
);

const results = await Promise.all(
  children.map((child) =>
    runChild({
      ...child,
      cwd: path.resolve(import.meta.dirname, "..", "..", ".."),
      logDir: parentDir,
    }),
  ),
);
const finishedAt = new Date().toISOString();

const summary = {
  schemaVersion: 1,
  parentId,
  target,
  startedAt,
  finishedAt,
  declared: {
    browsingRatePerSecond: flags["no-browsing"] ? null : browsingRate,
    browsingDuration: flags["no-browsing"] ? null : browsingDuration,
    holdExpiryFixture: holdFixture,
    refundFixture,
  },
  children: results.map((result) => ({
    name: result.name,
    exitCode: result.code,
    signal: result.signal,
    ok: result.code === 0,
    dir: path.join(parentDir, result.name),
    console: path.join(parentDir, `${result.name}.console.log`),
  })),
  ok: results.every((result) => result.code === 0),
};
writeJson(path.join(parentDir, "mixed.json"), summary);

process.stdout.write(
  `mixed: ${summary.ok ? "PASS" : "FAIL"} -> ${parentDir}/mixed.json\n`,
);
process.exit(summary.ok ? 0 : 1);
