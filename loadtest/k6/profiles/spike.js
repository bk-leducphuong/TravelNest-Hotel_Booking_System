/**
 * SPIKE profile: normal load → brief ramp above measured capacity → hold →
 * return to normal → recovery observation.
 *
 * Defaults: ramp 60 s, peak hold 120 s, normal rate = `--rate`, peak =
 * 120% of it. The peak is intentionally bounded; raise it only after observing
 * behaviour at the current one.
 *
 * The stages are real executor stages; `spikePhases` mirrors them for the
 * wall-clock markers the runner extracts.
 */
export function spikeScenarios({ rate, peakRate, timeUnit, preAllocatedVUs, maxVUs, spike }) {
  const { rampSeconds, peakSeconds, recoverySeconds } = spike;

  return {
    spike: {
      executor: 'ramping-arrival-rate',
      startRate: rate,
      timeUnit,
      preAllocatedVUs,
      maxVUs,
      stages: [
        { duration: `${rampSeconds}s`, target: rate },
        { duration: `${rampSeconds}s`, target: peakRate },
        { duration: `${peakSeconds}s`, target: peakRate },
        { duration: `${rampSeconds}s`, target: rate },
        { duration: `${recoverySeconds}s`, target: rate },
      ],
      gracefulStop: '60s',
    },
  };
}

export function spikePhases({ spike }) {
  const { rampSeconds, peakSeconds } = spike;
  return [
    { name: 'baseline', startSeconds: 0 },
    { name: 'ramp-to-peak', startSeconds: rampSeconds },
    { name: 'peak', startSeconds: rampSeconds * 2 },
    { name: 'ramp-down', startSeconds: rampSeconds * 2 + peakSeconds },
    { name: 'recovery-observation', startSeconds: rampSeconds * 3 + peakSeconds },
  ];
}
