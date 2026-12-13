/**
 * CAPACITY profile: constant arrival rate.
 *
 * The executor starts `rate` iterations per `timeUnit` regardless of how long a
 * response takes; when it cannot keep up it drops iterations, which is reported
 * instead of being hidden behind more VUs. One iteration is one request, with no
 * think time (see workloads/browsing.js), so the offered rate is the API's.
 *
 * Warm-up is a separate invocation (see scripts/run/run-matrix.sh) so whole-run
 * percentiles never mix warm-up with measurement.
 */
export function capacityScenarios({ rate, timeUnit, duration, preAllocatedVUs, maxVUs }) {
  return {
    capacity: {
      executor: 'constant-arrival-rate',
      rate,
      timeUnit,
      duration,
      preAllocatedVUs,
      maxVUs,
      gracefulStop: '30s',
    },
  };
}
