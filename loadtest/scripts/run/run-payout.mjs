#!/usr/bin/env node
/**
 * Payout generation/processing driver.
 *
 * This is a **component benchmark** (the plan's P6): it calls the same payout
 * service the admin API and BullMQ worker call, without HTTP. That isolates
 * allocation, transfer and ledger behaviour; it is not an API latency claim.
 * Run the HTTP/admin path separately before treating throughput as end-to-end.
 *
 *   node loadtest/scripts/run/run-payout.mjs --fixture payout-<id>.json \
 *     --mode both --out-dir results/payout-<id>
 *
 * Prerequisites are verified by prepare-payout-fixtures.mjs: a primary hotel
 * owner, a payout-ready connected account, confirmed paid bookings whose checkout
 * is before the cutoff, and the lab provider simulator.
 */

import { createRequire } from "node:module";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  parseFlags,
  parseRows,
  printAndExit,
  readJson,
  runMysql,
  writeJson,
} from "../../lib/runtime.mjs";
import { validatePayoutFixture } from "../../lib/fixtures/payout-fixture.mjs";
import { parseJournal } from "../../lib/verify/provider-journal.mjs";
import { verifyPayoutRun } from "../../lib/verify/payout-verification.mjs";

const require = createRequire(import.meta.url);
const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..", "..");

function usage(message) {
  if (message) process.stderr.write(`run-payout: ${message}\n`);
  process.stderr.write(
    "usage: run-payout.mjs --fixture <payout.json> [--mode generate|process|both|verify]\n" +
      "         [--concurrency 1] [--payout-id ID[,ID]] [--out-dir DIR] [--limit N]\n" +
      "         [--dry-run] [--mysql-env-file FILE]\n",
  );
  process.exitCode = 2;
  return 2;
}

function sqlList(ids) {
  return ids.map((id) => `'${id}'`).join(", ");
}

async function loadApplication() {
  process.env.NODE_ENV = process.env.NODE_ENV || "development";
  require(path.join(REPO_ROOT, "server/register-aliases"));
  const payoutService = require("@modules/payout/services/payout.service");
  const {
    processPayout,
  } = require("@modules/payout/services/processPayout");
  const sequelize = require("@platform/database/connection");
  return { payoutService, processPayout, sequelize };
}

const { flags, error } = parseFlags(process.argv.slice(2), {
  booleans: ["help", "dry-run"],
});
if (error) {
  usage(error);
  process.exit(2);
}
if (flags.help) {
  usage();
  process.exit(0);
}
if (!flags.fixture) {
  usage("--fixture is required");
  process.exit(2);
}

const validated = validatePayoutFixture(readJson(flags.fixture));
if (!validated.ok) {
  process.stderr.write("run-payout: invalid payout fixture\n");
  for (const entry of validated.errors)
    process.stderr.write(`  - ${entry.message}\n`);
  process.exit(2);
}
const fixture = validated.fixture;
const mode = flags.mode ?? "both";
if (!["generate", "process", "both", "verify"].includes(mode)) {
  usage("--mode must be generate, process, both or verify");
  process.exit(2);
}
const limit =
  flags.limit === undefined ? fixture.bookings.length : Number(flags.limit);
const concurrency = Math.max(1, Number(flags.concurrency ?? 1));
const outDir = path.resolve(
  flags["out-dir"] ??
    path.resolve(
      import.meta.dirname,
      "..", "..",
      "results",
      `payout-${fixture.runId}`,
    ),
);
const envFile = flags["mysql-env-file"] ?? process.env.LOADTEST_MYSQL_ENV_FILE;

if (flags["dry-run"]) {
  printAndExit([
    `payout plan: ${fixture.runId}`,
    `  hotel        ${fixture.hotelId}`,
    `  owner        ${fixture.ownerId}`,
    `  account      ${fixture.connectedAccountId}`,
    `  cutoff       ${fixture.cutoffDate}`,
    `  bookings     ${fixture.bookings.length} expected eligible (limit ${limit})`,
    `  mode         ${mode} (concurrency ${concurrency})`,
    `  provider     ${fixture.provider.journalPath}`,
    `  artifacts    ${outDir}/`,
    "  note         component benchmark: calls the payout service, not the admin HTTP API",
    "",
    "dry run: nothing was started.",
  ]);
  process.exit(0);
}

const startedAt = new Date();
const { payoutService, processPayout, sequelize } = await loadApplication();

let generated = { scanned: 0, created: 0, payouts: [] };
const generation = { status: "skipped", durationMs: null, error: null };
if (mode !== "process" && mode !== "verify") {
  const start = Date.now();
  try {
    generated = await payoutService.createEligiblePayouts({
      cutoffDate: new Date(fixture.cutoffDate),
      hotelId: fixture.hotelId,
      ownerId: fixture.ownerId,
      limit,
    });
    generation.status = "observed";
    generation.durationMs = Date.now() - start;
  } catch (generationError) {
    generation.status = "failed";
    generation.error = generationError.message;
    generation.durationMs = Date.now() - start;
  }
}

const payoutIds = flags["payout-id"]
  ? String(flags["payout-id"])
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean)
  : (generated.payouts?.map((payout) => payout.id) ??
    parseRows(
      runMysql(
        `SELECT id FROM payouts
        WHERE hotel_id = '${fixture.hotelId}' AND owner_id = '${fixture.ownerId}'
          AND status = 'pending' LIMIT ${Math.max(1, Math.floor(limit))};`,
        { envFile },
      ),
      ["id"],
    ).map((row) => row.id));

const processing = [];
if (mode !== "generate" && mode !== "verify") {
  let index = 0;
  const workers = Array.from(
    { length: Math.min(concurrency, payoutIds.length) },
    async () => {
      while (index < payoutIds.length) {
        const payoutId = payoutIds[index];
        index += 1;
        const started = Date.now();
        try {
          const payout = await processPayout(payoutId, { actorUserId: null });
          processing.push({
            payoutId,
            status: payout?.status ?? "unknown",
            durationMs: Date.now() - started,
          });
        } catch (processError) {
          processing.push({
            payoutId,
            status: "error",
            error: processError.code ?? processError.message,
            durationMs: Date.now() - started,
          });
        }
      }
    },
  );
  await Promise.all(workers);
}

const payoutRows =
  payoutIds.length === 0
    ? []
    : parseRows(
        runMysql(
          `SELECT id, amount, currency, status, provider_transfer_id, failure_code
             FROM payouts WHERE id IN (${sqlList(payoutIds)});`,
          { envFile },
        ),
        [
          "id",
          "amount",
          "currency",
          "status",
          "provider_transfer_id",
          "failure_code",
        ],
      );
const itemRows =
  payoutIds.length === 0
    ? []
    : parseRows(
        runMysql(
          `SELECT id, payout_id, booking_id, net_amount, currency
             FROM payout_items WHERE payout_id IN (${sqlList(payoutIds)});`,
          { envFile },
        ),
        ["id", "payout_id", "booking_id", "net_amount", "currency"],
      );
const ledgerRows =
  payoutIds.length === 0
    ? []
    : parseRows(
        runMysql(
          `SELECT entry_group_key, event_type, direction, amount, currency, payout_id
             FROM ledger_entries WHERE payout_id IN (${sqlList(payoutIds)});`,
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

let journal = [];
try {
  journal = parseJournal(readFileSync(fixture.provider.journalPath, "utf8"));
} catch (readError) {
  process.stderr.write(
    `run-payout: provider journal unavailable: ${readError.message}\n`,
  );
}

const verification = verifyPayoutRun({
  expectedBookings: fixture.bookings,
  payouts: payoutRows,
  payoutItems: itemRows,
  journal,
  ledgerEntries: ledgerRows,
});
const finishedAt = new Date();

mkdirSync(outDir, { recursive: true });
writeJson(path.join(outDir, "analysis.json"), {
  schemaVersion: 1,
  runId: fixture.runId,
  generatedAt: finishedAt.toISOString(),
  kind: "component-benchmark",
  scope: "payout generation/processing service; not HTTP API latency",
  startedAt: startedAt.toISOString(),
  finishedAt: finishedAt.toISOString(),
  offered: {
    expectedBookings: fixture.bookings.length,
    limit,
    mode,
    concurrency,
  },
  generation,
  processing: {
    attempted: processing.length,
    settled: processing.filter((entry) => entry.status === "paid").length,
    failed: processing.filter((entry) => entry.status === "error").length,
    durationMs: processing.reduce((sum, entry) => sum + entry.durationMs, 0),
  },
});
writeJson(path.join(outDir, "verification.json"), {
  schemaVersion: 1,
  runId: fixture.runId,
  ...verification,
});

process.stdout.write(
  `payout: generated ${generated.created} from ${generated.scanned} scanned, ` +
    `processed ${processing.length}, ${verification.ok ? "verified" : "VERIFICATION FAILED"}\n` +
    `  artifacts ${outDir}/\n`,
);

await sequelize.close().catch(() => {});
process.exit(verification.ok && generation.status !== "failed" ? 0 : 1);
