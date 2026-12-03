/**
 * The anonymous browsing request mix, extracted from read-path.js so every
 * profile (smoke, baseline, capacity) dispatches exactly the same workload.
 *
 * Pure: no `k6` import. `selectBrowsingRequest` is unit tested to prove the
 * weights and URL shapes stay stable, which is what makes runs comparable.
 */

/**
 * Percent shares. Changing these invalidates every historical comparison, so
 * reports record `BROWSING_MIX_VERSION` alongside the numbers.
 */
export const BROWSING_MIX = Object.freeze({
  'search-hotels': 30,
  'hotel-detail': 25,
  'hotel-rooms': 20,
  'room-availability': 20,
  'trending-destinations': 5,
});

export const BROWSING_MIX_VERSION = 1;

/**
 * One browsing iteration is one request. A 20-step cycle is used instead of
 * `% 100` so even a 20-second smoke run touches every endpoint once.
 */
export const BROWSING_CYCLE = 20;

/** Endpoint names, in the order the cycle dispatches them. */
export const BROWSING_ENDPOINTS = Object.keys(BROWSING_MIX);

/**
 * Which endpoint an iteration hits. Ordered buckets:
 * 0-5 search, 6-10 detail, 11-14 rooms, 15-18 availability, 19 trending.
 */
export function browsingBucketName(iteration) {
  const bucket = Math.abs(Math.trunc(iteration)) % BROWSING_CYCLE;
  if (bucket < 6) return 'search-hotels';
  if (bucket < 11) return 'hotel-detail';
  if (bucket < 15) return 'hotel-rooms';
  if (bucket < 19) return 'room-availability';
  return 'trending-destinations';
}

/**
 * Build the path (relative to `/api/v1`) for one browsing iteration.
 *
 * `targets` are `{ city, hotelId }` pairs discovered at setup; `windows` are
 * `{ checkIn, checkOut }` pairs. Both rotate on the iteration index so a run is
 * deterministic and reproducible, while a `diverse` dataset still spreads load
 * over several cities and stay dates instead of one hot cache entry.
 */
export function selectBrowsingRequest({ iteration, targets, windows }) {
  if (!targets || targets.length === 0) {
    throw new Error('selectBrowsingRequest: at least one target is required');
  }
  if (!windows || windows.length === 0) {
    throw new Error('selectBrowsingRequest: at least one date window is required');
  }

  const name = browsingBucketName(iteration);
  const target = targets[iteration % targets.length];
  const window = windows[iteration % windows.length];
  const { checkIn, checkOut } = window;

  if (name === 'trending-destinations') {
    return { name, path: '/search/destinations/trending?limit=8' };
  }

  if (!target.hotelId) {
    throw new Error(`selectBrowsingRequest: target for ${name} has no hotelId`);
  }

  if (name === 'search-hotels') {
    const city = target.city || '';
    return {
      name,
      path:
        `/search/hotels?city=${encodeURIComponent(city)}` +
        `&checkIn=${checkIn}&checkOut=${checkOut}&adults=2&rooms=1`,
    };
  }

  if (name === 'hotel-detail') {
    return { name, path: `/hotels/${target.hotelId}` };
  }

  if (name === 'hotel-rooms') {
    return {
      name,
      path:
        `/hotels/${target.hotelId}/rooms` +
        `?checkInDate=${checkIn}&checkOutDate=${checkOut}` +
        '&numberOfRooms=1&numberOfGuests=2',
    };
  }

  return {
    name,
    path:
      `/search/hotels/${target.hotelId}/availability` +
      `?checkIn=${checkIn}&checkOut=${checkOut}&adults=2`,
  };
}

/**
 * Observed distribution over `iterations` iterations. Used by tests and by the
 * report to prove the workload that ran matched the declared mix.
 */
export function browsingDistribution(iterations) {
  const counts = Object.fromEntries(BROWSING_ENDPOINTS.map((name) => [name, 0]));
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    counts[browsingBucketName(iteration)] += 1;
  }
  return counts;
}
