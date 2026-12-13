#!/usr/bin/env node
/**
 * Prepare a payout fixture from a paid financial fixture.
 *
 *   node loadtest/scripts/fixtures/prepare-payout-fixtures.mjs \
 *     --financial-fixture loadtest/fixtures/generated/financial-<id>.json \
 *     --owner-id <uuid> --connected-account-id <uuid> \
 *     --out loadtest/fixtures/generated/payout-<id>.json
 *
 * The hotel must already have that owner (hotel_users role `owner`) and a
 * payout-ready connected account. Those are normally created through the admin
 * onboarding flow; this script verifies them rather than forging them. The
 * fixture's bookings must have checked out before the cutoff date.
 */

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

function usage(message) {
  if (message) process.stderr.write(`prepare-payout-fixtures: ${message}\n`);
  process.stderr.write(
    "usage: prepare-payout-fixtures.mjs --financial-fixture FILE --owner-id UUID\n" +
      "         --connected-account-id UUID --out FILE [--cutoff-date ISO]\n" +
      "         [--mysql-env-file FILE]\n",
  );
  process.exitCode = 2;
  return 2;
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
for (const required of [
  "financial-fixture",
  "owner-id",
  "connected-account-id",
  "out",
]) {
  if (!flags[required]) {
    usage(`--${required} is required`);
    process.exit(2);
  }
}

const validated = validateFinancialFixture(
  readJson(flags["financial-fixture"]),
);
if (!validated.ok) {
  process.stderr.write("prepare-payout-fixtures: invalid financial fixture\n");
  for (const entry of validated.errors)
    process.stderr.write(`  - ${entry.message}\n`);
  process.exit(2);
}
const financial = validated.fixture;
const envFile = flags["mysql-env-file"] ?? process.env.LOADTEST_MYSQL_ENV_FILE;
const cutoffDate = flags["cutoff-date"] ?? new Date().toISOString();

const hotelRows = parseRows(
  runMysql(`SELECT id, name FROM hotels WHERE id = '${financial.hotelId}';`, {
    envFile,
  }),
  ["id", "name"],
);
if (hotelRows.length !== 1) {
  usage(`hotel ${financial.hotelId} was not found`);
  process.exit(2);
}

const ownerRows = parseRows(
  runMysql(
    `SELECT hu.user_id, r.name AS role_name
       FROM hotel_users hu JOIN roles r ON r.id = hu.role_id
      WHERE hu.hotel_id = '${financial.hotelId}'
        AND hu.user_id = '${flags["owner-id"]}'
        AND r.name = 'owner';`,
    { envFile },
  ),
  ["user_id", "role_name"],
);
if (ownerRows.length !== 1) {
  usage(
    `user ${flags["owner-id"]} is not an owner of hotel ${financial.hotelId}`,
  );
  process.exit(2);
}

const accountRows = parseRows(
  runMysql(
    `SELECT id, user_id, hotel_id, payouts_enabled, onboarding_status
       FROM connected_payment_accounts
      WHERE id = '${flags["connected-account-id"]}';`,
    { envFile },
  ),
  ["id", "user_id", "hotel_id", "payouts_enabled", "onboarding_status"],
);
const account = accountRows[0];
if (!account) {
  usage(`connected account ${flags["connected-account-id"]} was not found`);
  process.exit(2);
}
if (
  String(account.user_id) !== String(flags["owner-id"]) ||
  (account.hotel_id &&
    String(account.hotel_id) !== String(financial.hotelId)) ||
  !["1", "true"].includes(String(account.payouts_enabled)) ||
  account.onboarding_status !== "completed"
) {
  usage(
    `connected account ${account.id} is not payout-ready for owner ${flags["owner-id"]} / hotel ${financial.hotelId}`,
  );
  process.exit(2);
}

const bookingRows = parseRows(
  runMysql(
    `SELECT id, check_out_date, status FROM bookings
      WHERE id IN (${financial.bookings.map((booking) => `'${booking.id}'`).join(", ")});`,
    { envFile },
  ),
  ["id", "check_out_date", "status"],
);
const byId = new Map(bookingRows.map((row) => [row.id, row]));
const eligible = [];
for (const booking of financial.bookings) {
  const row = byId.get(booking.id);
  if (!row) continue;
  if (!["confirmed", "completed"].includes(row.status)) continue;
  if (Date.parse(`${row.check_out_date}T23:59:59Z`) > Date.parse(cutoffDate))
    continue;
  eligible.push({
    id: booking.id,
    amount: booking.amount,
    currency: booking.currency,
  });
}
if (eligible.length === 0) {
  usage("no fixture booking checked out before the cutoff date");
  process.exit(2);
}

writeJson(
  path.resolve(flags.out),
  {
    schemaVersion: 1,
    runId: financial.runId,
    target: "local",
    hotelId: financial.hotelId,
    ownerId: flags["owner-id"],
    connectedAccountId: account.id,
    cutoffDate,
    provider: { journalPath: financial.provider.journalPath },
    bookings: eligible,
    createdAt: new Date().toISOString(),
  },
  { mode: 0o600 },
);

process.stdout.write(
  `payout fixture: ${eligible.length}/${financial.bookings.length} eligible booking(s) -> ${path.resolve(
    flags.out,
  )}\n`,
);
