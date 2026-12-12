/**
 * Guest-facing presentation of a hotel's nearby places.
 *
 * The API returns a flat list (up to 20 rows) with category, distance and
 * travel-time metadata. This module turns that list into a deduplicated,
 * distance-sorted set of rows and maps the 24 API categories onto a small set
 * of UI groups used for filtering and icons.
 *
 * Helpers only pick keys/groups; the caller supplies `$t` for labels.
 */

import { getDirectionsUrl } from '@/utils/directions';

// Order in which group chips are rendered. Only groups that actually contain
// places are shown, but the order stays stable across hotels.
export const NEARBY_GROUP_ORDER = [
  'food',
  'shopping',
  'attractions',
  'outdoors',
  'culture',
  'transport',
  'health',
  'money',
  'wellness',
  'other',
];

const GROUP_BY_CATEGORY = {
  restaurant: 'food',
  cafe: 'food',
  bar: 'food',
  entertainment: 'food',
  shopping: 'shopping',
  attraction: 'attractions',
  landmark: 'attractions',
  park: 'outdoors',
  beach: 'outdoors',
  museum: 'culture',
  religious: 'culture',
  airport: 'transport',
  train_station: 'transport',
  bus_station: 'transport',
  parking: 'transport',
  gas_station: 'transport',
  hospital: 'health',
  pharmacy: 'health',
  bank: 'money',
  atm: 'money',
  gym: 'wellness',
  spa: 'wellness',
  school: 'other',
  other: 'other',
};

const DIRECTIONS_MODE_BY_TRAVEL_MODE = {
  walking: 'walking',
  driving: 'driving',
  public_transport: 'transit',
};

// How many rows to show before the "Show all" control appears. 9 fills three
// rows of the desktop grid without turning the section into a long scroll.
export const NEARBY_PREVIEW_COUNT = 9;

function finiteNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function nearbyGroupKey(category) {
  return GROUP_BY_CATEGORY[category] || 'other';
}

function normalizePlace(raw) {
  if (!raw || typeof raw !== 'object') return null;

  const name = String(raw.name ?? '').trim();
  if (!name) return null;

  const latitude = finiteNumber(raw.latitude);
  const longitude = finiteNumber(raw.longitude);

  return {
    id: raw.id ?? `${raw.category || 'other'}:${name}`,
    name,
    category: raw.category || 'other',
    group: nearbyGroupKey(raw.category),
    distanceKm: finiteNumber(raw.distanceKm ?? raw.distance_km),
    travelTimeMinutes: finiteNumber(raw.travelTimeMinutes ?? raw.travel_time_minutes),
    travelMode: raw.travelMode ?? raw.travel_mode ?? 'walking',
    rating: finiteNumber(raw.rating),
    address: raw.address ?? null,
    latitude,
    longitude,
  };
}

/**
 * Deduplicate by category + name (the seed data reuses names within a
 * category), keep the closest occurrence, then sort nearest-first. Places
 * without a usable distance stay at the end but keep their alphabetical order.
 */
export function prepareNearbyPlaces(places = []) {
  const byKey = new Map();

  for (const raw of places || []) {
    const place = normalizePlace(raw);
    if (!place) continue;

    const key = `${place.category}|${place.name.toLowerCase()}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, place);
      continue;
    }

    const existingDistance = existing.distanceKm;
    const placeDistance = place.distanceKm;
    if (existingDistance === null || (placeDistance !== null && placeDistance < existingDistance)) {
      byKey.set(key, place);
    }
  }

  return [...byKey.values()].sort((a, b) => {
    if (a.distanceKm === null && b.distanceKm === null) return a.name.localeCompare(b.name);
    if (a.distanceKm === null) return 1;
    if (b.distanceKm === null) return -1;
    if (a.distanceKm !== b.distanceKm) return a.distanceKm - b.distanceKm;
    return a.name.localeCompare(b.name);
  });
}

/**
 * Google Maps directions from the hotel to a nearby place. Uses the stored
 * travel mode so a "12 min by transit" row opens transit directions.
 */
export function nearbyPlaceDirectionsUrl(place, origin = null) {
  if (!place) return null;
  const latitude = finiteNumber(place.latitude);
  const longitude = finiteNumber(place.longitude);
  if (latitude === null || longitude === null) return null;

  return getDirectionsUrl({
    latitude,
    longitude,
    origin,
    mode: DIRECTIONS_MODE_BY_TRAVEL_MODE[place.travelMode] || 'walking',
  });
}
