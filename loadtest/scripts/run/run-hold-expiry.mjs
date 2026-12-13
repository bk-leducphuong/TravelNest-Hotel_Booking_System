#!/usr/bin/env node
/**
 * Hold-expiry worker workload and verifier.
 *
 * Creates holds through the normal authenticated API at a declared rate (or as
 * one burst), moves their `expires_at` into the past (the API hardcodes a
 * 15-minute hold; this is the documented lab acceleration), then measures the
 * real BullMQ scan → release path against MySQL.
 *
 *   AUTH_TOKEN=... node loadtest/scripts/run/run-hold-expiry.mjs \
 *     --fixture loadtest/fixtures/generated/run.json --rate 5 --duration 60s \
 *     --base-url http://localhost:3000 --mysql-env-file server/.env.development
 *
 *   ... --count 100          # one burst cohort
 *   ... --dry-run            # resolve and print, send nothing
 *
 * Completion is a released hold, not a completed scan. Unresolved hold IDs stay
 * in `analysis.json`/`verification.json`; the run exits non-zero if any remain.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import {
  parseFlags,
  parseRows,
  printAndExit,
  readJson,
  REPO_ROOT,
  requireFlag,
  runMysql,
  writeJson,
} from "../../lib/runtime.mjs";
import { validateFixture } from "../../lib/fixtures/fixture.mjs";
import { utcStamp } from "../../lib/dates.mjs";
import {
  emptyFaults,
  finishFault,
  startFault,
} from "../../lib/telemetry/faults.mjs";
import {
  summarizeHoldReleases,
  verifyHoldExpiry,
} from "../../lib/verify/worker-analysis.mjs";

const BOOLEANS = ["help", "dry-run", "no-force-expiry"];
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function usage() {
  printAndExit(
    [
      "usage: run-hold-expiry.mjs --fixture FILE [--rate N --duration 60s | --count N]",
      "       [--base-url URL] [--token TOKEN] [--deadline-seconds 300] [--poll-seconds 2]",
      "       [--mysql-env-file FILE] [--out-dir DIR] [--dry-run] [--no-force-expiry]",
      "",
      "lab fault (requires LOADTEST_ALLOW_FAULTS=1 and an explicit command):",
      "       [--fault-command SHELL] [--fault-action TEXT] [--fault-target TEXT]",
      "       [--fault-expected-impact TEXT] [--fault-envelope JSON]",
      "       [--fault-timeout-seconds 300]",
    ].join("\n"),
  );
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function seconds(value) {
  if (value === undefined || value === null) return null;
  const match = String(value).match(/^(\d+)(s|m|h)$/);
  if (!match) return null;
  return Number(match[1]) * { s: 1, m: 60, h: 3600 }[match[2]];
}

function chunk(values, size) {
  const result = [];
  for (let index = 0; index < values.length; index += size) {
    result.push(values.slice(index, index + size));
  }
  return result;
}

function sqlList(ids) {
  return ids.map((id) => `'${id}'`).join(", ");
}

function tokenFromEnvironment(fixture) {
  if (process.env.AUTH_TOKEN) return process.env.AUTH_TOKEN;
  // Fixture identities are verified at creation and are the intended source;
  // fall back to exported credentials only when the fixture has no identity.
  const identity = fixture.identities?.[0];
  const username = identity?.username ?? process.env.LOADTEST_USERNAME;
  const password = identity?.password ?? process.env.LOADTEST_PASSWORD;
  if (!username || !password) return null;
  const keycloak = fixture.keycloak ?? {};
  return execFileSync(path.resolve(import.meta.dirname, "../infra/get-token.sh"), [], {
    encoding: "utf8",
    env: {
      ...process.env,
      KEYCLOAK_URL:
        keycloak.url ?? process.env.KEYCLOAK_URL ?? "http://localhost:8080",
      KEYCLOAK_REALM: keycloak.realm ?? "travelnest",
      CLIENT_ID: keycloak.clientId ?? "travelnest-loadtest",
      LOADTEST_USERNAME: username,
      LOADTEST_PASSWORD: password,
    },
  }).trim();
}

async function createHold({ baseUrl, token, bypassToken, fixture }) {
  const response = await fetch(`${baseUrl}/api/v1/hold`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...(bypassToken ? { "X-Load-Test-Token": bypassToken } : {}),
    },
    body: JSON.stringify({
      hotelId: fixture.hotelId,
      checkInDate: fixture.checkIn,
      checkOutDate: fixture.checkOut,
      numberOfGuests: 1,
      rooms: [{ roomId: fixture.roomId, quantity: 1 }],
      currency: "USD",
    }),
  });
  const body = await response.json().catch(() => null);
  return {
    status: response.status,
    holdId: body?.data?.holdId ?? null,
    error: body?.error?.code ?? body?.message ?? null,
  };
}

function readHolds(ids, envFile) {
  const rows = [];
  for (const group of chunk(ids, 500)) {
    const output = runMysql(
      `SELECT id, status, expires_at, released_at FROM holds
        WHERE id IN (${sqlList(group)});`,
      { envFile },
    );
    rows.push(
      ...parseRows(output, ["id", "status", "expires_at", "released_at"]),
    );
  }
  return rows;
}

function forceExpiry(ids, envFile) {
  for (const group of chunk(ids, 500)) {
    runMysql(
      `UPDATE holds SET expires_at = UTC_TIMESTAMP() - INTERVAL 1 SECOND
        WHERE id IN (${sqlList(group)}) AND status = 'active';`,
      { envFile },
    );
  }
}

function readInventory(fixture, envFile) {
  return parseRows(
    runMysql(
      `SELECT room_id, date, total_rooms, held_rooms, booked_rooms
         FROM room_inventory
        WHERE room_id = '${fixture.roomId}'
          AND date >= '${fixture.checkIn}' AND date < '${fixture.checkOut}'
        ORDER BY date;`,
      { envFile },
    ),
    ["room_id", "date", "total_rooms", "held_rooms", "booked_rooms"],
  );
}

async function main(argv) {
  const { flags, error } = parseFlags(argv, { booleans: BOOLEANS });
  if (error) return printAndExit([`error: ${error}`], 2);
  if (flags.help) return usage();

  const fixtureFile = requireFlag(flags, "fixture", "--fixture is required");
  const validated = validateFixture(readJson(fixtureFile));
  if (!validated.ok) {
    return printAndExit(
      [
        "error: invalid fixture",
        ...validated.errors.map((entry) => `  - ${entry.message}`),
      ],
      2,
    );
  }
  const fixture = validated.fixture;
  const baseUrl = (
    flags["base-url"] ??
    fixture.apiBaseUrl ??
    "http://localhost:3000"
  ).replace(/\/+$/, "");
  const rate = flags.rate === undefined ? null : Number(flags.rate);
  const durationSeconds = seconds(flags.duration);
  const countFlag = flags.count === undefined ? null : Number(flags.count);

  if (countFlag === null && (rate === null || durationSeconds === null)) {
    return printAndExit(
      [
        "error: give --count, or both --rate and --duration (e.g. --rate 5 --duration 60s)",
      ],
      2,
    );
  }
  const planned = countFlag ?? Math.max(1, Math.ceil(rate * durationSeconds));
  if (!Number.isInteger(planned) || planned < 1 || planned > 5000) {
    return printAndExit(
      ["error: planned hold count must be an integer 1..5000"],
      2,
    );
  }
  if (rate !== null && (!Number.isFinite(rate) || rate <= 0)) {
    return printAndExit(["error: --rate must be a positive number"], 2);
  }
  if (planned > fixture.defaultRooms) {
    return printAndExit(
      [
        `error: ${planned} simultaneous holds need ${planned} rooms, fixture has ${fixture.defaultRooms}.`,
        `re-create the fixture with more rooms: make loadtest-fixtures ROOMS=${planned} GUESTS=2`,
      ],
      2,
    );
  }

  const deadlineSeconds = Number(flags["deadline-seconds"] ?? 300);
  const pollSeconds = Number(flags["poll-seconds"] ?? 2);
  const envFile =
    flags["mysql-env-file"] ?? process.env.LOADTEST_MYSQL_ENV_FILE;
  const runId = flags["run-id"] ?? `hold-expiry-${utcStamp()}`;
  const outDir = path.resolve(
    flags["out-dir"] ??
      path.resolve(import.meta.dirname, "..", "..", "results", runId),
  );
  const bypassToken = process.env.BYPASS_TOKEN ?? "";
  const faultCommand = flags["fault-command"] ?? null;
  const faultTimeoutSeconds = Number(flags["fault-timeout-seconds"] ?? 300);
  let faultEnvelope = null;
  if (flags["fault-envelope"]) {
    try {
      faultEnvelope = JSON.parse(flags["fault-envelope"]);
    } catch (error) {
      return printAndExit(
        [`error: --fault-envelope is not valid JSON: ${error.message}`],
        2,
      );
    }
  }

  if (faultCommand && process.env.LOADTEST_ALLOW_FAULTS !== "1") {
    return printAndExit(
      [
        "error: --fault-command is a lab-only fault action.",
        "set LOADTEST_ALLOW_FAULTS=1 to acknowledge that this will act on the target cluster.",
      ],
      2,
    );
  }
  if (
    faultCommand &&
    (!Number.isFinite(faultTimeoutSeconds) || faultTimeoutSeconds <= 0)
  ) {
    return printAndExit(
      ["error: --fault-timeout-seconds must be positive"],
      2,
    );
  }

  if (flags["dry-run"]) {
    const tokenKnown = Boolean(
      flags.token ||
      process.env.AUTH_TOKEN ||
      (process.env.LOADTEST_USERNAME && process.env.LOADTEST_PASSWORD),
    );
    return printAndExit([
      `hold-expiry plan: ${planned} hold(s) against ${baseUrl}`,
      `  fixture      ${fixture.runId} (${fixture.defaultRooms} rooms, ${fixture.checkIn}→${fixture.checkOut})`,
      rate === null
        ? `  shape        burst of ${planned}`
        : `  shape        ${rate}/s for ${durationSeconds}s (${planned} total)`,
      `  expiry       ${flags["no-force-expiry"] ? "natural (wait for the real 15m TTL)" : "forced into the past after creation (lab acceleration)"}`,
      `  deadline     ${deadlineSeconds}s after expiry`,
      faultCommand
        ? `  fault        ${flags["fault-action"] ?? "run --fault-command"} (${faultTimeoutSeconds}s timeout)`
        : "  fault        none",
      `  artifacts    ${outDir}/`,
      `  token        ${tokenKnown ? "available" : "MISSING (set AUTH_TOKEN or LOADTEST_USERNAME/PASSWORD)"}`,
    ]);
  }

  const token = flags.token ?? tokenFromEnvironment(fixture);
  if (!token) {
    return printAndExit(
      [
        "error: no token; set AUTH_TOKEN or LOADTEST_USERNAME + LOADTEST_PASSWORD",
      ],
      2,
    );
  }

  mkdirSync(outDir, { recursive: true });
  const startedAt = new Date();
  const created = [];
  const createFailures = [];
  const intervalMs = rate ? 1000 / rate : 0;

  for (let index = 0; index < planned; index += 1) {
    if (intervalMs > 0) {
      const target = startedAt.getTime() + index * intervalMs;
      const wait = target - Date.now();
      if (wait > 0) await sleep(wait);
    }
    try {
      const result = await createHold({ baseUrl, token, bypassToken, fixture });
      if (
        result.status === 201 &&
        result.holdId &&
        UUID_RE.test(result.holdId)
      ) {
        created.push(result.holdId);
      } else {
        createFailures.push({
          index,
          status: result.status,
          error: result.error,
        });
      }
    } catch (fetchError) {
      createFailures.push({ index, error: fetchError.message });
    }
  }
  const producedAt = new Date();

  if (created.length === 0) {
    writeJson(path.join(outDir, "verification.json"), {
      ok: false,
      checks: [
        {
          id: "holds-created",
          ok: false,
          message:
            "no hold was created; the API, limiter or inventory is broken",
        },
      ],
      failures: createFailures,
    });
    return printAndExit(
      ["error: no hold was created; see verification.json"],
      1,
    );
  }

  const dueAt = new Date();
  if (flags["no-force-expiry"] !== true) forceExpiry(created, envFile);

  // A fault is an explicit lab action, not part of the workload. It starts
  // after the due cohort exists, so the measured drain includes the outage.
  let faults = null;
  if (faultCommand) {
    faults = startFault(emptyFaults(runId), {
      action: flags["fault-action"] ?? "restart worker during hold-expiry drain",
      target: flags["fault-target"] ?? "deployment/worker",
      expectedImpact:
        flags["fault-expected-impact"] ??
        "hold releases pause while the worker is unavailable, then drain",
      envelope: faultEnvelope,
    });
    const fault = faults.faults.at(-1);
    const faultStarted = new Date();
    const result = spawnSync("bash", ["-lc", faultCommand], {
      cwd: REPO_ROOT,
      timeout: faultTimeoutSeconds * 1000,
      encoding: "utf8",
    });
    const faultEnded = new Date();
    faults = finishFault(faults, {
      id: fault.id,
      endedAt: faultEnded,
      outcome:
        result.status === 0
          ? "observed"
          : result.error?.code === "ETIMEDOUT"
            ? "timeout"
            : "command-failed",
      detail:
        result.status === 0
          ? `command completed in ${((faultEnded - faultStarted) / 1000).toFixed(1)}s`
          : `exit ${result.status ?? "n/a"}${result.signal ? ` signal ${result.signal}` : ""}`,
    });
    writeJson(path.join(outDir, "faults.json"), faults);
  }

  const rows = readHolds(created, envFile);
  const records = rows.map((row) => ({
    holdId: row.id,
    dueAt: row.expires_at,
    releasedAt: row.released_at,
    status: row.status,
  }));

  const deadline = new Date(Date.now() + deadlineSeconds * 1000);
  let latest = records;
  while (Date.now() < deadline) {
    latest = readHolds(created, envFile).map((row) => ({
      holdId: row.id,
      dueAt: row.expires_at,
      releasedAt: row.released_at,
      status: row.status,
    }));
    if (
      latest.every((record) => record.releasedAt && record.status === "expired")
    )
      break;
    await sleep(pollSeconds * 1000);
  }

  const inventory = readInventory(fixture, envFile);
  const analysis = summarizeHoldReleases(latest, {
    deadline: deadline.toISOString(),
    producedAt: producedAt.toISOString(),
  });
  const verification = verifyHoldExpiry({
    records: latest,
    inventoryRows: inventory,
  });
  const observableCheck = {
    id: "all-created-holds-observable",
    ok: latest.length === created.length,
    message:
      latest.length === created.length
        ? null
        : `created ${created.length} holds but read back ${latest.length}; unresolved rows are not a pass`,
  };
  const checks = [observableCheck, ...verification.checks];
  if (faults) {
    const fault = faults.faults.at(-1);
    checks.push({
      id: "fault-command-completed",
      ok: fault.outcome === "observed",
      message:
        fault.outcome === "observed"
          ? null
          : `fault command outcome: ${fault.outcome} (${fault.detail ?? "no detail"})`,
    });
  }
  const verified = checks.every((check) => check.ok === true);
  const completedAt = new Date();

  writeJson(path.join(outDir, "analysis.json"), {
    schemaVersion: 1,
    runId,
    generatedAt: completedAt.toISOString(),
    offered: { kind: countFlag === null ? "rate" : "burst", rate, planned },
    achieved: {
      created: created.length,
      createFailures: createFailures.length,
      producedAt: producedAt.toISOString(),
      maybeDueAt: dueAt.toISOString(),
    },
    timing: {
      startedAt: startedAt.toISOString(),
      producedAt: producedAt.toISOString(),
      completedAt: completedAt.toISOString(),
      producerSeconds: (producedAt - startedAt) / 1000,
    },
    ...analysis,
  });
  writeJson(path.join(outDir, "summary.json"), {
    schemaVersion: 1,
    runId,
    suite: "hold-expiry",
    profile: "worker",
    target: "local",
    offered: { kind: countFlag === null ? "rate" : "burst", rate, planned },
    achieved: {
      created: created.length,
      released: analysis.released,
      unresolved: analysis.unresolvedCount,
      createFailures: createFailures.length,
    },
    latencyMs: analysis.latencyMs,
    backlog: analysis.backlog,
    drainSeconds: analysis.drainSeconds,
    postProducerDrainSeconds: analysis.postProducerDrainSeconds,
    verdict: {
      status: verified && createFailures.length === 0 ? "pass" : "fail",
      reasons: [
        ...(createFailures.length > 0 ? ["hold creation failures"] : []),
        ...checks
          .filter((check) => check.ok === false)
          .map((check) => check.message ?? check.id),
      ],
    },
    artifacts: {
      analysis: "analysis.json",
      verification: "verification.json",
      ...(faults ? { faults: "faults.json" } : {}),
    },
  });
  writeJson(path.join(outDir, "verification.json"), {
    schemaVersion: 1,
    runId,
    ok: verified && createFailures.length === 0,
    checks: [
      {
        id: "all-creates-succeeded",
        ok: createFailures.length === 0,
        message:
          createFailures.length === 0
            ? null
            : `${createFailures.length} hold create(s) failed: ${createFailures
                .slice(0, 5)
                .map((failure) => failure.status ?? failure.error)
                .join(", ")}`,
      },
      ...checks,
    ],
    summary: { ...verification.summary, createFailures: createFailures.length },
    inventory,
    failures: createFailures,
  });

  process.stdout.write(
    `hold-expiry: ${analysis.released}/${analysis.requested} released` +
      ` (p95 ${analysis.latencyMs.p95 ?? "-"}ms, drain ${analysis.drainSeconds ?? "-"}s)\n` +
      `  artifacts ${outDir}/\n`,
  );
  return process.exit(verified && createFailures.length === 0 ? 0 : 1);
}

main(process.argv.slice(2)).catch((error) => {
  process.stderr.write(`hold-expiry: ${error.message}\n`);
  process.exit(1);
});
