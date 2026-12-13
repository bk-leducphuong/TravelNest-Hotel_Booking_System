/**
 * Contention fixtures: the contract for the JSON file that ties a run to one
 * controlled hotel/room/stay window and a set of verified guest identities.
 *
 * Pure: validation and date math only. Creating fixtures is `scripts/
 * prepare-fixtures.mjs`; this module is what the k6 suite, the verifier and the
 * tests all agree on.
 */

import { isIsoDate, isAfter, isoDate } from '../dates.mjs';

export const FIXTURE_SCHEMA_VERSION = 1;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value) {
  return typeof value === 'string' && UUID_RE.test(value);
}

/** Marker that identifies every row this fixture owns. */
export function fixtureMarker(runId) {
  return `loadtest-fixture:${runId}`;
}

/**
 * @returns {{ ok: boolean, errors: Array<{code:string,message:string}>, fixture: object|null }}
 */
export function validateFixture(value) {
  const errors = [];
  const bad = (message) => errors.push({ code: 'invalid-fixture', message });

  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {
      ok: false,
      errors: [{ code: 'invalid-fixture', message: 'fixture must be a JSON object' }],
      fixture: null,
    };
  }

  if (value.schemaVersion !== FIXTURE_SCHEMA_VERSION) {
    bad(`schemaVersion must be ${FIXTURE_SCHEMA_VERSION}`);
  }
  if (typeof value.runId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(value.runId)) {
    bad('runId must be 1-100 characters of letters, digits, dot, dash or underscore');
  }
  if (value.target !== 'local') {
    bad('fixture target must be "local" (fixture SQL is only implemented for the local stack)');
  }
  if (!isUuid(value.hotelId)) bad('hotelId must be a UUID');
  if (!isUuid(value.roomId)) bad('roomId must be a UUID');
  if (!isIsoDate(value.checkIn)) bad('checkIn must be YYYY-MM-DD');
  if (!isIsoDate(value.checkOut)) bad('checkOut must be YYYY-MM-DD');
  if (isIsoDate(value.checkIn) && isIsoDate(value.checkOut) && !isAfter(value.checkOut, value.checkIn)) {
    bad('checkOut must be after checkIn');
  }
  if (!Number.isInteger(value.defaultRooms) || value.defaultRooms < 1 || value.defaultRooms > 1000) {
    bad('defaultRooms must be an integer between 1 and 1000');
  }
  if (!Array.isArray(value.identities) || value.identities.length < 2) {
    bad('identities must contain at least two verified guest identities');
  } else {
    const usernames = new Set();
    for (const identity of value.identities) {
      if (!Number.isInteger(identity?.index) || identity.index < 1) {
        bad('each identity needs an integer index >= 1');
        continue;
      }
      if (typeof identity.username !== 'string' || !identity.username.includes('@')) {
        bad(`identity ${identity.index} needs a username`);
      }
      if (typeof identity.password !== 'string' || identity.password.length < 8) {
        bad(`identity ${identity.index} needs a password of at least 8 characters`);
      }
      if (usernames.has(identity.username)) {
        bad(`duplicate identity username: ${identity.username}`);
      }
      usernames.add(identity.username);
    }
  }

  if (errors.length > 0) return { ok: false, errors, fixture: null };

  return {
    ok: true,
    errors: [],
    fixture: {
      schemaVersion: FIXTURE_SCHEMA_VERSION,
      runId: value.runId,
      target: value.target,
      apiBaseUrl: typeof value.apiBaseUrl === 'string' ? value.apiBaseUrl : null,
      keycloak: value.keycloak ?? null,
      hotelId: value.hotelId,
      roomId: value.roomId,
      marker: value.marker ?? fixtureMarker(value.runId),
      checkIn: value.checkIn,
      checkOut: value.checkOut,
      defaultRooms: value.defaultRooms,
      identities: value.identities
        .map((identity) => ({
          index: identity.index,
          username: identity.username,
          password: identity.password,
          subject: identity.subject ?? null,
        }))
        .sort((a, b) => a.index - b.index),
      createdAt: value.createdAt ?? null,
    },
  };
}

/** Every night in the fixture stay, `checkIn` inclusive and `checkOut` exclusive. */
export function fixtureNights(fixture) {
  const nights = [];
  if (!isIsoDate(fixture.checkIn) || !isIsoDate(fixture.checkOut)) return nights;

  const cursor = new Date(`${fixture.checkIn}T00:00:00.000Z`);
  const end = new Date(`${fixture.checkOut}T00:00:00.000Z`);
  while (cursor < end) {
    nights.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return nights;
}

/** Default check-in/check-out for a new fixture: today+2 → today+4. */
export function defaultStay(now = new Date()) {
  return { checkIn: isoDate(2, now), checkOut: isoDate(4, now) };
}
