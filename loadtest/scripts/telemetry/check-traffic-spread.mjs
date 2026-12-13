#!/usr/bin/env node
/**
 * Confirm that traffic actually reached every API replica.
 *
 *   node scripts/telemetry/check-traffic-spread.mjs --run-dir loadtest/results/<run>
 *   node scripts/telemetry/check-traffic-spread.mjs --since 2h --expected-replicas 1
 *
 * Reads the run's manifest for the wall-clock window and the observed replica
 * count, queries Grafana for per-pod request counts, and writes
 * `traffic-spread.json`. Exit 1 means a replica served no traffic; exit 2 means
 * the evidence could not be collected (missing gcx, ingestion not settled,
 * query error) — inconclusive, never a pass.
 *
 * `--since` is the robust form for a whole matrix: per-run windows are affected
 * by Grafana Cloud remote-write ingestion lag, which can make a recent run look
 * partially ingested. After a matrix, one `--since` query shows every pod that
 * served the experiment.
 *
 * This is the prod counterpart of the VM scraper: prod has no in-VM collector,
 * so per-pod counts come from the metrics Alloy already ships to Grafana.
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { parseFlags, printAndExit, writeJson } from "../../lib/runtime.mjs";
import { evaluateTrafficSpread } from "../../lib/telemetry/deployment.mjs";

const BOOLEANS = ["help", "json"];
const JOB = "travelnest-api";
const MIN_INGESTION_SECONDS = 300;

function usage() {
  printAndExit(
    [
      "usage: check-traffic-spread.mjs --run-dir DIR [--datasource UID]",
      "       [--min-per-pod N] [--expected-replicas N] [--json] [--out FILE]",
      "",
      "       check-traffic-spread.mjs --since 2h [--expected-replicas N]",
      "",
      'queries: sum by (pod) (increase(http_requests_total{job="travelnest-api"}[window]))',
    ].join("\n"),
  );
}

function fail(message, code = 2) {
  process.stderr.write(`check-traffic-spread: ${message}\n`);
  process.exitCode = code;
  return code;
}

function durationSeconds(value) {
  const match = /^(\d+)(s|m|h|d)$/.exec(String(value));
  if (!match) return null;
  const factors = { s: 1, m: 60, h: 3600, d: 86400 };
  return Number(match[1]) * factors[match[2]];
}

function queryGrafana(expression, { datasource }) {
  const args = ["metrics", "query", expression, "-o", "json"];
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

  if (!flags["run-dir"] && !flags.since) {
    return fail("pass --run-dir DIR or --since DURATION");
  }

  const sinceSeconds = flags.since ? durationSeconds(flags.since) : null;
  if (flags.since && !sinceSeconds) return fail("--since must look like 30m, 2h or 1d");

  const runDir = flags["run-dir"] ? path.resolve(flags["run-dir"]) : null;
  const manifestPath = runDir ? path.join(runDir, "manifest.json") : null;
  if (manifestPath && !existsSync(manifestPath)) return fail(`no manifest at ${manifestPath}`);

  const manifest = manifestPath ? JSON.parse(readFileSync(manifestPath, "utf8")) : {};

  const startedAt = flags.since
    ? new Date(Date.now() - sinceSeconds * 1000)
    : manifest.startedAt
      ? new Date(manifest.startedAt)
      : null;
  const finishedAt = flags.since
    ? new Date()
    : manifest.finishedAt
      ? new Date(manifest.finishedAt)
      : new Date();
  if (!startedAt || Number.isNaN(startedAt.getTime())) {
    return fail("manifest has no usable startedAt (or pass --since)");
  }

  const windowSeconds = flags.since
    ? sinceSeconds
    : Math.max(60, Math.ceil((finishedAt - startedAt) / 1000));

  let expression;
  if (flags.since) {
    expression = `sum by (pod) (increase(http_requests_total{job="${JOB}"}[${windowSeconds}s]))`;
  } else {
    // Evaluate at "now" with an offset onto the run: querying at finishedAt
    // immediately after the run sees only partially ingested samples.
    const offsetSeconds = Math.max(0, Math.floor((Date.now() - finishedAt.getTime()) / 1000));
    if (offsetSeconds < MIN_INGESTION_SECONDS) {
      return fail(
        `the run ended ${offsetSeconds}s ago; remote-write ingestion needs ~${MIN_INGESTION_SECONDS}s. ` +
          "Re-run this check in a few minutes, or use --since for the whole experiment " +
          "(inconclusive, not a failure).",
      );
    }
    expression = `sum by (pod) (increase(http_requests_total{job="${JOB}"}[${windowSeconds}s] offset ${offsetSeconds}s))`;
  }

  let pods;
  try {
    pods = queryGrafana(expression, { datasource: flags.datasource });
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
  const minPerPod = flags["min-per-pod"] !== undefined ? Number(flags["min-per-pod"]) : 1;

  const evaluation = evaluateTrafficSpread(pods, { expectedReplicas, minPerPod });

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
    flags.out ??
      (runDir ? path.join(runDir, "traffic-spread.json") : "loadtest/results/traffic-spread.json"),
  );
  writeJson(out, record);

  if (flags.json) {
    process.stdout.write(`${JSON.stringify(record, null, 2)}\n`);
  } else {
    const lines = [
      "",
      `traffic spread — ${manifest.runId ?? (flags.since ? `last ${flags.since}` : runDir)}`,
      "─────────────────────────────────────────────",
      `window ${windowSeconds}s  expected replicas: ${expectedReplicas ?? "unknown"}`,
      "",
      ...evaluation.pods.map(
        (entry) => `  ${entry.pod.padEnd(40)} ${String(entry.requests).padStart(8)} request(s)`,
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
