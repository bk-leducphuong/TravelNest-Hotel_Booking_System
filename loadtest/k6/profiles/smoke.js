/**
 * SMOKE profile: two VUs for 20 seconds. Checks that the script, the dataset,
 * the rate-limiter exemption and the artifact writer work. It proves nothing
 * about capacity and the summary says so (min samples).
 */
export function smokeScenarios() {
  return {
    smoke: {
      executor: 'constant-vus',
      vus: 2,
      duration: '20s',
      gracefulStop: '10s',
    },
  };
}

export const SMOKE_DURATION = '20s';
