#!/usr/bin/env node
/**
 * Prepare a multi-hotel payout fixture for the P6 concurrency cases.
 *
 *   STRIPE_API_BASE=http://127.0.0.1:4250 STRIPE_SIMULATOR_ALLOW=1 \
 *   node loadtest/scripts/fixtures/prepare-payout-batch-fixtures.mjs \
 *     --hotels 8 --bookings-per-hotel 2 --run-id p6-cases \
 *     --provider-url http://127.0.0.1:4250 \
 *     --provider-journal /tmp/tn-p6-provider/journal.jsonl \
 *     --out-dir loadtest/fixtures/generated/p6-cases \
 *     --mysql-env-file /tmp/opencode/p6.env
 *
 * This is a component fixture: it creates the domain rows payoutGeneration
 * consumes (owners, hotels, past-checkout confirmed bookings, completed payment
 * transactions) and posts the payment ledger through the same application
 * service production uses. It does not forge paid provider events or payout
 * rows, and it is excluded from the measured window.
 *
 * Each hotel gets its own connected account, created in the lab provider
 * simulator, so payout processing exercises the real transfer destination check.
 * One JSON fixture per hotel plus `manifest.json` is written for run-payout-cases.
 */

import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import path from "node:path";
import {
  parseFlags,
  printAndExit,
  REPO_ROOT,
  requireFlag,
  writeJson,
} from "../../lib/runtime.mjs";
import { utcStamp } from "../../lib/dates.mjs";

const require = createRequire(import.meta.url);
const BOOLEANS = ["help", "dry-run", "force"];

function usage(message) {
  if (message) process.stderr.write(`prepare-payout-batch-fixtures: ${message}\n`);
  process.stderr.write(
    "usage: prepare-payout-batch-fixtures.mjs --run-id ID --out-dir DIR\n" +
      "         --provider-url URL --provider-journal FILE [--hotels 8]\n" +
      "         [--bookings-per-hotel 2] [--cutoff-date ISO]\n" +
      "         [--mysql-env-file FILE] [--dry-run] [--force]\n",
  );
  process.exitCode = 2;
  return 2;
}

await (async () => {
const { flags, error } = parseFlags(process.argv.slice(2), { booleans: BOOLEANS });
if (error) return usage(error);
if (flags.help) return usage();

const runId = flags["run-id"] ?? `p6-cases-${utcStamp()}`;
const outDir = path.resolve(requireFlag(flags, "out-dir", "--out-dir is required"));
const providerUrl = (
  flags["provider-url"] ?? "http://127.0.0.1:4250"
).replace(/\/+$/, "");
const providerJournal = path.resolve(
  requireFlag(flags, "provider-journal", "--provider-journal is required"),
);
const hotels = Number(flags.hotels ?? 8);
const bookingsPerHotel = Number(flags["bookings-per-hotel"] ?? 2);
const cutoffDate =
  flags["cutoff-date"] ?? new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
const envFile = flags["mysql-env-file"];

if (!Number.isInteger(hotels) || hotels < 1 || hotels > 30) {
  return usage("--hotels must be an integer 1..30");
}
if (!Number.isInteger(bookingsPerHotel) || bookingsPerHotel < 1 || bookingsPerHotel > 20) {
  return usage("--bookings-per-hotel must be an integer 1..20");
}
if (!Number.isFinite(Date.parse(cutoffDate))) {
  return usage("--cutoff-date must be an ISO date");
}

if (flags["dry-run"]) {
  return printAndExit([
    `payout batch fixture plan: ${runId}`,
    `  hotels           ${hotels}`,
    `  bookings/hotel   ${bookingsPerHotel} (net $90.00 each)`,
    `  cutoff           ${cutoffDate}`,
    `  provider         ${providerUrl}`,
    `  journal          ${providerJournal}`,
    `  output           ${outDir}/`,
    "  note             rows are seeded through models + the payment ledger service; excluded from measurement",
    "",
    "dry run: nothing was started.",
  ]);
}

if (envFile) {
  // Values already exported by the caller win; this only fills the gaps so the
  // models and the independent SQL verifier see the same isolated schema.
  require("dotenv").config({ path: path.resolve(envFile) });
}
process.env.NODE_ENV = process.env.NODE_ENV || "development";
require(path.join(REPO_ROOT, "server/register-aliases"));

const db = require("@platform/database");
const paymentModule = require("@modules/payment");

async function createProviderAccount(index) {
  const form = new URLSearchParams({
    type: "express",
    country: "US",
    email: `p6-owner-${runId}-${index}@example.test`,
    "capabilities[transfers][requested]": "true",
  });
  const response = await fetch(`${providerUrl}/v1/accounts`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });
  const body = await response.json().catch(() => null);
  if (response.status !== 200 || !body?.id) {
    throw new Error(
      `provider account create failed (${response.status}): ${body?.error?.message ?? "unknown"}`,
    );
  }
  return body.id;
}

const stamp = Date.now();
const created = {
  users: [],
  hotels: [],
  connectedAccounts: [],
  bookings: [],
  transactions: [],
};

try {
  mkdirSync(outDir, { recursive: true });

  const [ownerRole] = await db.roles.findOrCreate({
    where: { name: "owner" },
    defaults: { description: "Hotel owner" },
  });
  const buyer = await db.users.create({
    email: `p6-buyer-${runId}-${stamp}@example.test`,
    first_name: "P6",
    last_name: "Buyer",
    status: "active",
  });
  created.users.push(buyer.id);

  const fixtures = [];
  for (let index = 0; index < hotels; index += 1) {
    const suffix = `${runId}-${stamp}-${index}`;
    const owner = await db.users.create({
      email: `p6-owner-${suffix}@example.test`,
      first_name: "P6",
      last_name: `Owner ${index}`,
      status: "active",
    });
    created.users.push(owner.id);

    const hotel = await db.hotels.create({
      name: `P6 fixture ${suffix}`,
      latitude: 10 + index / 100,
      longitude: 106 + index / 100,
      status: "active",
    });
    created.hotels.push(hotel.id);

    await db.hotel_users.create({
      hotel_id: hotel.id,
      user_id: owner.id,
      role_id: ownerRole.id,
      is_primary_owner: true,
    });

    const providerAccountId = await createProviderAccount(index);
    const connectedAccount = await db.connected_payment_accounts.create({
      user_id: owner.id,
      hotel_id: hotel.id,
      provider: "stripe",
      provider_account_id: providerAccountId,
      account_type: "express",
      payouts_enabled: true,
      details_submitted: true,
      onboarding_status: "completed",
    });
    created.connectedAccounts.push(connectedAccount.id);

    const bookings = [];
    for (let bookingIndex = 0; bookingIndex < bookingsPerHotel; bookingIndex += 1) {
      // Park the booking in the future until the case activates this hotel.
      // `payout-cases` moves the selected hotel's bookings behind the cutoff
      // with an explicit SQL step, so cases in one fixture set cannot consume
      // each other's balance.
      const checkIn = new Date(Date.now() + (10 + bookingIndex) * 24 * 60 * 60 * 1000);
      const checkOut = new Date(Date.now() + (12 + bookingIndex) * 24 * 60 * 60 * 1000);
      const booking = await db.bookings.create({
        buyer_id: buyer.id,
        hotel_id: hotel.id,
        booking_code: `P6-${suffix}-${bookingIndex}`,
        check_in_date: checkIn.toISOString().slice(0, 10),
        check_out_date: checkOut.toISOString().slice(0, 10),
        total_price: 100,
        platform_commission_amount: 10,
        currency: "USD",
        status: "pending",
      });
      created.bookings.push(booking.id);
      const transaction = await db.transactions.create({
        buyer_id: buyer.id,
        hotel_id: hotel.id,
        booking_id: booking.id,
        amount: 100,
        currency: "USD",
        status: "completed",
        transaction_type: "payment",
        stripe_payment_intent_id: `pi_p6_${suffix}_${bookingIndex}`,
      });
      created.transactions.push(transaction.id);
      await paymentModule.ledger.recordPaymentSucceeded({
        transaction,
        booking,
        ownerId: owner.id,
      });
      bookings.push({
        id: booking.id,
        amount: 100,
        netAmount: 90,
        currency: "USD",
      });
    }

    const fixture = {
      schemaVersion: 1,
      runId: `${runId}-hotel-${index}`,
      target: "local",
      hotelId: hotel.id,
      ownerId: owner.id,
      connectedAccountId: connectedAccount.id,
      cutoffDate,
      provider: { journalPath: providerJournal },
      bookings,
      createdAt: new Date().toISOString(),
    };
    const file = path.join(outDir, `payout-${runId}-hotel-${index}.json`);
    writeJson(file, fixture, { mode: 0o600 });
    fixtures.push({ index, hotelId: hotel.id, ownerId: owner.id, file });
  }

  const manifest = {
    schemaVersion: 1,
    runId,
    target: "local",
    provider: { mode: "simulator", url: providerUrl, journalPath: providerJournal },
    cutoffDate,
    hotels,
    bookingsPerHotel,
    fixtures,
    createdAt: new Date().toISOString(),
  };
  writeJson(path.join(outDir, "manifest.json"), manifest, { mode: 0o600 });

  process.stdout.write(
    `payout batch fixture: ${hotels} hotel(s) x ${bookingsPerHotel} booking(s) -> ${outDir}/\n`,
  );
  process.stdout.write(
    `  provider accounts ${created.connectedAccounts.length}; journal ${providerJournal}\n`,
  );
  // The payment module opens platform/Redis handles; a fixture CLI has no work
  // left once the files are written.
  process.exit(0);
} finally {
  await db.sequelize.close().catch(() => {});
}
})();
