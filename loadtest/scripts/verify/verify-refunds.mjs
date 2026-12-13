#!/usr/bin/env node
/**
 * Read-only reconciliation for a paid cancellation/refund run.
 *
 *   node loadtest/scripts/verify/verify-refunds.mjs --run-dir results/<id> \
 *     --fixture loadtest/fixtures/generated/financial-<id>.json
 *
 * Reads bookings, refunds, ledger entries and the provider journal, then applies
 * the independent checks in lib/verify/refund-verification.mjs. Writes
 * `verification.json` and exits non-zero when an invariant fails, even if k6
 * passed.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import {
  parseFlags,
  parseRows,
  printAndExit,
  readJson,
  requireFlag,
  runMysql,
  writeJson,
} from "../../lib/runtime.mjs";
import { validateFinancialFixture } from "../../lib/fixtures/financial-fixture.mjs";
import { parseJournal } from "../../lib/verify/provider-journal.mjs";
import { verifyRefundRun } from "../../lib/verify/refund-verification.mjs";

function usage(message) {
  if (message) process.stderr.write(`verify-refunds: ${message}\n`);
  process.stderr.write(
    "usage: verify-refunds.mjs --run-dir <dir> --fixture <financial.json> [--mysql-env-file FILE]\n",
  );
  process.exitCode = 2;
  return 2;
}

function sqlList(ids) {
  return ids.map((id) => `'${id}'`).join(", ");
}

function parseJsonColumn(value) {
  if (value === null || value === undefined || value === "") return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

const { flags, error } = parseFlags(process.argv.slice(2), {
  booleans: ["help"],
});
if (error) {
  usage(error);
  process.exit(2);
}
if (flags.help) {
  usage();
  process.exit(0);
}
if (!flags["run-dir"] || !flags.fixture) {
  usage("--run-dir and --fixture are required");
  process.exit(2);
}

const runDir = path.resolve(flags["run-dir"]);
const envFile = flags["mysql-env-file"] ?? process.env.LOADTEST_MYSQL_ENV_FILE;
const validated = validateFinancialFixture(readJson(flags.fixture));
if (!validated.ok) {
  process.stderr.write("verify-refunds: invalid financial fixture\n");
  for (const entry of validated.errors)
    process.stderr.write(`  - ${entry.message}\n`);
  process.exit(2);
}
const fixture = validated.fixture;
const ids = fixture.bookings.map((booking) => booking.id);

const bookingRows = parseRows(
  runMysql(
    `SELECT id, status, cancellation_decision FROM bookings WHERE id IN (${sqlList(ids)});`,
    { envFile },
  ),
  ["id", "status", "cancellation_decision"],
).map((row) => ({
  ...row,
  cancellation_decision: parseJsonColumn(row.cancellation_decision),
}));

const refundRows =
  ids.length === 0
    ? []
    : parseRows(
        runMysql(
          `SELECT id, booking_id, amount, currency, status, provider_refund_id
             FROM refunds WHERE booking_id IN (${sqlList(ids)});`,
          { envFile },
        ),
        [
          "id",
          "booking_id",
          "amount",
          "currency",
          "status",
          "provider_refund_id",
        ],
      );

const refundIds = refundRows.map((refund) => refund.id);
const ledgerRows =
  refundIds.length === 0
    ? []
    : parseRows(
        runMysql(
          `SELECT entry_group_key, event_type, direction, amount, currency, refund_id
             FROM ledger_entries WHERE refund_id IN (${sqlList(refundIds)});`,
          { envFile },
        ),
        [
          "entry_group_key",
          "event_type",
          "direction",
          "amount",
          "currency",
          "refund_id",
        ],
      );

const inventoryRows = parseRows(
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

let journal = [];
try {
  journal = parseJournal(readFileSync(fixture.provider.journalPath, "utf8"));
} catch (readError) {
  process.stderr.write(
    `verify-refunds: provider journal unavailable (${readError.message}); provider checks will fail\n`,
  );
}

const verification = verifyRefundRun({
  fixture,
  bookings: bookingRows,
  refunds: refundRows,
  ledgerEntries: ledgerRows,
  journal,
  inventoryRows,
});

writeJson(path.join(runDir, "verification.json"), {
  schemaVersion: 1,
  runId: path.basename(runDir),
  generatedAt: new Date().toISOString(),
  fixture: { runId: fixture.runId, bookings: fixture.bookings.length },
  ...verification,
});

try {
  // The manifest keeps a link, not a copy of the evidence.
  const { execFileSync } = await import("node:child_process");
  execFileSync(
    process.execPath,
    [
      path.join(import.meta.dirname, "../run/run-record.mjs"),
      "update",
      "--run-dir",
      runDir,
      "--patch-json",
      JSON.stringify({
        verification: { required: true },
        artifacts: { verification: "verification.json" },
      }),
    ],
    { stdio: "ignore" },
  );
} catch {
  // A read-only or partial artifact directory must still keep the verification.
}

process.stdout.write(
  `refunds: ${verification.summary.cancelledBookings}/${verification.summary.expectedBookings} cancelled, ` +
    `${verification.summary.refunds} refund(s), ${verification.summary.failedChecks} failed check(s)\n`,
);
if (!verification.ok) {
  for (const check of verification.checks
    .filter((entry) => entry.ok === false)
    .slice(0, 10)) {
    process.stderr.write(`  - ${check.id}: ${check.message}\n`);
  }
  for (const entry of verification.unresolved.slice(0, 10)) {
    process.stderr.write(
      `  - unresolved ${entry.bookingId}: ${entry.reason}\n`,
    );
  }
}
process.exit(verification.ok ? 0 : 1);
