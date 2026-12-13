#!/usr/bin/env node
/**
 * Record (and optionally run) one explicit lab fault.
 *
 *   node loadtest/scripts/telemetry/record-fault.mjs --run-dir results/<id> \
 *     --action "restart one api replica" --target "deployment/api" \
 *     --expected-impact "one replica unavailable for <60s"
 *
 *   node loadtest/scripts/telemetry/record-fault.mjs --run-dir results/<id> \
 *     --id api-restart-... --outcome observed --detail "readiness returned in 12s"
 *
 *   node loadtest/scripts/telemetry/record-fault.mjs --run-dir results/<id> \
 *     --action "restart one api replica" --target deployment/api \
 *     --command 'kubectl -n travelnest rollout restart deployment/api'
 *
 * The command is executed only when explicitly passed and is recorded verbatim;
 * never pass a command containing a secret. Without `--command`, this records a
 * timestamp around an operator's action and is the safer default.
 */

import { readFileSync, writeFileSync, renameSync, existsSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { parseFlags } from "../../lib/runtime.mjs";
import {
  emptyFaults,
  finishFault,
  pendingFaults,
  startFault,
  validateFaults,
} from "../../lib/telemetry/faults.mjs";

function usage(message) {
  if (message) process.stderr.write(`record-fault: ${message}\n`);
  process.stderr.write(
    "usage: record-fault.mjs --run-dir <dir> (--action <text> | --id <fault-id>)\n" +
      "         [--target <object>] [--expected-impact <text>] [--envelope <json>]\n" +
      "         [--command <shell>] [--outcome <text>] [--detail <text>]\n",
  );
  process.exitCode = 2;
  return 2;
}

function readJsonIfExists(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

const { flags, error } = parseFlags(process.argv.slice(2), {
  booleans: ["help", "shell"],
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
const file = path.join(runDir, "faults.json");

let record = readJsonIfExists(file) ?? emptyFaults(path.basename(runDir));

if (flags.id) {
  try {
    record = finishFault(record, {
      id: flags.id,
      outcome: flags.outcome ?? "observed",
      detail: flags.detail ?? null,
    });
  } catch (finishError) {
    usage(finishError.message);
    process.exit(2);
  }
}

if (flags.action) {
  let envelope = null;
  if (flags.envelope) {
    try {
      envelope = JSON.parse(flags.envelope);
    } catch (parseError) {
      usage(`--envelope is not valid JSON: ${parseError.message}`);
      process.exit(2);
    }
  }
  record = startFault(record, {
    action: flags.action,
    target: flags.target ?? null,
    expectedImpact: flags["expected-impact"] ?? null,
    envelope,
  });
  const fault = pendingFaults(record).at(-1);

  if (flags.command) {
    // The operator opted in explicitly; use the resolved shell so aliases and
    // quotes behave as written.
    const result = spawnSync(
      flags.shell === true ? "bash" : "sh",
      ["-lc", flags.command],
      {
        cwd: path.resolve(process.env.LOADTEST_REPO_ROOT ?? process.cwd()),
        stdio: "inherit",
        timeout: Number(flags.timeout ?? 60000),
      },
    );
    record = finishFault(record, {
      id: fault.id,
      outcome: result.status === 0 ? "observed" : "command-failed",
      detail:
        result.status === 0
          ? null
          : `exit ${result.status}${result.signal ? ` (${result.signal})` : ""}`,
    });
  }

  if (flags.outcome) {
    record = finishFault(record, {
      id: fault.id,
      outcome: flags.outcome,
      detail: flags.detail ?? null,
    });
  }
}

const validation = validateFaults(record);
if (!validation.ok) {
  process.stderr.write("record-fault: refusing to write invalid faults.json\n");
  for (const message of validation.errors)
    process.stderr.write(`  - ${message}\n`);
  process.exit(1);
}

const temporary = `${file}.tmp`;
writeFileSync(temporary, `${JSON.stringify(record, null, 2)}\n`);
renameSync(temporary, file);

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
        JSON.stringify({ artifacts: { faults: "faults.json" } }),
      ],
      { stdio: "ignore" },
    );
  } catch {
    // A read-only artifact directory still keeps faults.json itself.
  }
}
process.stdout.write(
  `faults: ${record.faults.length} recorded` +
    (pendingFaults(record).length > 0
      ? `, ${pendingFaults(record).length} pending (close it with --id)`
      : "") +
    ` -> ${file}\n`,
);
process.exit(0);
