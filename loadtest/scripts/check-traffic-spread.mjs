#!/usr/bin/env node
/**
 * Confirm that traffic actually reached every API replica in a run window.
 *
 *   node scripts/check-traffic-spread.mjs --run-dir loadtest/results/<run>
 *   node scripts/check-traffic-spread.mjs --run-dir ... --datasource <uid> --min-per-pod 1
 *
 * Reads the run's manifest for the wall-clock window and the observed replica
 * count, queries Grafana for per-pod request counts, and writes
 * `<run>/traffic-spread.json`. Exit 1 means a replica served no traffic; exit 2
 * means the evidence could not be collected (missing gcx, query error) — that is
 * inconclusive, never a pass.
 *
 * This is the prod counterpart of the VM scraper: prod has no in-VM collector,
 * so per-pod counts come from the metrics Alloy already ships to Grafana.
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  parseFlags,
  printAndExit,
  requireFlag,
  writeJson,
} from "../lib/runtime.mjs";
import { evaluateTrafficSpread } from "../lib/deployment.mjs";

const BOOLEANS = ["help", "json"];
const JOB = "travelnest-api";

function usage() {
  printAndExit(
    [
      "usage: check-traffic-spread.mjs --run-dir DIR [--datasource UID]",
      "       [--min-per-pod N] [--expected-replicas N] [--json] [--out FILE]",
      "",
      'queries: sum by (pod) (increase(http_requests_total{job="travelnest-api"}[<window>s]))',
    ].join("\n"),
  );
}

function fail(message, code = 2) {
  process.stderr.write(`check-traffic-spread: ${message}\n`);
  process.exitCode = code;
  return code;
}

function queryGrafana(expression, { at, datasource }) {
  const args = ["metrics", "query", expression, "-o", "json", "--time", at];
  if (datasource) args.push("-d", datasource);

  const output = execFileSync("gcx", args, {
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  });
  const parsed = JSON.parse(output);
  const result = parsed?.data?.result;
  if (!Array.isArray(result)) {
    throw new Error("unexpected Grafana response: data.result is missing");
  }
  return result.map((entry) => ({
    pod: entry?.metric?.pod ?? "(unknown)",
    requests: Number(entry?.value?.[1] ?? 0),
  }));
}

function main(argv) {
  const { flags, error } = parseFlags(argv, { booleans: BOOLEANS });
  if (error) return fail(error);
  if (flags.help) return usage();

  const runDir = path.resolve(
    requireFlag(flags, "run-dir", "--run-dir is required"),
  );
  const manifestPath = path.join(runDir, "manifest.json");
  if (!existsSync(manifestPath)) return fail(`no manifest at ${manifestPath}`);

  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const startedAt = manifest.startedAt ? new Date(manifest.startedAt) : null;
  const finishedAt = manifest.finishedAt
    ? new Date(manifest.finishedAt)
    : new Date();
  if (!startedAt || Number.isNaN(startedAt.getTime())) {
    return fail("manifest has no usable startedAt");
  }

  const windowSeconds = Math.max(
    60,
    Math.ceil((finishedAt - startedAt) / 1000),
  );
  const expression = `sum by (pod) (increase(http_requests_total{job="${JOB}"}[${windowSeconds}s]))`;

  let pods;
  try {
    pods = queryGrafana(expression, {
      at: finishedAt.toISOString(),
      datasource: flags.datasource,
    });
  } catch (error) {
    return fail(
      `could not query Grafana: ${error.message}. Per-replica traffic is unverified (inconclusive).`,
    );
  }

  const expectedReplicas =
    flags["expected-replicas"] !== undefined
      ? Number(flags["expected-replicas"])
      : Number.isInteger(manifest.deployment?.replicas)
        ? manifest.deployment.replicas
        : null;
  const minPerPod =
    flags["min-per-pod"] !== undefined ? Number(flags["min-per-pod"]) : 1;

  const evaluation = evaluateTrafficSpread(pods, {
    expectedReplicas,
    minPerPod,
  });

  const record = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    runId: manifest.runId ?? null,
    window: {
      from: startedAt.toISOString(),
      to: finishedAt.toISOString(),
      seconds: windowSeconds,
    },
    query: expression,
    ...evaluation,
  };

  const out = path.resolve(
    flags.out ?? path.join(runDir, "traffic-spread.json"),
  );
  writeJson(out, record);

  try {
    execFileSync(
      process.execPath,
      [
        path.join(import.meta.dirname, "run-record.mjs"),
        "update",
        "--run-dir",
        runDir,
        "--patch-json",
        JSON.stringify({ artifacts: { trafficSpread: "traffic-spread.json" } }),
      ],
      { stdio: "ignore" },
    );
  } catch {
    // A read-only run directory still keeps the evidence file itself.
  }

  if (flags.json) {
    process.stdout.write(`${JSON.stringify(record, null, 2)}\n`);
  } else {
    const lines = [
      "",
      `traffic spread — ${manifest.runId ?? runDir}`,
      "─────────────────────────────────────────────",
      `window ${windowSeconds}s  expected replicas: ${expectedReplicas ?? "unknown"}`,
      "",
      ...evaluation.pods.map(
        (entry) =>
          `  ${entry.pod.padEnd(40)} ${String(entry.requests).padStart(8)} request(s)`,
      ),
      "",
      `verdict      ${evaluation.ok ? "PASS" : "FAIL"}`,
      ...evaluation.reasons.map((reason) => `  - ${reason}`),
      "",
      `written      ${out}`,
      "",
    ];
    process.stdout.write(`${lines.join("\n")}\n`);
  }

  return evaluation.ok ? 0 : 1;
}

try {
  process.exitCode = main(process.argv.slice(2)) ?? 0;
} catch (error) {
  process.stderr.write(`check-traffic-spread: ${error.message}\n`);
  process.exitCode = 2;
}
