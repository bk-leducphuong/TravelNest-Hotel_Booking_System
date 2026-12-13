import assert from 'node:assert/strict';
import test from 'node:test';
import { formatSummaryConsole, normalizeSummary } from '../lib/analysis/summary.mjs';
import { BROWSING_ENDPOINTS } from '../lib/mix.mjs';

/**
 * A pass-shaped k6 summary: every endpoint has samples, nothing failed, no
 * throttling, no dropped iterations. Tests mutate one thing at a time.
 */
function k6Summary({
  requests = 1000,
  durationMs = 600_000,
  failedRate = 0,
  checkRate = 1,
  throttled = 0,
  dropped = 0,
  overrides = {},
} = {}) {
  const perEndpoint = Math.floor(requests / BROWSING_ENDPOINTS.length);
  const metrics = {
    http_reqs: { values: { count: requests, rate: requests / (durationMs / 1000) } },
    http_req_failed: { values: { rate: failedRate } },
    checks: { values: { rate: checkRate, passes: requests * 2, fails: 0 } },
    rate_limited: { values: { count: throttled } },
    iterations: { values: { count: requests } },
    dropped_iterations: {
      values: { count: dropped },
      thresholds: { 'count<1': { ok: dropped === 0 } },
    },
  };

  for (const name of BROWSING_ENDPOINTS) {
    metrics[`http_reqs{name:${name}}`] = {
      values: { count: perEndpoint },
      thresholds: { 'count>0': { ok: true } },
    };
    metrics[`http_req_duration{name:${name}}`] = {
      values: {
        avg: 100,
        min: 40,
        med: 90,
        'p(90)': 150,
        'p(95)': 180,
        'p(99)': 250,
        max: 500,
      },
      thresholds: { 'p(95)<2000': { ok: true } },
    };
  }

  return {
    state: { testRunDurationMs: durationMs },
    root_group: {
      checks: BROWSING_ENDPOINTS.flatMap((name) => [
        { name: `${name}: 200`, passes: perEndpoint, fails: 0 },
        { name: `${name}: success envelope`, passes: perEndpoint, fails: 0 },
      ]),
      groups: [],
    },
    metrics: { ...metrics, ...overrides },
  };
}

const META = {
  runId: 'read-baseline-test',
  suite: 'read',
  profile: 'baseline',
  target: 'local',
  dataset: 'fixed',
  minSamples: 500,
  endpoints: BROWSING_ENDPOINTS,
  load: { vus: 12, duration: '630s' },
};

test('a clean summary passes and carries per-endpoint sample counts', () => {
  const artifact = normalizeSummary(k6Summary(), META);

  assert.equal(artifact.verdict.status, 'pass');
  assert.deepEqual(artifact.verdict.reasons, []);
  assert.equal(artifact.schemaVersion, 1);
  assert.equal(artifact.endpoints.length, 5);
  assert.equal(artifact.endpoints[0].name, 'search-hotels');
  assert.equal(artifact.endpoints[0].samples, 200);
  assert.equal(artifact.endpoints[0].latencyMs.p95, 180);
  assert.equal(artifact.endpoints[0].checks.status.passes, 200);
  assert.equal(artifact.achieved.requests, 1000);
  assert.equal(artifact.achieved.droppedIterations, 0);
  assert.equal(artifact.raw.state.testRunDurationMs, 600_000);
});

test('a failed threshold makes the verdict fail and names the threshold', () => {
  const data = k6Summary();
  data.metrics['http_req_duration{name:search-hotels}'].thresholds['p(95)<2000'].ok = false;

  const artifact = normalizeSummary(data, META);

  assert.equal(artifact.verdict.status, 'fail');
  assert.equal(artifact.verdict.reasons[0].code, 'threshold-failed');
  assert.match(artifact.verdict.reasons[0].message, /search-hotels/);
});

test('a throttled run fails even when every latency threshold passed', () => {
  const artifact = normalizeSummary(k6Summary({ throttled: 3 }), META);
  assert.equal(artifact.verdict.status, 'fail');
  assert.ok(artifact.verdict.reasons.some((reason) => reason.code === 'throttled'));
});

test('dropped iterations are inconclusive, not a pass and not a hard failure', () => {
  const artifact = normalizeSummary(k6Summary({ dropped: 12 }), META);
  assert.equal(artifact.verdict.status, 'inconclusive');
  assert.equal(artifact.verdict.reasons[0].code, 'dropped-iterations');
  assert.equal(artifact.achieved.droppedIterations, 12);
});

test('a sample too small to support percentiles is inconclusive', () => {
  const artifact = normalizeSummary(k6Summary({ requests: 40 }), { ...META, minSamples: 500 });
  assert.equal(artifact.verdict.status, 'inconclusive');
  assert.ok(artifact.verdict.reasons.some((reason) => reason.code === 'low-sample'));
});

test('offered and achieved load are reported separately', () => {
  const artifact = normalizeSummary(k6Summary({ requests: 3000, durationMs: 600_000 }), {
    ...META,
    profile: 'capacity',
    load: { rate: 5, timeUnit: '1s', duration: '10m' },
  });

  assert.equal(artifact.offered.ratePerSecond, 5);
  assert.equal(artifact.achieved.requestsPerSecond, 5);
  assert.equal(artifact.achieved.expectedIterations, 3000);
  assert.equal(artifact.verdict.status, 'pass');
});

test('the console table is readable and states the verdict', () => {
  const text = formatSummaryConsole(normalizeSummary(k6Summary(), META));
  assert.match(text, /TravelNest read test/);
  assert.match(text, /search-hotels/);
  assert.match(text, /verdict\s+PASS/);
  assert.match(text, /thresholds/);
});

test('the console table shows an inconclusive run as such', () => {
  const text = formatSummaryConsole(
    normalizeSummary(k6Summary({ dropped: 1 }), META)
  );
  assert.match(text, /verdict\s+INCONCLUSIVE/);
  assert.match(text, /dropped\s+1 iteration/);
});
