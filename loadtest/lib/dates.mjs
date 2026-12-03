/**
 * Date helpers shared by the load-test harness.
 *
 * Pure functions only: no `k6` import, so both the k6 modules and Node's test
 * runner can use this file. Everything is UTC because the API's inventory
 * windows are stored and compared as calendar dates.
 */

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** True when `value` is a `YYYY-MM-DD` calendar date that actually exists. */
export function isIsoDate(value) {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return false;
  // Reject 2026-02-30: Date would roll it forward instead of failing.
  return parsed.toISOString().slice(0, 10) === value;
}

/** `YYYY-MM-DD` for `daysFromNow` days after `base` (UTC). */
export function isoDate(daysFromNow, base = new Date()) {
  const date = new Date(base.getTime());
  date.setUTCDate(date.getUTCDate() + daysFromNow);
  return date.toISOString().slice(0, 10);
}

/** True when `checkOut` is strictly after `checkIn`. Both must be ISO dates. */
export function isAfter(checkOut, checkIn) {
  return isIsoDate(checkIn) && isIsoDate(checkOut) && checkOut > checkIn;
}

/** Stable, filesystem-safe UTC timestamp: `20261201T101726Z`. */
export function utcStamp(base = new Date()) {
  return base.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}
