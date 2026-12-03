/**
 * RECOVERY profile: moderate load held while an operator performs one documented
 * fault action (for example a normal rolling restart of a single API replica).
 *
 * The fault is deliberately NOT part of this profile: fault injection stays an
 * explicit, timestamped operator action, never an implicit side effect of a load
 * test. The profile records a phase marker so the run window can be aligned with
 * the server telemetry afterwards.
 */
export function recoveryScenarios({ rate, timeUnit, duration, preAllocatedVUs, maxVUs }) {
  return {
    recovery: {
      executor: 'constant-arrival-rate',
      rate,
      timeUnit,
      duration,
      preAllocatedVUs,
      maxVUs,
      gracefulStop: '60s',
    },
  };
}

export function recoveryPhases() {
  return [{ name: 'recovery-start', startSeconds: 0 }];
}
