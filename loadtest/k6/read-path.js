/**
 * TravelNest — read-path load test (anonymous browsing).
 *
 * Drives the traffic that dominates the API histogram and the
 * `travelnest-api-slo` alert group:
 *
 *   search → hotel detail → room list → room availability → trending
 *
 * Every request is anonymous on purpose: those routes use `optionalAuthenticate`,
 * so no Keycloak token is needed and the test does not depend on a load-test user
 * existing.
 *
 * Run it through the harness, which resolves and validates everything:
 *
 *   make loadtest                    baseline against prod
 *   make loadtest-local              baseline against localhost:3000
 *   make loadtest-smoke              20 s plumbing check
 *   ./scripts/run.sh --target local --profile capacity --rate 20 --duration 10m
 *
 * The profile is selected by `PROFILE` (smoke | baseline | capacity). The
 * workload mix and endpoint dispatch live in `../lib/mix.mjs` and
 * `workloads/browsing.js`, shared with every profile.
 *
 * Two things the script refuses to hide:
 *
 *   1. HTTP 429. The API throttles ~300 requests / 15 min per IP, which a real
 *      load test exceeds in seconds. Two consecutive 429s abort the run instead
 *      of reporting the throttle as latency. The target must run with
 *      `RATE_LIMIT_ENABLED=false` or exempt the generator.
 *   2. A broken data set. `setup()` resolves real hotel ids from the search
 *      endpoint and aborts if it cannot, rather than measuring 404s.
 */

import { cfg, guard } from './lib/config.js';
import { createClient } from './lib/http.js';
import { discoverBrowsingTargets } from './lib/discovery.js';
import { makeHandleSummary } from './lib/summary.js';
import { runBrowsingIteration } from './workloads/browsing.js';
import { BROWSING_ENDPOINTS } from '../lib/mix.mjs';
import { browsingThresholds } from '../lib/thresholds.mjs';
import { baselineScenarios } from './profiles/baseline.js';
import { capacityScenarios } from './profiles/capacity.js';
import { smokeScenarios } from './profiles/smoke.js';
import { soakPhases, soakScenarios } from './profiles/soak.js';
import { spikePhases, spikeScenarios } from './profiles/spike.js';
import { recoveryPhases, recoveryScenarios } from './profiles/recovery.js';
import { markPhase, markerScenarios } from './lib/phases.js';

guard();

function scenariosForProfile() {
  if (cfg.profile === 'smoke') return smokeScenarios();
  if (cfg.profile === 'capacity') return capacityScenarios(cfg);
  if (cfg.profile === 'soak') {
    return { ...soakScenarios(cfg), ...markerScenarios(soakPhases()) };
  }
  if (cfg.profile === 'spike') {
    return { ...spikeScenarios(cfg), ...markerScenarios(spikePhases(cfg)) };
  }
  if (cfg.profile === 'recovery') {
    return { ...recoveryScenarios(cfg), ...markerScenarios(recoveryPhases()) };
  }
  return baselineScenarios(cfg);
}

export const options = {
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  scenarios: scenariosForProfile(),
  hosts: cfg.hosts,
  thresholds: browsingThresholds(cfg.profile),
};

const client = createClient(cfg);

/**
 * Resolve real hotel ids and pinned dates once, before any VU starts, so every
 * VU queries the same inventory window (otherwise the per-request cache hit rate
 * would look better than it really is).
 */
export function setup() {
  const { targets, missingCities } = discoverBrowsingTargets(client, cfg);

  if (missingCities.length > 0) {
    console.warn(`read-path: skipped ${missingCities.join(', ')}`);
  }

  console.log(
    `read-path: ${cfg.profile} → ${cfg.baseUrl} — ${targets.length} targets across ` +
      `${cfg.cities.length} city/cities, ${cfg.windows.length} stay window(s), ` +
      `${cfg.dataset} dataset`
  );

  return { targets };
}

export default function (data) {
  runBrowsingIteration({
    client,
    targets: data.targets,
    windows: cfg.windows,
    // The capacity profile owns its pacing; the baseline keeps human think time.
    thinkTime: cfg.profile !== 'capacity',
  });
}

export const handleSummary = makeHandleSummary({
  endpoints: BROWSING_ENDPOINTS,
});

// Exec target for the phase-marker scenarios (soak/spike/recovery).
export { markPhase };
