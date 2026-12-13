#!/usr/bin/env node
/**
 * Force one fixture-owned hold into the past and wait for the hold-expiry worker
 * to release it.
 *
 *   node scripts/fixtures/expire-hold.mjs --fixture FILE --hold-id UUID [--wait-seconds 90]
 *
 * Why a SQL mutation: the API hardcodes a 15-minute hold duration, so waiting for
 * a natural expiry would make the case untestable. Moving `expires_at` into the
 * past is exactly the state the worker is designed to find; the hold and its
 * inventory remain the fixture's own rows.
 *
 * This does NOT release the hold itself. It waits for the BullMQ worker
 * (`yarn dev:bullmq-worker`) to do it, so the case measures the real expiry path.
 * If the hold is still active after the timeout, the worker is not running and the
 * caller must not treat the run as measured.
 */

import {
  parseFlags,
  parseRows,
  printAndExit,
  readJson,
  requireFlag,
  runMysql,
} from '../../lib/runtime.mjs';
import { validateFixture } from '../../lib/fixtures/fixture.mjs';

const BOOLEANS = ['help', 'dry-run', 'no-wait'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function usage() {
  printAndExit(
    [
      'usage: expire-hold.mjs --fixture FILE --hold-id UUID',
      '       [--wait-seconds 90] [--poll-seconds 2] [--no-wait] [--dry-run] [--mysql-env-file FILE]',
    ].join('\n')
  );
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main(argv) {
  const { flags, error } = parseFlags(argv, { booleans: BOOLEANS });
  if (error) return printAndExit([`error: ${error}`], 2);
  if (flags.help) return usage();

  const fixtureFile = requireFlag(flags, 'fixture', '--fixture is required');
  const holdId = requireFlag(flags, 'hold-id', '--hold-id is required');
  if (!UUID_RE.test(holdId)) return printAndExit(['error: --hold-id must be a UUID'], 2);

  const validated = validateFixture(readJson(fixtureFile));
  if (!validated.ok) {
    return printAndExit(
      ['error: invalid fixture', ...validated.errors.map((e) => `  - ${e.message}`)],
      2
    );
  }
  const fixture = validated.fixture;
  const envFile = flags['mysql-env-file'];
  const waitSeconds = Number(flags['wait-seconds'] ?? 90);
  const pollSeconds = Number(flags['poll-seconds'] ?? 2);

  const rows = parseRows(
    runMysql(
      `SELECT id, status, expires_at FROM holds
        WHERE id = '${holdId}' AND hotel_id = '${fixture.hotelId}';`,
      { envFile }
    ),
    ['id', 'status', 'expires_at']
  );
  if (rows.length === 0 || rows[0].id !== holdId) {
    return printAndExit(
      [`error: hold ${holdId} does not belong to fixture hotel ${fixture.hotelId}`],
      2
    );
  }

  if (rows[0].status === 'expired') {
    return printAndExit([`hold already expired (${rows[0].expires_at})`]);
  }
  if (rows[0].status !== 'active') {
    return printAndExit([`error: hold is ${rows[0].status}, not active; expiry cannot be measured`], 2);
  }

  const update = `UPDATE holds
                     SET expires_at = NOW() - INTERVAL 1 MINUTE
                   WHERE id = '${holdId}'
                     AND hotel_id = '${fixture.hotelId}'
                     AND status = 'active';`;

  if (flags['dry-run']) {
    return printAndExit([
      `hold ${holdId} is active (expires_at ${rows[0].expires_at})`,
      `would run:\n${update}`,
      `then poll every ${pollSeconds}s for up to ${waitSeconds}s for status=expired`,
    ]);
  }

  process.stdout.write(`forcing hold ${holdId} to expire...\n`);
  runMysql(update, { envFile });

  if (flags['no-wait']) {
    return printAndExit(['expires_at moved into the past; not waiting for the worker']);
  }

  const deadline = Date.now() + waitSeconds * 1000;
  let status = null;
  let releasedAt = null;

  while (Date.now() < deadline) {
    const current = parseRows(
      runMysql(
        `SELECT status, released_at FROM holds WHERE id = '${holdId}';`,
        { envFile }
      ),
      ['status', 'released_at']
    )[0];
    status = current?.status ?? null;
    releasedAt = current?.released_at ?? null;
    if (status === 'expired') break;
    if (status !== 'active') break;
    await sleep(pollSeconds * 1000);
  }

  if (status !== 'expired') {
    process.stderr.write(
      `hold ${holdId} was not expired within ${waitSeconds}s (status: ${status ?? 'missing'}).\n` +
        'The hold-expiry case needs the BullMQ worker running:\n' +
        '  yarn dev:bullmq-worker\n' +
        'Start it, reset the fixture and run the case again.\n'
    );
    process.exitCode = 2;
    return 2;
  }

  return printAndExit([`hold expired: ${holdId} (released_at ${releasedAt})`]);
}

main(process.argv.slice(2)).catch((error) => {
  process.stderr.write(`expire-hold: ${error.message}\n`);
  process.exitCode = 1;
});
