/**
 * Dataset discovery, run once in `setup()` before any VU starts.
 *
 * Both suites need real ids: measuring 404s is not a load test. Discovery is
 * deterministic (a fixed city/window set), so two runs against the same dataset
 * ask for the same hotels and stay dates.
 */

import exec from 'k6/execution';
import { isoDate } from '../../lib/dates.mjs';
import { json } from './http.js';

function searchPath(city, window) {
  return (
    `/search/hotels?city=${encodeURIComponent(city)}` +
    `&checkIn=${window.checkIn}&checkOut=${window.checkOut}&adults=2&rooms=1`
  );
}

/**
 * Resolve `{ city, hotelId }` targets for the browsing mix.
 *
 * A `diverse` dataset spreads the same number of hotels over several cities;
 * `fixed` keeps everything in one city. Missing cities are reported rather than
 * silently dropped, because the report has to say what actually ran.
 */
export function discoverBrowsingTargets(client, { cities, windows, hotelLimit }) {
  if (!windows || windows.length === 0) exec.test.abort('discovery: no stay windows resolved');

  const window = windows[0];
  const perCity = Math.max(1, Math.ceil(hotelLimit / Math.max(1, cities.length)));
  const targets = [];
  const missingCities = [];

  for (const city of cities) {
    const response = client.get(searchPath(city, window), 'setup-search');

    if (response.status !== 200) {
      missingCities.push(`${city} (HTTP ${response.status})`);
      continue;
    }

    const hotels = json(response)?.data?.hotels ?? [];
    if (hotels.length === 0) {
      missingCities.push(`${city} (no hotels)`);
      continue;
    }

    for (const hotel of hotels.slice(0, perCity)) {
      if (hotel.hotel_id) targets.push({ city, hotelId: hotel.hotel_id });
    }
  }

  if (targets.length === 0) {
    exec.test.abort(
      `setup: no hotels found for ${cities.join(', ')}. ` +
        `Check BASE_URL (${client.baseUrl}) and that the environment is seeded.`
    );
  }

  return { targets, missingCities };
}

/**
 * Probe a bounded window for dates that actually have inventory.
 *
 * Inventory extends only a few weeks out (local: ~30 days, prod: nothing at 60),
 * so a fixed "30-119 days ahead" spread produced zero bookable dates and an
 * empty run. Probing is what makes the funnel measure checkout instead of
 * "sold out".
 */
export function discoverBookableOffsets(client, { city, startDays, days }) {
  const offsets = [];

  for (let offset = startDays; offset < startDays + days; offset += 1) {
    const checkIn = isoDate(offset);
    const checkOut = isoDate(offset + 2);
    const response = client.get(searchPath(city, { checkIn, checkOut }), 'setup-search');
    if (response.status !== 200) continue;
    if ((json(response)?.data?.hotels ?? []).length > 0) offsets.push(offset);
  }

  if (offsets.length === 0) {
    exec.test.abort(
      `setup: no bookable inventory for "${city}" in the next ${days} days. ` +
        'Seed inventory, pick another city, or widen WINDOW_START_DAYS/WINDOW_DAYS.'
    );
  }

  return offsets;
}
