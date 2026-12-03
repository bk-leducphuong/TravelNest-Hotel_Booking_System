/**
 * BASELINE profile: the original ramping-VU shape.
 *
 * 1 min to 4 VUs → 1 min to peak → hold → 30 s down. Preserved unchanged so
 * historical read-path numbers stay comparable: same ramp, same think time, same
 * peak.
 */
export function baselineScenarios({ peakVus, holdDuration }) {
  return {
    read_path: {
      executor: 'ramping-vus',
      startVUs: 1,
      stages: [
        { duration: '1m', target: 4 },
        { duration: '1m', target: peakVus },
        { duration: holdDuration, target: peakVus },
        { duration: '30s', target: 0 },
      ],
      gracefulRampDown: '30s',
      gracefulStop: '30s',
    },
  };
}
