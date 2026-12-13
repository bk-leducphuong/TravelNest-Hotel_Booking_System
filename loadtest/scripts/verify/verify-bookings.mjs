#!/usr/bin/env node
/**
 * Verify a contention run against the database. Read-only.
 *
 *   node scripts/verify/verify-bookings.mjs --fixture FILE --case last-room \
 *     --run-dir results/<id> [--summary results/<id>/summary.json] \
 *     [--context /tmp/ctx.json] [--mysql-env-file server/.env.development]
 *
 * Writes `<run dir>/verification.json` and exits 1 when any invariant fails.
 * It is meant to run even when k6 failed: a failed load test still has to say
 * whether the database is correct.
 */

import path from 'node:path';
import { existsSync } from 'node:fs';
import {
  parseFlags,
  parseRows,
  printAndExit,
  readJson,
  requireFlag,
  runMysql,
  writeJson,
} from '../../lib/runtime.mjs';
import { validateFixture, fixtureNights } from '../../lib/fixtures/fixture.mjs';
import { casePlan } from '../../lib/fixtures/contention.mjs';
import { evaluateVerification } from '../../lib/verify/verification.mjs';

const BOOLEANS = ['help', 'json'];

function usage() {
  printAndExit(
    [
      'usage: verify-bookings.mjs --fixture FILE --case NAME --run-dir DIR',
      '       [--summary FILE] [--context FILE] [--mysql-env-file FILE] [--json]',
    ].join('\n')
  );
}

function fail(message, code = 2) {
  process.stderr.write(`verify-bookings: ${message}\n`);
  process.exitCode = code;
  return code;
}

function main(argv) {
  const { flags, error } = parseFlags(argv, { booleans: BOOLEANS });
  if (error) return fail(error);
  if (flags.help) return usage();

  const fixtureFile = requireFlag(flags, 'fixture', '--fixture is required');
  const caseName = requireFlag(flags, 'case', '--case is required');
  const runDir = path.resolve(requireFlag(flags, 'run-dir', '--run-dir is required'));
  const envFile = flags['mysql-env-file'];

  const validated = validateFixture(readJson(fixtureFile));
  if (!validated.ok) {
    return fail(validated.errors.map((e) => e.message).join('; '));
  }
  const fixture = validated.fixture;
  const plan = casePlan(caseName, { identities: fixture.identities.length });

  if (!existsSync(runDir)) return fail(`run directory not found: ${runDir}`);

  // Never verify against a hotel that is not this fixture.
  const markerRows = parseRows(
    runMysql(`SELECT name FROM hotels WHERE id = '${fixture.hotelId}';`, { envFile }),
    ['name']
  );
  if (markerRows.length === 0 || markerRows[0].name !== fixture.marker) {
    return fail(
      `fixture hotel ${fixture.hotelId} is missing or does not carry marker ${fixture.marker}; ` +
        'refusing to verify a stale fixture'
    );
  }

  const summaryPath = flags.summary ? path.resolve(flags.summary) : path.join(runDir, 'summary.json');
  const summary = existsSync(summaryPath) ? readJson(summaryPath) : null;

  let context = {};
  if (flags.context) {
    const prepared = readJson(flags.context);
    context = prepared.context ?? prepared;
  }

  const nights = fixtureNights(fixture);
  const inDate = fixture.checkIn;
  const outDate = fixture.checkOut;

  const inventory = parseRows(
    runMysql(
      `SELECT date, total_rooms, booked_rooms, held_rooms, status
         FROM room_inventory
        WHERE room_id = '${fixture.roomId}' AND date >= '${inDate}' AND date < '${outDate}'
        ORDER BY date;`,
      { envFile }
    ),
    ['date', 'total_rooms', 'booked_rooms', 'held_rooms', 'status']
  );

  const holdsByDate = parseRows(
    runMysql(
      `SELECT i.date AS date, COALESCE(SUM(hr.quantity), 0) AS qty
         FROM room_inventory i
         LEFT JOIN holds h
           ON h.hotel_id = '${fixture.hotelId}'
          AND h.status = 'active'
          AND h.expires_at > NOW()
          AND i.date >= h.check_in_date
          AND i.date < h.check_out_date
         LEFT JOIN hold_rooms hr ON hr.hold_id = h.id AND hr.room_id = i.room_id
        WHERE i.room_id = '${fixture.roomId}' AND i.date >= '${inDate}' AND i.date < '${outDate}'
        GROUP BY i.date
        ORDER BY i.date;`,
      { envFile }
    ),
    ['date', 'qty']
  );

  const bookingsByDate = parseRows(
    runMysql(
      `SELECT i.date AS date, COALESCE(SUM(br.quantity), 0) AS qty
         FROM room_inventory i
         LEFT JOIN bookings b
           ON b.hotel_id = '${fixture.hotelId}'
          AND b.status IN ('pending','pending_payment','payment_failed','confirmed','checked_in')
          AND i.date >= b.check_in_date
          AND i.date < b.check_out_date
         LEFT JOIN booking_rooms br ON br.booking_id = b.id AND br.room_id = i.room_id
        WHERE i.room_id = '${fixture.roomId}' AND i.date >= '${inDate}' AND i.date < '${outDate}'
        GROUP BY i.date
        ORDER BY i.date;`,
      { envFile }
    ),
    ['date', 'qty']
  );

  const fixtureBookings = parseRows(
    runMysql(
      `SELECT id, status, confirmed_at, hold_id FROM bookings WHERE hotel_id = '${fixture.hotelId}';`,
      { envFile }
    ),
    ['id', 'status', 'confirmed_at', 'hold_id']
  );

  const fixtureHolds = parseRows(
    runMysql(
      `SELECT id, status, released_at FROM holds WHERE hotel_id = '${fixture.hotelId}';`,
      { envFile }
    ),
    ['id', 'status', 'released_at']
  );

  const duplicateHolds = parseRows(
    runMysql(
      `SELECT hold_id, COUNT(*) AS count
         FROM bookings
        WHERE hotel_id = '${fixture.hotelId}'
        GROUP BY hold_id
       HAVING COUNT(*) > 1;`,
      { envFile }
    ),
    ['hold_id', 'count']
  );

  // Payment effects are only needed for the duplicate-event case; scoped by the
  // prepared booking so no other fixture rows are read.
  let paymentEffects = null;
  if (caseName === 'duplicate-payment-event' && context.bookingId) {
    const bookingId = context.bookingId;
    const txScope = `SELECT id FROM transactions WHERE booking_id = '${bookingId}'`;

    paymentEffects = {
      transactions: parseRows(
        runMysql(
          `SELECT id, status, stripe_charge_id FROM transactions
            WHERE booking_id = '${bookingId}' AND transaction_type = 'payment';`,
          { envFile }
        ),
        ['id', 'status', 'stripe_charge_id']
      ),
      payments: parseRows(
        runMysql(
          `SELECT id, transaction_id, payment_status FROM payments
            WHERE transaction_id IN (${txScope});`,
          { envFile }
        ),
        ['id', 'transaction_id', 'payment_status']
      ),
      ledger: parseRows(
        runMysql(
          `SELECT entry_group_id, direction, amount FROM ledger_entries
            WHERE transaction_id IN (${txScope});`,
          { envFile }
        ),
        ['entry_group_id', 'direction', 'amount']
      ),
      refunds: parseRows(
        runMysql(
          `SELECT id FROM refunds WHERE transaction_id IN (${txScope});`,
          { envFile }
        ),
        ['id']
      ),
      webhookStatuses: parseRows(
        runMysql(
          `SELECT status FROM webhook_event_logs WHERE event_id = '${context.eventId}';`,
          { envFile }
        ),
        ['status']
      ).map((row) => row.status),
    };
  }

  const verification = evaluateVerification({
    fixture,
    caseName,
    plan,
    summary,
    context,
    db: {
      inventory,
      holdsByDate,
      bookingsByDate,
      fixtureBookings,
      fixtureHolds,
      duplicateHolds,
      paymentEffects,
    },
  });

  writeJson(path.join(runDir, 'verification.json'), verification);

  if (flags.json) {
    process.stdout.write(`${JSON.stringify(verification, null, 2)}\n`);
  } else {
    const lines = [
      '',
      `verification — ${caseName} (${fixture.runId})`,
      '─────────────────────────────────────────────',
      ...verification.checks.map(
        (entry) => `  ${entry.ok ? 'PASS' : 'FAIL'}  ${entry.id.padEnd(34)} ${entry.message}`
      ),
      '',
      `verdict      ${verification.ok ? 'PASS' : 'FAIL'}`,
      '',
    ];
    process.stdout.write(`${lines.join('\n')}\n`);
  }

  if (!verification.ok) {
    process.stderr.write('verification failed; the run is not a correctness pass\n');
    process.exitCode = 1;
  }
  return process.exitCode ?? 0;
}

try {
  main(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`verify-bookings: ${error.message}\n`);
  process.exitCode = 2;
}
