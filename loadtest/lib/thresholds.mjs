/**
 * Acceptance criteria for the read path and booking funnel.
 *
 * Lives here (not in k6/) so the thresholds, the normalized summary and the
 * comparison tool all read one definition. Changing a number here changes what
 * "pass" means for every future run; historical summary.json files keep the
 * values that were in force when they were written.
 */

import { BROWSING_ENDPOINTS } from './mix.mjs';

/**
 * Client-side latency ceilings, in milliseconds. These are the criteria the
 * k6 run enforces; they are deliberately looser than the server-side SLOs
 * because client percentiles include DNS, TLS, Cloudflare and the network.
 */
export const BROWSING_LATENCY_P95_MS = Object.freeze({
  'search-hotels': 2000,
  'hotel-detail': 1500,
  'hotel-rooms': 1500,
  'room-availability': 1000,
  'trending-destinations': 1000,
});

export const ACCEPTANCE_POLICY_VERSION = 1;

/** Minimum sample counts below which a run is reported as inconclusive. */
export const MIN_SAMPLES = Object.freeze({
  smoke: 10,
  baseline: 500,
  capacity: 200,
  // The funnel issues ~5 requests per booking at ~1 booking/15 s, so its sample
  // economics are different; 50 still fails a run that barely did anything.
  funnel: 50,
  // Contention has few requests by design; correctness is verified from the
  // database, not from percentile sample size, so there is no minimum count.
  contention: 0,
  // Refund runs are fixture-sized; correctness comes from the financial verifier.
  refund: 0,
  // Endurance profiles need enough samples for a stable percentile over hours.
  soak: 2000,
  spike: 2000,
  recovery: 500,
});

/**
 * k6 thresholds for any browsing profile.
 *
 * `http_reqs{name:<endpoint>} count>0` is not cosmetic: it fails a run that
 * silently stopped exercising part of the mix, and it is what makes k6 emit the
 * per-endpoint sub-metric we read sample counts from in the summary.
 */
export function browsingThresholds(profile) {
  const thresholds = {
    checks: ['rate>0.99'],
    http_req_failed: ['rate<0.01'],
    rate_limited: ['count<1'],
  };

  for (const endpoint of BROWSING_ENDPOINTS) {
    thresholds[`http_req_duration{name:${endpoint}}`] = [`p(95)<${BROWSING_LATENCY_P95_MS[endpoint]}`];
    thresholds[`http_reqs{name:${endpoint}}`] = ['count>0'];
  }

  if (['capacity', 'soak', 'spike', 'recovery'].includes(profile)) {
    // A dropped iteration means the generator could not offer the requested
    // rate, so the run measures the generator, not the API. Not acceptable as a
    // capacity or endurance result (see the plan, "sustained offered-rate
    // shortfall").
    thresholds.dropped_iterations = ['count<1'];
  }

  return thresholds;
}

/** Thresholds for the booking funnel. Preserved from the original suite. */
export function funnelThresholds() {
  return {
    checks: ['rate>0.98'],
    http_req_failed: ['rate<0.02'],
    rate_limited: ['count<1'],
    funnel_broken: ['count<3'],
    'http_req_duration{name:funnel-search}': ['p(95)<2000'],
    'http_req_duration{name:funnel-rooms}': ['p(95)<1500'],
    'http_req_duration{name:create-hold}': ['p(95)<3000'],
    'http_req_duration{name:create-booking}': ['p(95)<5000'],
  };
}
