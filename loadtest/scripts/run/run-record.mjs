#!/usr/bin/env node
/**
 * Write and finalize `<run dir>/manifest.json`.
 *
 *   node scripts/run/run-record.mjs begin  --run-dir results/run-x --config - \
 *     [--cache-policy warm|cold|unknown] [--generator-json '{"name":"hetzner"}'] \
 *     [--deployment-json '{"verified":true,"replicas":2}']
 *   node scripts/run/run-record.mjs finish --run-dir results/run-x \
 *     --status completed|failed|aborted|interrupted --exit-code 0 [--note "..." ]
 *
 * `begin` runs before any network request, so an interrupted or crashed run
 * still has a manifest explaining what it was. `finish` is idempotent: the
 * second call is a no-op update.
 *
 * Pure inputs, no secrets: the config JSON comes from resolve-experiment.mjs and
 * the manifest only ever records booleans about which secrets existed.
 */

import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildManifest,
  finalizeManifest,
  statusForOutcome,
} from "../../lib/manifest.mjs";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const LOADTEST_DIR = path.resolve(SCRIPT_DIR, "..", "..");
const REPO_ROOT = path.resolve(LOADTEST_DIR, "..");

function fail(message) {
  process.stderr.write(`run-record: ${message}\n`);
  process.exitCode = 1;
  return 1;
}

function parseFlags(argv) {
  const flags = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith("--")) return { error: `unexpected argument: ${arg}` };
    const eq = arg.indexOf("=");
    const name = eq === -1 ? arg.slice(2) : arg.slice(2, eq);
    let value = eq === -1 ? argv[index + 1] : arg.slice(eq + 1);
    if (value === undefined) return { error: `--${name} needs a value` };
    if (eq === -1) index += 1;
    flags[name] = value;
  }
  return { flags };
}

function readJsonInput(value, label) {
  if (!value) return null;
  const text =
    value === "-" ? readFileSync(0, "utf8") : readFileSync(value, "utf8");
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`${label} is not valid JSON: ${error.message}`);
  }
}

/** Git facts, best effort: a tarball checkout has no commit, that is fine. */
function gitInfo(repoRoot) {
  const run = (args) => {
    try {
      return execFileSync("git", ["-C", repoRoot, ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
    } catch {
      return null;
    }
  };

  const sha = run(["rev-parse", "HEAD"]);
  const branch = run(["rev-parse", "--abbrev-ref", "HEAD"]);
  const status = run(["status", "--porcelain"]);
  return { sha, branch, dirty: status === null ? null : status.length > 0 };
}

function writeJson(filePath, value) {
  const temporary = `${filePath}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(temporary, filePath);
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Recursive merge: objects merge, arrays and scalars replace. */
function deepMerge(target, patch) {
  const merged = { ...target };
  for (const [key, value] of Object.entries(patch ?? {})) {
    merged[key] =
      isPlainObject(value) && isPlainObject(merged[key])
        ? deepMerge(merged[key], value)
        : value;
  }
  return merged;
}

function readManifest(runDir) {
  const manifestPath = path.join(runDir, "manifest.json");
  if (!existsSync(manifestPath))
    throw new Error(`no manifest at ${manifestPath}`);
  return {
    manifestPath,
    manifest: JSON.parse(readFileSync(manifestPath, "utf8")),
  };
}

function begin(flags) {
  if (!flags["run-dir"]) return fail("begin needs --run-dir");
  if (!flags.config) return fail("begin needs --config <file|->");

  const parsed = readJsonInput(flags.config, "--config");
  const config = parsed?.config ?? parsed;
  if (!config?.runId || !config?.paths)
    return fail("--config is not a resolved experiment");

  const generator = flags["generator-json"]
    ? JSON.parse(flags["generator-json"])
    : { name: config.generator?.name };
  const deployment = flags["deployment-json"]
    ? JSON.parse(flags["deployment-json"])
    : {};

  const runDir = path.resolve(flags["run-dir"]);
  mkdirSync(runDir, { recursive: true });

  const manifest = buildManifest({
    config: { ...config, paths: { ...config.paths, runDir } },
    git: flags["no-git"] === "true" ? {} : gitInfo(REPO_ROOT),
    generator,
    deployment,
    cachePolicy: flags["cache-policy"] ?? "unknown",
  });
  writeJson(path.join(runDir, "manifest.json"), manifest);
  process.stdout.write(`${path.join(runDir, "manifest.json")}\n`);
  return 0;
}

function finish(flags) {
  if (!flags["run-dir"]) return fail("finish needs --run-dir");
  const runDir = path.resolve(flags["run-dir"]);
  let manifest;
  let manifestPath;
  try {
    ({ manifest, manifestPath } = readManifest(runDir));
  } catch (error) {
    return fail(error.message);
  }

  const exitCode =
    flags["exit-code"] === undefined ? null : Number(flags["exit-code"]);
  if (exitCode !== null && !Number.isInteger(exitCode))
    return fail("--exit-code must be an integer");

  const status = flags.status ?? statusForOutcome({ exitCode: exitCode ?? 0 });
  const finalized = finalizeManifest(manifest, {
    status,
    exitCode,
    note: flags.note ?? null,
  });

  const verificationPath = path.join(runDir, "verification.json");
  if (existsSync(verificationPath)) {
    finalized.artifacts = {
      ...finalized.artifacts,
      verification: "verification.json",
    };
  }
  const phasesPath = path.join(runDir, "phases.json");
  if (existsSync(phasesPath)) {
    finalized.artifacts = { ...finalized.artifacts, phases: "phases.json" };
  }
  const environmentPath = path.join(runDir, "environment.json");
  if (existsSync(environmentPath)) {
    finalized.artifacts = {
      ...finalized.artifacts,
      environment: "environment.json",
    };
  }
  const verdictPath = path.join(runDir, "verdict.json");
  if (existsSync(verdictPath)) {
    finalized.artifacts = { ...finalized.artifacts, verdict: "verdict.json" };
  }

  writeJson(manifestPath, finalized);
  process.stdout.write(`${manifestPath}\n`);
  return 0;
}

/**
 * Merge observed facts into a running manifest: generator CPU/memory once the VM
 * is up, deployment replicas/resources once those are measured. Nothing here
 * invents a value; callers pass what they observed.
 */
function update(flags) {
  if (!flags["run-dir"]) return fail("update needs --run-dir");
  if (!flags["patch-json"]) return fail("update needs --patch-json");

  let patch;
  try {
    patch = JSON.parse(flags["patch-json"]);
  } catch (error) {
    return fail(`--patch-json is not valid JSON: ${error.message}`);
  }

  const runDir = path.resolve(flags["run-dir"]);
  let manifest;
  let manifestPath;
  try {
    ({ manifest, manifestPath } = readManifest(runDir));
  } catch (error) {
    return fail(error.message);
  }

  writeJson(manifestPath, deepMerge(manifest, patch));
  process.stdout.write(`${manifestPath}\n`);
  return 0;
}

function main(argv) {
  const [command, ...rest] = argv;
  const { flags, error } = parseFlags(rest);
  if (error) return fail(error);

  if (!command || command === "--help" || command === "-h") {
    process.stdout.write(
      "usage: run-record.mjs begin|finish --run-dir DIR ... (see the file header)\n",
    );
    return command ? 0 : 2;
  }
  if (command === "begin") return begin(flags);
  if (command === "finish") return finish(flags);
  if (command === "update") return update(flags);
  return fail(`unknown command: ${command}`);
}

process.exitCode = main(process.argv.slice(2));
