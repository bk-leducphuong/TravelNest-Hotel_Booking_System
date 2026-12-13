/**
 * Render the SQL for fixture lifecycle steps.
 *
 * The templates under `scripts/fixtures/sql/` are committed and reviewable; this module
 * only substitutes values that have already been validated (UUIDs, ISO dates,
 * small integers, and marker strings restricted to a safe character set). That
 * is what keeps a fixture file from becoming SQL injection.
 *
 * Pure: no filesystem, no database. The CLIs read the templates and pipe the
 * rendered SQL to the mysql client.
 */

import { isUuid } from './fixture.mjs';
import { isIsoDate } from '../dates.mjs';

const SAFE_MARKER = /^[A-Za-z0-9 ._:-]{1,190}$/;

function assertUuid(value, label) {
  if (!isUuid(value)) throw new Error(`${label} must be a UUID, got ${JSON.stringify(value)}`);
  return value;
}

function assertDate(value, label) {
  if (!isIsoDate(value)) throw new Error(`${label} must be YYYY-MM-DD, got ${JSON.stringify(value)}`);
  return value;
}

function assertInt(value, label, { min = 1, max = 1000 } = {}) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${label} must be an integer between ${min} and ${max}`);
  }
  return value;
}

function assertMarker(value) {
  if (typeof value !== 'string' || !SAFE_MARKER.test(value)) {
    throw new Error('fixture marker contains unsupported characters');
  }
  return value;
}

/** Nights in [checkIn, checkOut). */
function nights(checkIn, checkOut) {
  const dates = [];
  const cursor = new Date(`${checkIn}T00:00:00.000Z`);
  const end = new Date(`${checkOut}T00:00:00.000Z`);
  while (cursor < end) {
    dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

/**
 * @param {object} fixture validated fixture
 * @param {number} totalRooms capacity for every night
 * @param {string} template  contents of scripts/fixtures/sql/prepare-fixtures.sql
 */
export function renderPrepareFixtureSql(fixture, totalRooms, template) {
  const hotelId = assertUuid(fixture.hotelId, 'hotelId');
  const roomId = assertUuid(fixture.roomId, 'roomId');
  const marker = assertMarker(fixture.marker);
  const checkIn = assertDate(fixture.checkIn, 'checkIn');
  const checkOut = assertDate(fixture.checkOut, 'checkOut');
  const rooms = assertInt(totalRooms, 'total rooms', { min: 1, max: 1000 });

  const inventoryRows = nights(checkIn, checkOut)
    .map(
      (date) =>
        `  ('${roomId}', '${date}', ${rooms}, 0, 0, 'open', 100.00, 'USD')`
    )
    .join(',\n');

  return template
    .replaceAll('__MARKER__', marker)
    .replaceAll('__HOTEL_ID__', hotelId)
    .replaceAll('__ROOM_ID__', roomId)
    .replaceAll('__RULE_ID__', roomId)
    .replaceAll('__CHECK_IN__', checkIn)
    .replaceAll('__CHECK_OUT__', checkOut)
    .replaceAll('__TOTAL_ROOMS__', String(rooms))
    .replaceAll('__INVENTORY_ROWS__', inventoryRows);
}

/**
 * Delete every row the fixture owns, in foreign-key order. The template uses a
 * temporary table of booking ids scoped to `hotel_id`.
 */
export function renderCleanupFixtureSql(fixture, template) {
  const hotelId = assertUuid(fixture.hotelId, 'hotelId');
  const roomId = assertUuid(fixture.roomId, 'roomId');
  const marker = assertMarker(fixture.marker);

  return template
    .replaceAll('__MARKER__', marker)
    .replaceAll('__HOTEL_ID__', hotelId)
    .replaceAll('__ROOM_ID__', roomId);
}

/** Reset inventory for a new case without deleting the fixture hotel/room. */
export function renderResetFixtureSql(fixture, totalRooms, template) {
  const hotelId = assertUuid(fixture.hotelId, 'hotelId');
  const roomId = assertUuid(fixture.roomId, 'roomId');
  const checkIn = assertDate(fixture.checkIn, 'checkIn');
  const checkOut = assertDate(fixture.checkOut, 'checkOut');
  const rooms = assertInt(totalRooms, 'total rooms', { min: 1, max: 1000 });

  const inventoryRows = nights(checkIn, checkOut)
    .map(
      (date) =>
        `  ('${roomId}', '${date}', ${rooms}, 0, 0, 'open', 100.00, 'USD')`
    )
    .join(',\n');

  return template
    .replaceAll('__HOTEL_ID__', hotelId)
    .replaceAll('__ROOM_ID__', roomId)
    .replaceAll('__CHECK_IN__', checkIn)
    .replaceAll('__CHECK_OUT__', checkOut)
    .replaceAll('__TOTAL_ROOMS__', String(rooms))
    .replaceAll('__INVENTORY_ROWS__', inventoryRows);
}

/** Read-only preview queries for cleanup (`--dry-run`). */
export function renderFixturePreviewSql(fixture, template) {
  const hotelId = assertUuid(fixture.hotelId, 'hotelId');
  return template.replaceAll('__HOTEL_ID__', hotelId);
}
