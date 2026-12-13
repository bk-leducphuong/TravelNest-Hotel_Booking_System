/**
 * Soak / spike / recovery phase markers.
 *
 * k6 cannot hook executor stages, so each phase gets its own one-iteration
 * scenario that starts at the phase boundary and logs a marker:
 *
 *   LOADTEST_PHASE <name> <epoch-ms> <iso>
 *
 * `scripts/analysis/extract-phases.mjs` turns those lines into `phases.json`, which gives
 * a report real wall-clock phase boundaries instead of planned offsets.
 */

import { Trend } from 'k6/metrics';

export const phaseMarker = new Trend('phase_marker_ms');

/** Exec function for marker scenarios; the phase name comes from scenario env. */
export function markPhase() {
  const name = __ENV.PHASE_NAME || 'unknown';
  const at = Date.now();
  phaseMarker.add(at, { phase: name });
  console.log(`LOADTEST_PHASE ${name} ${at} ${new Date(at).toISOString()}`);
}

/** Build one marker scenario per phase. */
export function markerScenarios(phases) {
  const scenarios = {};
  for (const phase of phases) {
    const key = `phase_${phase.name.replace(/[^A-Za-z0-9]+/g, '_')}`;
    scenarios[key] = {
      executor: 'per-vu-iterations',
      vus: 1,
      iterations: 1,
      startTime: `${phase.startSeconds}s`,
      exec: 'markPhase',
      env: { PHASE_NAME: phase.name },
      tags: { phase: phase.name },
    };
  }
  return scenarios;
}
