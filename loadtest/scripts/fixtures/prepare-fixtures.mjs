#!/usr/bin/env node
/**
 * Create, reset or inspect a contention fixture on the local stack.
 *
 *   node scripts/fixtures/prepare-fixtures.mjs --out loadtest/fixtures/generated/run.json \
 *     --rooms 5 --guests 20
 *   node scripts/fixtures/prepare-fixtures.mjs --fixture FILE --reset --total-rooms 1
 *   node scripts/fixtures/prepare-fixtures.mjs --fixture FILE --plan --case last-room
 *
 * A fixture is one isolated hotel + room + stay window in the local MySQL, plus
 * N verified Keycloak guest identities. `run-contention.sh` calls `--reset`
 * before each case so cases cannot inherit each other's allocations.
 *
 * Safety:
 *   - target must be `local`; fixture SQL is refused for any other target;
 *   - the hotel name carries `loadtest-fixture:<runId>`, and cleanup checks it;
 *   - every interpolated value is validated (UUID / ISO date / small integer).
 *
 * Not created here: the `users` rows the API auto-provisions. They are inert and
 * keyed by the run-specific identity emails (the same convention the booking
 * funnel already uses).
 */

import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  LOADTEST_DIR,
  REPO_ROOT,
  parseFlags,
  printAndExit,
  readJson,
  requireFlag,
  runMysql,
  writeJson,
} from '../../lib/runtime.mjs';
import {
  adminToken,
  audienceList,
  decodeJwt,
  deleteUsers,
  ensureIdentity,
  mintToken,
} from '../../lib/keycloak.mjs';
import { defaultStay, fixtureMarker, validateFixture } from '../../lib/fixtures/fixture.mjs';
import {
  renderCleanupFixtureSql,
  renderPrepareFixtureSql,
  renderResetFixtureSql,
} from '../../lib/fixtures/fixture-sql.mjs';
import { casePlan } from '../../lib/fixtures/contention.mjs';
import { utcStamp } from '../../lib/dates.mjs';

const SQL_DIR = path.join(LOADTEST_DIR, 'scripts/fixtures/sql');
const BOOLEANS = ['dry-run', 'reset', 'plan', 'force', 'help'];

function usage() {
  printAndExit(
    [
      'usage: prepare-fixtures.mjs --out FILE [--rooms N] [--guests N] [--nights N]',
      '       prepare-fixtures.mjs --fixture FILE --reset --total-rooms N',
      '       prepare-fixtures.mjs --fixture FILE --plan --case NAME',
      '',
      'flags: --run-id, --check-in, --check-out, --api-base-url, --keycloak-url,',
      '       --realm, --client-id, --audience, --mysql-env-file,',
      '       --keycloak-admin-container, --keycloak-admin-username,',
      '       --keycloak-admin-password, --dry-run, --force',
    ].join('\n')
  );
}

function template(name) {
  return readFileSync(path.join(SQL_DIR, name), 'utf8');
}

function loadFixture(file) {
  const result = validateFixture(readJson(file));
  if (!result.ok) {
    throw new Error(result.errors.map((error) => error.message).join('; '));
  }
  return result.fixture;
}

async function main(argv) {
  const { flags, error } = parseFlags(argv, { booleans: BOOLEANS });
  if (error) return printAndExit([`error: ${error}`, 'run with --help'], 2);
  if (flags.help) return usage();

  const envFile = flags['mysql-env-file'];
  const runId = flags['run-id'] ?? `contention-fixture-${utcStamp()}`;

  // Plan mode: no writes.
  if (flags.plan) {
    const fixture = loadFixture(requireFlag(flags, 'fixture', '--fixture is required with --plan'));
    const caseName = requireFlag(flags, 'case', '--case is required with --plan');
    const plan = casePlan(caseName, { identities: fixture.identities.length });
    return printAndExit([
      JSON.stringify({ fixture: { runId: fixture.runId, nights: fixture.checkIn + '..' + fixture.checkOut }, plan }, null, 2),
    ]);
  }

  // Reset mode: delete allocations, restore inventory for one case capacity.
  if (flags.reset) {
    const fixture = loadFixture(requireFlag(flags, 'fixture', '--fixture is required with --reset'));
    const totalRooms = Number(flags['total-rooms'] ?? fixture.defaultRooms);
    const sql = renderResetFixtureSql(fixture, totalRooms, template('reset-fixture.sql'));

    if (flags['dry-run']) {
      return printAndExit(['-- dry run: the following SQL would run', '', sql]);
    }
    runMysql(sql, { envFile });
    return printAndExit([
      `fixture reset: ${fixture.runId} (${fixture.checkIn}..${fixture.checkOut}, total_rooms=${totalRooms})`,
    ]);
  }

  // Create mode.
  const out = requireFlag(flags, 'out', '--out is required (or use --reset/--plan)');
  if (existsSync(out) && !flags.force) {
    return printAndExit([`error: ${out} already exists; pass --force to overwrite`], 2);
  }

  const stay = defaultStay();
  const checkIn = flags['check-in'] ?? stay.checkIn;
  const checkOut = flags['check-out'] ?? stay.checkOut;
  const rooms = Number(flags.rooms ?? 5);
  const guests = Number(flags.guests ?? 20);

  if (!Number.isInteger(guests) || guests < 2 || guests > 100) {
    return printAndExit(['error: --guests must be an integer between 2 and 100'], 2);
  }

  const apiBaseUrl = (flags['api-base-url'] ?? process.env.BASE_URL ?? 'http://localhost:3000').replace(
    /\/+$/,
    ''
  );
  const keycloak = {
    url: (flags['keycloak-url'] ?? process.env.KEYCLOAK_URL ?? 'http://localhost:8080').replace(/\/+$/, ''),
    realm: flags.realm ?? process.env.KEYCLOAK_REALM ?? 'travelnest',
    clientId: flags['client-id'] ?? process.env.CLIENT_ID ?? 'travelnest-loadtest',
    audience: flags.audience ?? process.env.KEYCLOAK_AUDIENCE ?? 'travelnest-web',
  };

  const fixture = {
    schemaVersion: 1,
    runId,
    target: 'local',
    apiBaseUrl,
    keycloak,
    hotelId: randomUUID(),
    roomId: randomUUID(),
    marker: fixtureMarker(runId),
    checkIn,
    checkOut,
    defaultRooms: rooms,
    identities: Array.from({ length: guests }, (_, index) => ({
      index: index + 1,
      username: `loadtest+contention-${runId}-${index + 1}@example.com`,
      password: randomBytes(18).toString('base64url'),
      subject: null,
    })),
    createdAt: new Date().toISOString(),
  };

  const validated = validateFixture(fixture);
  if (!validated.ok) {
    return printAndExit(
      ['error: generated fixture is invalid', ...validated.errors.map((e) => `  - ${e.message}`)],
      2
    );
  }
  const prepared = validated.fixture;
  const sql = renderPrepareFixtureSql(prepared, rooms, template('prepare-fixtures.sql'));

  if (flags['dry-run']) {
    return printAndExit([
      '-- dry run: nothing created',
      `fixture: ${runId} (${checkIn}..${checkOut}, rooms=${rooms}, identities=${guests})`,
      `hotel:   ${prepared.hotelId}`,
      `room:    ${prepared.roomId}`,
      `marker:  ${prepared.marker}`,
      '',
      sql,
    ]);
  }

  let admin = null;
  let createdUsernames = [];
  let hotelInserted = false;

  try {
    runMysql(sql, { envFile });
    hotelInserted = true;

    admin = await adminToken(keycloak, {
      username: flags['keycloak-admin-username'],
      password: flags['keycloak-admin-password'],
      container: flags['keycloak-admin-container'],
    });
    for (const identity of prepared.identities) {
      const { userId } = await ensureIdentity(keycloak, admin, identity);
      const token = await mintToken(keycloak, identity.username, identity.password);
      if (!token) throw new Error(`identity ${identity.index} could not authenticate`);
      const claims = decodeJwt(token);
      const audiences = audienceList(claims);
      if (claims.email_verified !== true) {
        throw new Error(`identity ${identity.index} is missing email_verified`);
      }
      if (!audiences.includes(keycloak.audience)) {
        throw new Error(
          `identity ${identity.index} token audience is ${audiences.join(',')} (expected ${keycloak.audience})`
        );
      }
      identity.subject = claims.sub ?? userId;
      createdUsernames.push(identity.username);
      process.stdout.write(`verified identity ${identity.index}/${prepared.identities.length}\n`);
    }

    mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    writeJson(path.resolve(out), prepared, { mode: 0o600 });

    return printAndExit([
      '',
      `fixture ready: ${path.resolve(out)}`,
      `  run:      ${runId}`,
      `  hotel:    ${prepared.hotelId}`,
      `  room:     ${prepared.roomId}`,
      `  stay:     ${checkIn} .. ${checkOut} (${rooms} rooms)`,
      `  guests:   ${prepared.identities.length}`,
      '',
      'run a case:',
      `  make loadtest-contention TARGET=local FIXTURE=${path.relative(REPO_ROOT, path.resolve(out))} CASE=last-room`,
    ]);
  } catch (error) {
    process.stderr.write(`error: ${error.message}\n`);
    process.stderr.write('rolling back the partial fixture...\n');
    if (admin && createdUsernames.length > 0) {
      await deleteUsers(keycloak, admin, createdUsernames).catch(() => {});
    }
    if (hotelInserted) {
      try {
        runMysql(
          renderCleanupFixtureSql(prepared, template('cleanup-fixture.sql')),
          { envFile }
        );
      } catch (cleanupError) {
        process.stderr.write(`cleanup failed: ${cleanupError.message}\n`);
      }
    }
    process.exitCode = 1;
  }
}

main(process.argv.slice(2)).catch((error) => {
  process.stderr.write(`error: ${error.message}\n`);
  process.exitCode = 1;
});
