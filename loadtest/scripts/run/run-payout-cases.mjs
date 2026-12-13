#!/usr/bin/env node
/**
 * P6 payout concurrency/reconciliation cases.
 *
 * This is a component-level suite: it calls the payout generation, transfer,
 * settlement and reconciliation services directly, against an isolated lab DB
 * and the lab provider simulator. It is deliberately separate from the single
 * happy-path `run-payout.mjs`; each case states the concurrency or fault it
 * injects and writes `verification.json`.
 *
 *   NODE_ENV=development DB_NAME=travelnest_p6 REDIS_DATABASE=5 \
 *   STRIPE_API_BASE=http://127.0.0.1:4250 STRIPE_SIMULATOR_ALLOW=1 \
 *   STRIPE_SECRET_KEY=sk_test_simulator \
 *   node loadtest/scripts/run/run-payout-cases.mjs \
 *     --fixtures loadtest/fixtures/generated/p6-cases/payout-*.json \
 *     --case all --provider-url http://127.0.0.1:4250 \
 *     --out-dir loadtest/results/p6-cases --mysql-env-file /tmp/opencode/p6.env
 *
 * Case -> fixture index (when more than one fixture is supplied):
 *   batch                 0,1
 *   overlap-generation    2
 *   same-payout-race      3
 *   lost-response         4
 *   restart-after-claim   5
 *   duplicate-event       6
 *   contention            7
 *   refund-race           8
 *
 * A single-fixture invocation maps every single-fixture case to that fixture.
 * `resume-processing` is an internal phase used by restart-after-claim; do not
 * call it directly.
 */

import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import {
  parseFlags,
  parseRows,
  printAndExit,
  readJson,
  REPO_ROOT,
  runMysql,
  writeJson,
} from "../../lib/runtime.mjs";
import { validatePayoutFixture } from "../../lib/fixtures/payout-fixture.mjs";
import { parseJournal } from "../../lib/verify/provider-journal.mjs";
import { verifyPayoutRun } from "../../lib/verify/payout-verification.mjs";

const require = createRequire(import.meta.url);
const BOOLEANS = ["help", "dry-run"];
const CASES = [
  "batch",
  "overlap-generation",
  "same-payout-race",
  "lost-response",
  "restart-after-claim",
  "duplicate-event",
  "contention",
  "refund-race",
];
const FIXTURE_INDEX = {
  batch: [0, 1],
  "overlap-generation": [2],
  "same-payout-race": [3],
  "lost-response": [4],
  "restart-after-claim": [5],
  "duplicate-event": [6],
  contention: [7],
  "refund-race": [8],
};

function usage(message) {
  if (message) process.stderr.write(`run-payout-cases: ${message}\n`);
  process.stderr.write(
    "usage: run-payout-cases.mjs --fixtures FILE[,FILE...] --case <case|all>\n" +
      "         [--out-dir DIR] [--provider-url URL] [--concurrency 4]\n" +
      "         [--mysql-env-file FILE] [--dry-run]\n" +
      `cases: ${CASES.join(", ")}, all\n`,
  );
  process.exitCode = 2;
  return 2;
}

function sqlList(ids) {
  return ids.map((id) => `'${id}'`).join(", ");
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function loadApplication() {
  process.env.NODE_ENV = process.env.NODE_ENV || "development";
  require(path.join(REPO_ROOT, "server/register-aliases"));
  const payoutService = require("@modules/payout/services/payout.service");
  const { processPayout } = require("@modules/payout/services/processPayout");
  const {
    reconcileTransferFromStripe,
  } = require("@modules/payout/services/reconcileTransfer");
  const payoutRepository = require("@modules/payout/repositories/payout.repository");
  const db = require("@platform/database");
  const sequelize = require("@platform/database/connection");
  return {
    payoutService,
    processPayout,
    reconcileTransferFromStripe,
    payoutRepository,
    db,
    sequelize,
  };
}

function parseFixtures(value) {
  const files = String(value)
    .split(",")
    .map((file) => file.trim())
    .filter(Boolean);
  if (files.length === 0) throw new Error("--fixtures is empty");
  return files.map((file) => {
    const validated = validatePayoutFixture(readJson(file));
    if (!validated.ok) {
      throw new Error(
        `${file}: ${validated.errors.map((entry) => entry.message).join("; ")}`,
      );
    }
    return { file, ...validated.fixture };
  });
}

function selectFixtures(all, caseName) {
  if (all.length === 1) return [all[0]];
  const indexes = FIXTURE_INDEX[caseName];
  if (!indexes) throw new Error(`no fixture mapping for ${caseName}`);
  const selected = indexes.map((index) => all[index]).filter(Boolean);
  if (selected.length === 0) {
    throw new Error(
      `${caseName} needs fixture index ${indexes.join(",")} but only ${all.length} fixture(s) were supplied`,
    );
  }
  return selected;
}

function payoutRows(ids, envFile) {
  if (ids.length === 0) return [];
  return parseRows(
    runMysql(
      `SELECT id, hotel_id, owner_id, amount, currency, status,
              provider_transfer_id, failure_code, attempt_count
         FROM payouts WHERE id IN (${sqlList(ids)});`,
      { envFile },
    ),
    [
      "id",
      "hotel_id",
      "owner_id",
      "amount",
      "currency",
      "status",
      "provider_transfer_id",
      "failure_code",
      "attempt_count",
    ],
  );
}

function itemRows(ids, envFile) {
  if (ids.length === 0) return [];
  return parseRows(
    runMysql(
      `SELECT id, payout_id, booking_id, net_amount, currency
         FROM payout_items WHERE payout_id IN (${sqlList(ids)});`,
      { envFile },
    ),
    ["id", "payout_id", "booking_id", "net_amount", "currency"],
  );
}

function ledgerRows(ids, envFile) {
  if (ids.length === 0) return [];
  return parseRows(
    runMysql(
      `SELECT entry_group_key, event_type, direction, amount, currency, payout_id
         FROM ledger_entries WHERE payout_id IN (${sqlList(ids)});`,
      { envFile },
    ),
    [
      "entry_group_key",
      "event_type",
      "direction",
      "amount",
      "currency",
      "payout_id",
    ],
  );
}

function payoutsForHotels(hotels, envFile) {
  const ids = hotels.map((hotel) => hotel.hotelId);
  if (ids.length === 0) return [];
  return parseRows(
    runMysql(
      `SELECT id FROM payouts WHERE hotel_id IN (${sqlList(ids)});`,
      { envFile },
    ),
    ["id"],
  ).map((row) => row.id);
}

function readJournal(file) {
  try {
    return parseJournal(readFileSync(file, "utf8"));
  } catch {
    return [];
  }
}

function scopeTransferJournal(journal, payoutIds) {
  const ids = new Set(payoutIds);
  return journal.filter(
    (entry) =>
      entry.kind !== "effect" ||
      entry.objectType !== "transfer" ||
      ids.has(entry.metadata?.payout_id),
  );
}

function verify({ fixtures, payoutIds, envFile, expectedPending = [] }) {
  const rows = payoutRows(payoutIds, envFile);
  const items = itemRows(payoutIds, envFile);
  const ledger = ledgerRows(payoutIds, envFile);
  const journal = readJournal(fixtures[0].provider.journalPath);
  const results = [];
  for (const fixture of fixtures) {
    const hotelPayouts = rows.filter((row) => row.hotel_id === fixture.hotelId);
    const hotelJournal = scopeTransferJournal(
      journal,
      hotelPayouts.map((row) => row.id),
    );
    results.push({
      runId: fixture.runId,
      ...verifyPayoutRun({
        expectedBookings: fixture.bookings,
        payouts: hotelPayouts,
        payoutItems: items,
        journal: hotelJournal,
        ledgerEntries: ledger,
        expectedPending,
      }),
    });
  }
  const failed = results.flatMap((result) =>
    result.checks.filter((check) => check.ok === false),
  );
  const unresolved = results.flatMap((result) =>
    (result.unresolved ?? []).map((entry) => ({
      ...entry,
      runId: result.runId,
    })),
  );
  return {
    ok: failed.length === 0 && unresolved.length === 0,
    checks: results.flatMap((result) =>
      result.checks.map((check) => ({ ...check, runId: result.runId })),
    ),
    unresolved,
    expectedPending: results.flatMap((result) => result.expectedPending ?? []),
    summary: {
      fixtures: fixtures.length,
      payouts: rows.length,
      paid: rows.filter((row) => row.status === "paid").length,
      items: items.length,
      ledgerRows: ledger.length,
      failedChecks: failed.length,
    },
  };
}

async function setScenario(providerUrl, scenario) {
  const response = await fetch(`${providerUrl}/__scenario`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(scenario),
  });
  const body = await response.json().catch(() => null);
  if (response.status !== 200) {
    throw new Error(
      `provider scenario failed (${response.status}): ${body?.error?.message ?? "unknown"}`,
    );
  }
  return body;
}

async function processAll(ids, concurrency, label) {
  const results = [];
  let index = 0;
  const startedAt = Date.now();
  const workers = Array.from(
    { length: Math.min(concurrency, ids.length) },
    async () => {
      while (index < ids.length) {
        const id = ids[index];
        index += 1;
        const start = Date.now();
        try {
          const payout = await label.processPayout(id, { actorUserId: null });
          results.push({
            payoutId: id,
            status: payout?.status ?? "unknown",
            durationMs: Date.now() - start,
          });
        } catch (error) {
          results.push({
            payoutId: id,
            status: "error",
            code: error.code ?? null,
            message: error.message,
            durationMs: Date.now() - start,
          });
        }
      }
    },
  );
  await Promise.all(workers);
  return {
    attempted: ids.length,
    settled: results.filter((entry) => entry.status === "paid").length,
    failed: results.filter((entry) => entry.status === "error").length,
    elapsedMs: Date.now() - startedAt,
    results,
  };
}

async function generateForHotels({
  payoutService,
  fixtures,
  hotelId = null,
  limitPerCall = null,
  calls = 1,
  concurrent = false,
}) {
  const cutoff = new Date(fixtures[0].cutoffDate);
  const run = async () => {
    const started = Date.now();
    try {
      const result = await payoutService.createEligiblePayouts({
        cutoffDate: cutoff,
        ...(hotelId ? { hotelId } : {}),
        ...(limitPerCall ? { limit: limitPerCall } : {}),
      });
      return {
        ok: true,
        scanned: result.scanned,
        created: result.created,
        payoutIds: (result.payouts ?? []).map((payout) => payout.id),
        durationMs: Date.now() - started,
      };
    } catch (error) {
      return {
        ok: false,
        code: error.code ?? null,
        message: error.message,
        durationMs: Date.now() - started,
      };
    }
  };
  const generationRuns = concurrent
    ? await Promise.all(Array.from({ length: calls }, run))
    : [await run()];
  const payoutIds = new Set();
  for (const entry of generationRuns) {
    for (const id of entry.payoutIds ?? []) payoutIds.add(id);
  }
  return {
    fixtures,
    runs: generationRuns,
    payoutIds: [...payoutIds],
  };
}

/**
 * Move one case's hotels behind the eligibility cutoff. Fixtures are prepared
 * with future pending bookings so a multi-case run cannot allocate another
 * case's balance; this explicit lab preparation happens before timing starts.
 */
function activateFixtures(fixtures, envFile) {
  const hotelIds = fixtures.map((fixture) => fixture.hotelId);
  runMysql(
    `UPDATE bookings
        SET status = 'confirmed',
            check_in_date = DATE_SUB(UTC_DATE(), INTERVAL 22 DAY),
            check_out_date = DATE_SUB(UTC_DATE(), INTERVAL 20 DAY)
      WHERE hotel_id IN (${sqlList(hotelIds)});`,
    { envFile },
  );
}

async function generateForHotel({ payoutService, fixture, limit = null }) {
  return generateForHotels({
    payoutService,
    fixtures: [fixture],
    hotelId: fixture.hotelId,
    limitPerCall: limit,
  });
}

await (async () => {
const { flags, error } = parseFlags(process.argv.slice(2), { booleans: BOOLEANS });
if (error) return usage(error);
if (flags.help) return usage();
if (!flags.fixtures) return usage("--fixtures is required");
const caseName = flags.case ?? "all";
if (caseName !== "all" && caseName !== "resume-processing" && !CASES.includes(caseName)) {
  return usage(`unknown case: ${caseName}`);
}
const providerUrl = (
  flags["provider-url"] ?? process.env.STRIPE_API_BASE ?? "http://127.0.0.1:4250"
).replace(/\/+$/, "");
const concurrency = Math.max(1, Number(flags.concurrency ?? 4));
const outDir = path.resolve(
  flags["out-dir"] ??
    path.resolve(import.meta.dirname, "..", "..", "results", `payout-cases-${Date.now()}`),
);
const envFile = flags["mysql-env-file"] ?? process.env.LOADTEST_MYSQL_ENV_FILE;
const staleMinutes = Number(flags["stale-minutes"] ?? 60);
const payoutId = flags["payout-id"] ?? null;

if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 32) {
  return usage("--concurrency must be an integer 1..32");
}
if (process.env.NODE_ENV === "production") {
  return usage("refusing to run payout cases with NODE_ENV=production");
}
if (!process.env.STRIPE_SIMULATOR_ALLOW) {
  return usage("STRIPE_SIMULATOR_ALLOW=1 is required (lab simulator only)");
}

const fixtures = parseFixtures(flags.fixtures);

if (flags["dry-run"]) {
  const selected =
    caseName === "all" ? CASES.map((name) => ({ name, fixtures: selectFixtures(fixtures, name) })) : null;
  return printAndExit([
    `payout cases plan: ${caseName}`,
    ...(selected
      ? selected.map(
          (entry) =>
            `  ${entry.name.padEnd(20)} ${entry.fixtures
              .map((fixture) => fixture.runId)
              .join(", ")}`,
        )
      : [`  fixtures ${fixtures.map((fixture) => fixture.runId).join(", ")}`]),
    `  provider     ${providerUrl}`,
    `  concurrency  ${concurrency}`,
    `  artifacts    ${outDir}/`,
    "  note         component suite: calls payout services directly, not the admin HTTP API",
    "",
    "dry run: nothing was started.",
  ]);
}

if (flags["payout-id"] === undefined && caseName === "resume-processing") {
  return usage("internal resume-processing requires --payout-id");
}

mkdirSync(outDir, { recursive: true });
const app = loadApplication();
const { payoutService, processPayout, reconcileTransferFromStripe, payoutRepository, db, sequelize } =
  app;

const startedAt = new Date();
const cases = [];
let exitCode = 0;

async function runCase(name, fn) {
  const caseDir = path.join(outDir, "cases", name);
  mkdirSync(caseDir, { recursive: true });
  const start = Date.now();
  try {
    const result = await fn(caseDir);
    const record = {
      case: name,
      ok: result.ok,
      durationMs: Date.now() - start,
      ...result,
    };
    writeJson(path.join(caseDir, "case.json"), record);
    cases.push(record);
    if (!result.ok) exitCode = 1;
    process.stdout.write(
      `  ${name.padEnd(20)} ${result.ok ? "PASS" : "FAIL"} (${((Date.now() - start) / 1000).toFixed(1)}s)\n`,
    );
    return record;
  } catch (caseError) {
    const record = {
      case: name,
      ok: false,
      durationMs: Date.now() - start,
      error: caseError.message,
      checks: [
        { id: `${name}-completed`, ok: false, message: caseError.message },
      ],
    };
    writeJson(path.join(caseDir, "case.json"), record);
    cases.push(record);
    exitCode = 1;
    process.stdout.write(`  ${name.padEnd(20)} FAIL (${caseError.message})\n`);
    return record;
  }
}

try {
  if (caseName === "resume-processing") {
    // Phase 2 of restart-after-claim: this is a fresh process. The payout was
    // claimed and left `processing`; stale selection plus resume must settle it.
    const fixture = selectFixtures(fixtures, "restart-after-claim")[0];
    const staleThreshold = new Date(Date.now() - staleMinutes * 60 * 1000);
    const stale = await payoutRepository.findStaleProcessingPayouts(staleThreshold, 50);
    const selected = stale.some((row) => row.id === payoutId);
    let resumed = null;
    let resumeError = null;
    try {
      resumed = await payoutService.resumeStripeTransfer(payoutId);
    } catch (error) {
      resumeError = error.message;
    }
    const verification = verify({
      fixtures: [fixture],
      payoutIds: [payoutId],
      envFile,
    });
    const checks = [
      {
        id: "claimed-payout-selected-as-stale",
        ok: selected,
        message: selected
          ? null
          : `payout ${payoutId} was not selected as stale after ${staleMinutes}m`,
      },
      {
        id: "resume-completed",
        ok: Boolean(resumed) && !resumeError,
        message: resumed ? null : `resume failed: ${resumeError ?? "unknown"}`,
      },
      ...verification.checks,
    ];
    const ok = checks.every((check) => check.ok === true) && verification.ok;
    writeJson(path.join(outDir, "analysis.json"), {
      schemaVersion: 1,
      phase: "resume-processing",
      runId: fixture.runId,
      payoutId,
      staleSelected: selected,
      resumed: Boolean(resumed),
      resumeError,
      finishedAt: new Date().toISOString(),
    });
    writeJson(path.join(outDir, "verification.json"), {
      schemaVersion: 1,
      phase: "resume-processing",
      ok,
      checks,
      summary: {
        payoutId,
        status: verification.ok ? "verified" : "failed",
      },
      unresolved: verification.unresolved,
    });
    process.exit(ok ? 0 : 1);
  }

  const selectedCases = caseName === "all" ? CASES : [caseName];
  process.stdout.write(`payout cases: ${selectedCases.join(", ")}\n`);

  for (const name of selectedCases) {
    const caseFixtures = selectFixtures(fixtures, name);
    activateFixtures(caseFixtures, envFile);
    // Sequences persist in the simulator state; each case starts from success
    // and only the case that tests a fault installs one.
    await setScenario(providerUrl, { transfers: { default: "success" } });
    await runCase(name, async (caseDir) => {
      if (name === "batch") {
        const generation = await generateForHotels({
          payoutService,
          fixtures: caseFixtures,
        });
        const ids = payoutsForHotels(caseFixtures, envFile);
        const processing = await processAll(ids, concurrency, { processPayout });
        const verification = verify({ fixtures: caseFixtures, payoutIds: ids, envFile });
        const expectedGroups = caseFixtures.length;
        const created = generation.runs[0].created;
        const checks = [
          {
            id: "batch-created-one-payout-per-hotel",
            ok: created === expectedGroups,
            message:
              created === expectedGroups
                ? null
                : `created ${created} payout(s) for ${expectedGroups} hotel fixture(s)`,
          },
          ...verification.checks,
        ];
        return {
          ok: checks.every((check) => check.ok === true) && verification.ok,
          offered: { hotels: caseFixtures.length, bookings: caseFixtures.reduce((n, f) => n + f.bookings.length, 0) },
          generation,
          processing,
          checks,
          verification,
          metrics: {
            generationMs: generation.runs[0].durationMs,
            settledPerMinute:
              processing.elapsedMs > 0
                ? (processing.settled * 60000) / processing.elapsedMs
                : null,
          },
        };
      }

      if (name === "overlap-generation") {
        const fixture = caseFixtures[0];
        const generation = await generateForHotels({
          payoutService,
          fixtures: [fixture],
          calls: Math.max(2, concurrency),
          concurrent: true,
        });
        const ids = payoutsForHotels([fixture], envFile);
        const processing = await processAll(ids, concurrency, { processPayout });
        const verification = verify({ fixtures: [fixture], payoutIds: ids, envFile });
        const items = itemRows(ids, envFile);
        const perBooking = new Map();
        for (const item of items) {
          perBooking.set(item.booking_id, (perBooking.get(item.booking_id) ?? 0) + 1);
        }
        const duplicated = [...perBooking.entries()].filter(([, count]) => count > 1);
        const checks = [
          {
            id: "overlap-generated-one-group",
            ok: ids.length === 1,
            message:
              ids.length === 1
                ? null
                : `${ids.length} payout(s) created by overlapping generation (expected 1 hotel group)`,
          },
          {
            id: "overlap-no-duplicate-booking-items",
            ok: duplicated.length === 0,
            message:
              duplicated.length === 0
                ? null
                : `duplicate booking allocation: ${duplicated.map(([id]) => id).join(", ")}`,
          },
          ...verification.checks,
        ];
        return {
          ok: checks.every((check) => check.ok === true) && verification.ok,
          generation,
          processing,
          checks,
          verification,
        };
      }

      if (name === "same-payout-race") {
        const fixture = caseFixtures[0];
        const generation = await generateForHotel({ payoutService, fixture });
        const payout = generation.payoutIds[0];
        if (!payout) throw new Error("generation created no payout");
        const attempts = await Promise.all(
          Array.from({ length: concurrency }, async () => {
            const start = Date.now();
            try {
              const result = await processPayout(payout, { actorUserId: null });
              return { status: result?.status ?? "unknown", durationMs: Date.now() - start };
            } catch (error) {
              return {
                status: "error",
                code: error.code ?? null,
                message: error.message,
                durationMs: Date.now() - start,
              };
            }
          }),
        );
        const paid = attempts.filter((entry) => entry.status === "paid").length;
        const verification = verify({ fixtures: [fixture], payoutIds: [payout], envFile });
        const checks = [
          {
            id: "same-payout-one-winner",
            ok: paid === 1,
            message: paid === 1 ? null : `${paid} concurrent attempts reported paid (expected 1)`,
          },
          ...verification.checks,
        ];
        return {
          ok: checks.every((check) => check.ok === true) && verification.ok,
          payoutId: payout,
          attempts,
          checks,
          verification,
        };
      }

      if (name === "lost-response") {
        const fixture = caseFixtures[0];
        const generation = await generateForHotel({ payoutService, fixture });
        const payout = generation.payoutIds[0];
        if (!payout) throw new Error("generation created no payout");
        await setScenario(providerUrl, {
          transfers: { sequence: ["accept-then-error"] },
        });
        let firstError = null;
        try {
          await processPayout(payout, { actorUserId: null });
        } catch (error) {
          firstError = { code: error.code ?? null, message: error.message };
        }
        const afterFailure = payoutRows([payout], envFile)[0];
        const recovered = await payoutService.resumeStripeTransfer(payout);
        const verification = verify({ fixtures: [fixture], payoutIds: [payout], envFile });
        const checks = [
          {
            id: "lost-response-left-processing",
            ok: afterFailure?.status === "processing",
            message:
              afterFailure?.status === "processing"
                ? null
                : `payout status after lost response is ${afterFailure?.status}`,
          },
          {
            id: "lost-response-resumed",
            ok: recovered?.status === "paid",
            message: recovered?.status === "paid" ? null : `resume returned ${recovered?.status}`,
          },
          ...verification.checks,
        ];
        return {
          ok: checks.every((check) => check.ok === true) && verification.ok,
          payoutId: payout,
          firstError,
          afterFailure: afterFailure?.status ?? null,
          recovered: recovered?.status ?? null,
          checks,
          verification,
        };
      }

      if (name === "restart-after-claim") {
        const fixture = caseFixtures[0];
        const generation = await generateForHotel({ payoutService, fixture });
        const payout = generation.payoutIds[0];
        if (!payout) throw new Error("generation created no payout");
        const claim = await payoutService.claimPayoutForTransfer(payout);
        if (claim.payout?.status !== "processing") {
          throw new Error(`claim left payout in ${claim.payout?.status}`);
        }
        runMysql(
          `UPDATE payouts SET updated_at = UTC_TIMESTAMP() - INTERVAL 2 HOUR WHERE id = '${payout}';`,
          { envFile },
        );
        const childArgs = [
          process.argv[1],
          "--fixtures",
          fixture.file,
          "--case",
          "resume-processing",
          "--payout-id",
          payout,
          "--out-dir",
          path.join(caseDir, "resume"),
          "--provider-url",
          providerUrl,
          "--stale-minutes",
          String(staleMinutes),
          ...(envFile ? ["--mysql-env-file", envFile] : []),
        ];
        const child = spawnSync(process.execPath, childArgs, {
          cwd: REPO_ROOT,
          env: process.env,
          encoding: "utf8",
          timeout: 120000,
        });
        const childOut = existsSync(path.join(caseDir, "resume", "verification.json"))
          ? readJson(path.join(caseDir, "resume", "verification.json"))
          : null;
        const checks = [
          {
            id: "restart-phase-2-completed",
            ok: child.status === 0,
            message:
              child.status === 0
                ? null
                : `resume process exited ${child.status}: ${(child.stderr ?? "").slice(-200)}`,
          },
          ...(childOut?.checks ?? []),
        ];
        return {
          ok: checks.every((check) => check.ok === true),
          payoutId: payout,
          phase1: { status: claim.payout?.status ?? null },
          phase2: { exitCode: child.status, verification: childOut },
          checks,
        };
      }

      if (name === "duplicate-event") {
        const fixture = caseFixtures[0];
        const generation = await generateForHotel({ payoutService, fixture });
        const payout = generation.payoutIds[0];
        if (!payout) throw new Error("generation created no payout");
        await processPayout(payout, { actorUserId: null });
        const paid = payoutRows([payout], envFile)[0];
        if (!paid?.provider_transfer_id) throw new Error("payout has no provider transfer id");
        const transferResponse = await fetch(
          `${providerUrl}/v1/transfers/${encodeURIComponent(paid.provider_transfer_id)}`,
        );
        const transfer = await transferResponse.json().catch(() => null);
        if (transferResponse.status !== 200) {
          throw new Error(`could not retrieve transfer: HTTP ${transferResponse.status}`);
        }
        const first = await reconcileTransferFromStripe({
          transfer,
          eventType: "transfer.created",
        });
        const duplicate = await reconcileTransferFromStripe({
          transfer,
          eventType: "transfer.created",
        });
        const stale = await reconcileTransferFromStripe({
          transfer,
          eventType: "transfer.updated",
        });
        const verification = verify({ fixtures: [fixture], payoutIds: [payout], envFile });
        const paidGroups = (ledgerRows([payout], envFile) ?? []).filter(
          (row) => row.event_type === "payout_paid",
        );
        const groups = new Set(paidGroups.map((row) => row.entry_group_key));
        const checks = [
          {
            id: "duplicate-event-single-ledger-group",
            ok: groups.size === 1,
            message:
              groups.size === 1
                ? null
                : `${groups.size} payout_paid ledger groups after duplicate events`,
          },
          {
            id: "duplicate-event-still-paid",
            ok: [first, duplicate, stale].every((row) => row?.status === "paid"),
            message: null,
          },
          ...verification.checks,
        ];
        return {
          ok: checks.every((check) => check.ok === true) && verification.ok,
          payoutId: payout,
          statuses: [first?.status, duplicate?.status, stale?.status],
          checks,
          verification,
        };
      }

      if (name === "contention") {
        const fixture = caseFixtures[0];
        const groups = [];
        for (let index = 0; index < Math.max(2, fixture.bookings.length / 2); index += 1) {
          const generation = await generateForHotel({
            payoutService,
            fixture,
            limit: 2,
          });
          if (generation.payoutIds.length === 0) break;
          groups.push(generation);
        }
        const ids = payoutsForHotels([fixture], envFile);
        const processing = await processAll(ids, concurrency, { processPayout });
        const verification = verify({ fixtures: [fixture], payoutIds: ids, envFile });
        let overAllocation = null;
        try {
          await payoutService.createManualPayout({
            hotelId: fixture.hotelId,
            ownerId: fixture.ownerId,
            amount: 10,
            currency: "USD",
          });
        } catch (error) {
          overAllocation = error.code ?? error.message;
        }
        const checks = [
          {
            id: "contention-created-distinct-payouts",
            ok: ids.length >= 2,
            message: ids.length >= 2 ? null : `only ${ids.length} payout(s) created`,
          },
          {
            id: "contention-all-settled",
            ok: processing.settled === ids.length,
            message:
              processing.settled === ids.length
                ? null
                : `settled ${processing.settled}/${ids.length} payouts`,
          },
          {
            id: "contention-no-over-allocation",
            ok: overAllocation === "PAYOUT_BALANCE_RESERVED",
            message:
              overAllocation === "PAYOUT_BALANCE_RESERVED"
                ? null
                : `post-settlement payout returned ${overAllocation ?? "success"}`,
          },
          ...verification.checks,
        ];
        return {
          ok: checks.every((check) => check.ok === true) && verification.ok,
          offered: { bookings: fixture.bookings.length, payouts: ids.length },
          processing,
          overAllocation,
          checks,
          verification,
        };
      }

      if (name === "refund-race") {
        const fixture = caseFixtures[0];
        // Two payouts of two bookings each; then add a pending refund after
        // generation so the balance reservation, not scheduler order, decides.
        const first = await generateForHotel({ payoutService, fixture, limit: 2 });
        const second = await generateForHotel({ payoutService, fixture, limit: 2 });
        const ids = payoutsForHotels([fixture], envFile);
        if (ids.length < 2) throw new Error(`expected 2 payouts, got ${ids.length}`);
        const booking = fixture.bookings[0];
        const transaction = parseRows(
          runMysql(
            `SELECT id FROM transactions WHERE booking_id = '${booking.id}' AND transaction_type = 'payment' LIMIT 1;`,
            { envFile },
          ),
          ["id"],
        )[0];
        if (!transaction) throw new Error("fixture booking has no payment transaction");
        const refundAmount = Math.min(100, Number(booking.amount));
        const refund = await db.refunds.create({
          booking_id: booking.id,
          transaction_id: transaction.id,
          buyer_id: (
            await db.bookings.findByPk(booking.id)
          ).buyer_id,
          hotel_id: fixture.hotelId,
          amount: refundAmount,
          currency: booking.currency,
          status: "pending",
          reason: "customer_request",
          eligibility: "eligible",
        });
        // Set the same provider sequence for both scenarios: any transfer must
        // not be attempted when the refund reserve makes the payout ineligible.
        const processing = await processAll(ids, concurrency, { processPayout });
        const verification = verify({
          fixtures: [fixture],
          payoutIds: ids,
          envFile,
          expectedPending: ids,
        });
        const rows = payoutRows(ids, envFile);
        const paid = rows.filter((row) => row.status === "paid");
        const funded = fixture.bookings.reduce(
          (sum, booking) => sum + Number(booking.netAmount ?? booking.amount),
          0,
        );
        const paidTotal = paid.reduce((sum, row) => sum + Number(row.amount), 0);
        const failedAttempts = processing.results.filter(
          (entry) => entry.status === "error",
        );
        const allReserved =
          failedAttempts.length > 0 &&
          failedAttempts.every(
            (entry) => entry.code === "PAYOUT_BALANCE_RESERVED",
          );
        const checks = [
          {
            id: "refund-race-refund-row-persisted",
            ok: Boolean(refund.id),
            message: refund.id ? null : "refund row was not created",
          },
          {
            id: "refund-race-paid-plus-refund-within-funded",
            ok: paidTotal + refundAmount <= funded + 0.005,
            message:
              paidTotal + refundAmount <= funded + 0.005
                ? null
                : `paid ${paidTotal} + refund ${refundAmount} exceeds funded ${funded}`,
          },
          {
            id: "refund-race-no-mixed-outcome",
            ok: paid.length === 0 || failedAttempts.length === 0,
            message:
              paid.length === 0 || failedAttempts.length === 0
                ? null
                : `refund race produced a mix of paid and failed payouts (${paid.length} paid, ${failedAttempts.length} failed)`,
          },
          {
            id: "refund-race-failed-attempts-reserved",
            ok: paid.length > 0 || allReserved,
            message:
              paid.length > 0 || allReserved
                ? null
                : `blocked attempts were not all PAYOUT_BALANCE_RESERVED: ${failedAttempts
                    .map((entry) => entry.code ?? entry.message)
                    .join(", ")}`,
          },
          ...verification.checks,
        ];
        return {
          ok: checks.every((check) => check.ok === true) && verification.ok,
          offered: {
            bookings: fixture.bookings.length,
            payouts: ids.length,
            refundAmount,
          },
          generation: { first, second },
          refundId: refund.id,
          processing,
          paid: paid.length,
          checks,
          verification,
        };
      }

      throw new Error(`unhandled case ${name}`);
    });
  }

  const finishedAt = new Date();
  const verification = {
    schemaVersion: 1,
    suite: "payout-cases",
    runId: path.basename(outDir),
    ok: cases.every((entry) => entry.ok),
    cases: cases.map((entry) => ({
      case: entry.case,
      ok: entry.ok,
      checks: entry.checks ?? [],
    })),
    failedChecks: cases.flatMap((entry) =>
      (entry.checks ?? []).filter((check) => check.ok === false),
    ),
    unresolved: cases.flatMap((entry) => entry.verification?.unresolved ?? []),
  };
  writeJson(path.join(outDir, "verification.json"), verification);
  writeJson(path.join(outDir, "summary.json"), {
    schemaVersion: 1,
    suite: "payout-cases",
    kind: "component-suite",
    scope: "payout generation, transfer, settlement and reconciliation services; not admin HTTP latency",
    startedAt: startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    provider: { mode: "simulator", url: providerUrl },
    cases,
    ok: verification.ok,
  });
  process.stdout.write(
    `payout cases: ${verification.ok ? "PASS" : "FAIL"} -> ${outDir}/summary.json\n`,
  );
  process.exit(exitCode);
} finally {
  await sequelize.close().catch(() => {});
}
})();
