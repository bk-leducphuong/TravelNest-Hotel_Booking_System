/**
 * SOAK profile: constant arrival rate for a long interval (default 2 hours).
 *
 * Used at 60–70% of a measured sustainable rate. Browsing only; booking writes
 * need fixture lifecycle and token refresh (see the plan's M5 notes).
 */
export function soakScenarios({ rate, timeUnit, duration, preAllocatedVUs, maxVUs }) {
  return {
    soak: {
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

export function soakPhases() {
  return [{ name: 'soak-start', startSeconds: 0 }];
}
