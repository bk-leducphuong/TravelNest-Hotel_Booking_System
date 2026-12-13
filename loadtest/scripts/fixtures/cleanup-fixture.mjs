#!/usr/bin/env node
/**
 * Remove one contention fixture: its bookings, holds, inventory, room and hotel,
 * plus the Keycloak identities it created.
 *
 *   node scripts/fixtures/cleanup-fixture.mjs --fixture FILE            # preview only
 *   node scripts/fixtures/cleanup-fixture.mjs --fixture FILE --yes      # apply
 *
 * Refuses when the hotel name does not carry the fixture marker, so a stale or
 * hand-edited fixture file cannot delete a real hotel. The `users` rows the API
 * auto-provisioned are deliberately left in place: they are inert, tied to the
 * run-specific identity emails, and deleting them would cascade into unrelated
 * tables. That is the same convention the booking funnel already uses.
 */

import path from 'node:path';
import { readFileSync } from 'node:fs';
import {
  LOADTEST_DIR,
  parseFlags,
  parseRows,
  printAndExit,
  readJson,
  requireFlag,
  runMysql,
} from '../../lib/runtime.mjs';
import { validateFixture } from '../../lib/fixtures/fixture.mjs';
import { renderCleanupFixtureSql } from '../../lib/fixtures/fixture-sql.mjs';
import { adminToken, deleteUsers } from '../../lib/keycloak.mjs';

const BOOLEANS = ['help', 'yes', 'dry-run', 'keep-keycloak'];
const SQL_DIR = path.join(LOADTEST_DIR, 'scripts/fixtures/sql');

function usage() {
  printAndExit(
    [
      'usage: cleanup-fixture.mjs --fixture FILE [--yes] [--dry-run] [--keep-keycloak]',
      '       [--mysql-env-file FILE]',
      '       without --yes it only prints what would be deleted',
    ].join('\n')
  );
}

async function main(argv) {
  const { flags, error } = parseFlags(argv, { booleans: BOOLEANS });
  if (error) return printAndExit([`error: ${error}`], 2);
  if (flags.help) return usage();

  const fixtureFile = requireFlag(flags, 'fixture', '--fixture is required');
  const envFile = flags['mysql-env-file'];

  const validated = validateFixture(readJson(fixtureFile));
  if (!validated.ok) {
    return printAndExit(
      ['error: invalid fixture', ...validated.errors.map((e) => `  - ${e.message}`)],
      2
    );
  }
  const fixture = validated.fixture;

  const markerRows = parseRows(
    runMysql(`SELECT name FROM hotels WHERE id = '${fixture.hotelId}';`, { envFile }),
    ['name']
  );
  const hotelExists = markerRows.length > 0;
  if (hotelExists && markerRows[0].name !== fixture.marker) {
    return printAndExit(
      [
        'error: refusing to delete',
        `hotel ${fixture.hotelId} is named ${JSON.stringify(markerRows[0].name)},`,
        `expected marker ${fixture.marker}`,
      ],
      2
    );
  }

  const counts = parseRows(
    runMysql(
      `SELECT
         (SELECT COUNT(*) FROM bookings WHERE hotel_id = '${fixture.hotelId}') AS bookings,
         (SELECT COUNT(*) FROM holds WHERE hotel_id = '${fixture.hotelId}') AS holds,
         (SELECT COUNT(*) FROM room_inventory WHERE room_id = '${fixture.roomId}') AS inventory;`,
      { envFile }
    ),
    ['bookings', 'holds', 'inventory']
  )[0] ?? { bookings: '0', holds: '0', inventory: '0' };

  process.stdout.write(
    [
      `fixture ${fixture.runId} (${fixture.checkIn}..${fixture.checkOut})`,
      `  hotel:     ${fixture.hotelId} ${hotelExists ? '(present)' : '(already gone)'}`,
      `  room:      ${fixture.roomId}`,
      `  bookings:  ${counts.bookings}`,
      `  holds:     ${counts.holds}`,
      `  inventory: ${counts.inventory} row(s)`,
      `  identities:${fixture.identities.length} Keycloak user(s)`,
      '',
    ].join('\n')
  );

  if (!flags.yes || flags['dry-run']) {
    process.stdout.write('preview only: nothing deleted. Re-run with --yes to apply.\n');
    return 0;
  }

  // Webhook log rows are keyed by provider event id and reference the payment
  // intent inside their payload; collect the fixture's intents before the main
  // cleanup deletes its transactions.
  const paymentIntentIds = parseRows(
    runMysql(
      `SELECT DISTINCT stripe_payment_intent_id AS id
         FROM transactions
        WHERE booking_id IN (SELECT id FROM bookings WHERE hotel_id = '${fixture.hotelId}')
          AND stripe_payment_intent_id IS NOT NULL;`,
      { envFile }
    ),
    ['id']
  )
    .map((row) => row.id)
    .filter((id) => typeof id === 'string' && /^[A-Za-z0-9_]+$/.test(id));

  if (hotelExists || Number(counts.inventory) > 0 || Number(counts.holds) > 0) {
    runMysql(
      renderCleanupFixtureSql(fixture, readFileSync(path.join(SQL_DIR, 'cleanup-fixture.sql'), 'utf8')),
      { envFile }
    );
  }

  if (paymentIntentIds.length > 0) {
    const predicates = paymentIntentIds
      .map((id) => `payload LIKE '%${id}%'`)
      .join(' OR ');
    runMysql(`DELETE FROM webhook_event_logs WHERE ${predicates};`, { envFile });
  }

  const remaining = parseRows(
    runMysql(
      `SELECT
         (SELECT COUNT(*) FROM bookings WHERE hotel_id = '${fixture.hotelId}') AS bookings,
         (SELECT COUNT(*) FROM holds WHERE hotel_id = '${fixture.hotelId}') AS holds;`,
      { envFile }
    ),
    ['bookings', 'holds']
  )[0] ?? { bookings: '-', holds: '-' };
  process.stdout.write(`database: remaining bookings=${remaining.bookings} holds=${remaining.holds}\n`);

  if (!flags['keep-keycloak'] && fixture.keycloak) {
    try {
      const token = await adminToken(fixture.keycloak);
      const removed = await deleteUsers(
        fixture.keycloak,
        token,
        fixture.identities.map((identity) => identity.username)
      );
      process.stdout.write(`keycloak: removed ${removed}/${fixture.identities.length} identity user(s)\n`);
    } catch (error) {
      process.stdout.write(`keycloak: identities not removed (${error.message}); use --keep-keycloak next time\n`);
    }
  } else {
    process.stdout.write('keycloak: identities kept\n');
  }

  process.stdout.write('fixture removed.\n');
  return 0;
}

main(process.argv.slice(2)).catch((error) => {
  process.stderr.write(`cleanup-fixture: ${error.message}\n`);
  process.exitCode = 1;
});
