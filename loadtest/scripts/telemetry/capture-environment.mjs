#!/usr/bin/env node
/**
 * Capture the observed environment for a run into `environment.json`.
 *
 *   node scripts/telemetry/capture-environment.mjs --out results/run-x/environment.json
 *   node scripts/telemetry/capture-environment.mjs --out env.json --namespace travelnest \
 *     --declared '{"replicas":1,"resources":{"cpu":"1"}}' \
 *     --generator '{"name":"host-k6","cpuset":"12-19"}' \
 *     --telemetry '{"api":"observed","mysql":"unavailable"}'
 *
 * Reads only workload specs and node status; never secret contents. A missing
 * cluster or missing `kubectl` is recorded as `unavailable` with a reason, not
 * as an empty environment, and still exits 0: the run should not fail because
 * its diagnostic capture could not be taken.
 *
 * Exit status: 0 when a valid record was written, 2 for usage errors.
 */

import { execFileSync } from "node:child_process";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  buildEnvironmentRecord,
  summarizeNode,
  summarizeStatefulWorkload,
  summarizeWorkload,
  validateEnvironment,
} from "../../lib/telemetry/environment.mjs";

function usage(message) {
  if (message) process.stderr.write(`capture-environment: ${message}\n`);
  process.stderr.write(
    "usage: capture-environment.mjs --out <file> [--namespace <ns>] [--kubectl <cmd>]\n" +
      "         [--declared <json|file>] [--generator <json>] [--telemetry <json>]\n" +
      "         [--timeout-ms <ms>]\n",
  );
  process.exitCode = 2;
  return 2;
}

function parseFlags(argv) {
  const flags = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "-h" || arg === "--help") return { help: true };
    if (!arg.startsWith("--")) return { error: `unexpected argument: ${arg}` };
    const name = arg.slice(2);
    const value = argv[index + 1];
    if (value === undefined) return { error: `--${name} needs a value` };
    flags[name] = value;
    index += 1;
  }
  return { flags };
}

function parseJsonOption(value, label) {
  if (value === undefined) return undefined;
  try {
    const text = value.trim().startsWith("{")
      ? value
      : readFileSync(value, "utf8");
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`--${label} is not valid JSON: ${error.message}`);
  }
}

function kubernetesReader(kubectl, namespace, timeout) {
  return (kind, name) => {
    const args = [...(namespace ? ["-n", namespace] : []), "get", kind];
    if (name) args.push(name);
    args.push("-o", "json");
    try {
      return {
        ok: true,
        value: JSON.parse(
          execFileSync(kubectl, args, {
            encoding: "utf8",
            timeout,
            stdio: ["ignore", "pipe", "pipe"],
          }),
        ),
      };
    } catch (error) {
      const detail = String(error.stderr ?? error.message ?? "kubectl failed")
        .split("\n")
        .find((line) => line.trim() !== "");
      return { ok: false, detail: detail ?? "kubectl failed" };
    }
  };
}

const { flags, error, help } = parseFlags(process.argv.slice(2));
if (help) {
  usage();
  process.exit(0);
}
if (error) usage(error);
if (!flags.out) usage("--out is required");

let declared;
let generator;
let telemetry;
try {
  declared = parseJsonOption(flags.declared, "declared") ?? {};
  generator = parseJsonOption(flags.generator, "generator") ?? null;
  telemetry = parseJsonOption(flags.telemetry, "telemetry") ?? {};
} catch (parseError) {
  usage(parseError.message);
}

const kubectl = flags.kubectl ?? process.env.LOADTEST_KUBECTL ?? "kubectl";
const namespace =
  flags.namespace ?? process.env.LOADTEST_NAMESPACE ?? "travelnest";
const timeout = Number(flags["timeout-ms"] ?? 15000);
const get = kubernetesReader(
  kubectl,
  namespace,
  Number.isFinite(timeout) ? timeout : 15000,
);

const api = get("deployment", "api");
const worker = get("deployment", "worker");
const mysql = get("statefulset", "mysql");
const redis = get("statefulset", "redis");
const nodes = get("nodes");

// Resolve only ConfigMaps referenced by these workloads; never fetch Secrets.
const configMaps = {};
for (const workload of [api, worker]) {
  if (!workload.ok) continue;
  const container = workload.value.spec?.template?.spec?.containers?.[0] ?? {};
  const names = [
    ...(container.envFrom ?? []).map((entry) => entry.configMapRef?.name),
    ...(container.env ?? []).map((entry) => entry.valueFrom?.configMapKeyRef?.name),
  ].filter(Boolean);
  for (const name of names) {
    if (name in configMaps) continue;
    const result = get('configmap', name);
    configMaps[name] = result.ok ? result.value : null;
  }
}

const observed = {
  api: api.ok
    ? summarizeWorkload(api.value, configMaps)
    : { status: "unavailable", detail: api.detail },
  worker: worker.ok
    ? summarizeWorkload(worker.value, configMaps)
    : { status: "unavailable", detail: worker.detail },
  mysql: mysql.ok
    ? summarizeStatefulWorkload(mysql.value)
    : { status: "unavailable", detail: mysql.detail },
  redis: redis.ok
    ? summarizeStatefulWorkload(redis.value)
    : { status: "unavailable", detail: redis.detail },
  node: nodes.ok
    ? summarizeNode(nodes.value)
    : { status: "unavailable", detail: nodes.detail },
  generator: generator
    ? { status: "observed", ...generator }
    : {
        status: "unavailable",
        detail: "generator facts not supplied (pass --generator)",
      },
};

const kubernetesStatus = api.ok
  ? { status: "observed", detail: null }
  : { status: "unavailable", detail: api.detail };

const record = buildEnvironmentRecord({
  declared,
  observed,
  sources: {
    kubernetes: kubernetesStatus,
    generator: generator
      ? { status: "observed", detail: null }
      : { status: "unavailable", detail: "generator facts not supplied" },
  },
  telemetry,
});

const validation = validateEnvironment(record);
if (!validation.ok) {
  process.stderr.write(
    `capture-environment: refusing to write an invalid record\n`,
  );
  for (const message of validation.errors)
    process.stderr.write(`  - ${message}\n`);
  process.exit(1);
}

const out = path.resolve(flags.out);
const temporary = `${out}.tmp`;
writeFileSync(temporary, `${JSON.stringify(record, null, 2)}\n`);
renameSync(temporary, out);

const mismatches = record.differences.filter((entry) => !entry.matches);
process.stdout.write(
  `environment: ${record.status} -> ${out}` +
    (mismatches.length > 0
      ? ` (${mismatches.length} declared/observed mismatch: ${mismatches
          .map((entry) => entry.field)
          .join(", ")})`
      : "") +
    "\n",
);
process.exit(0);
