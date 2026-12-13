import assert from 'node:assert/strict';
import test from 'node:test';
import { capacityBoundary, compareRuns, describeRun, toMarkdown } from '../lib/analysis/compare.mjs';

function manifest(overrides = {}) {
  return {
    schemaVersion: 1,
    runId: 'run-a',
    status: 'completed',
    startedAt: '2026-12-01T10:00:00.000Z',
    commit: { sha: 'abc123', branch: 'main', dirty: false },
    suite: 'read',
    profile: 'capacity',
    target: { name: 'local', baseUrl: 'http://localhost:3000' },
    workload: {
      dataset: 'fixed',
      datasetId: 'deadbeefcafe',
      mixVersion: 1,
      cities: ['Hanoi'],
      windows: [{ checkIn: '2026-12-08', checkOut: '2026-12-10' }],
      cachePolicy: 'unknown',
    },
    load: { vus: 12, rate: 10, timeUnit: '1s', duration: '10m' },
    k6: { image: 'grafana/k6:2.4.0' },
    generator: { name: 'local' },
    deployment: { verified: false, replicas: null, resources: null, revision: null },
    ...overrides,
  };
}

function summary({ runId = 'run-a', rate = 10, requestsPerSecond = 10, verdict = 'pass', p95 = 200 } = {}) {
  return {
    schemaVersion: 1,
    run: { runId, suite: 'read', profile: 'capacity', target: 'local', dataset: 'fixed', workloadMixVersion: 1 },
    offered: { ratePerSecond: rate, timeUnit: '1s', duration: '10m' },
    achieved: {
      requests: Math.round(requestsPerSecond * 600),
      requestsPerSecond,
      droppedIterations: 0,
      failureRate: 0,
      checkRate: 1,
    },
    endpoints: [{ name: 'search-hotels', samples: 1000, latencyMs: { p95 } }],
    verdict: { status: verdict, reasons: [] },
  };
}

test('comparable runs report the throughput delta', () => {
  const report = compareRuns([
    { manifest: manifest({ runId: 'run-a' }), summary: summary({ runId: 'run-a', rate: 10, requestsPerSecond: 10 }) },
    { manifest: manifest({ runId: 'run-b' }), summary: summary({ runId: 'run-b', rate: 20, requestsPerSecond: 15 }) },
  ]);

  assert.equal(report.ok, true);
  assert.equal(report.blockers.length, 0);
  assert.equal(report.deltas.length, 1);
  assert.equal(report.deltas[0].throughputDeltaPct, 50);
  assert.equal(report.deltas[0].offeredRateDeltaPct, 100);
});

test('different targets are refused as a comparison', () => {
  const report = compareRuns([
    { manifest: manifest({ runId: 'local' }), summary: summary({ runId: 'local' }) },
    {
      manifest: manifest({ runId: 'staging', target: { name: 'staging', baseUrl: 'https://staging.example' } }),
      summary: summary({ runId: 'staging' }),
    },
  ]);

  assert.equal(report.ok, false);
  assert.ok(report.blockers.some((blocker) => blocker.field === 'target'));
  assert.equal(report.deltas.length, 0);
});

test('an override is explicit and recorded as a caveat', () => {
  const entries = [
    { manifest: manifest({ runId: 'local' }), summary: summary({ runId: 'local' }) },
    {
      manifest: manifest({ runId: 'staging', target: { name: 'staging', baseUrl: 'https://staging.example' } }),
      summary: summary({ runId: 'staging' }),
    },
  ];

  const report = compareRuns(entries, { override: true });
  assert.equal(report.ok, true);
  assert.equal(report.overridden, true);
  assert.ok(report.warnings.some((warning) => /OVERRIDE/.test(warning.message)));
});

test('a changed commit warns without blocking the comparison', () => {
  const report = compareRuns([
    { manifest: manifest({ runId: 'run-a' }), summary: summary({ runId: 'run-a' }) },
    {
      manifest: manifest({ runId: 'run-b', commit: { sha: 'def456', branch: 'main', dirty: false } }),
      summary: summary({ runId: 'run-b' }),
    },
  ]);

  assert.equal(report.ok, true);
  assert.ok(report.warnings.some((warning) => warning.field === 'commit'));
});

test('capacity gain compares only rates that passed', () => {
  const gain = compareRuns([
    { manifest: manifest({ runId: 'a' }), summary: summary({ runId: 'a', rate: 10 }) },
    { manifest: manifest({ runId: 'b' }), summary: summary({ runId: 'b', rate: 20 }) },
  ]);
  assert.deepEqual(gain.capacity, {
    baselineRate: 10,
    candidateRate: 20,
    gain: 2,
    note: 'gain = candidate sustainable rate / baseline sustainable rate; both must have passed their whole interval',
  });

  const failed = compareRuns([
    { manifest: manifest({ runId: 'a' }), summary: summary({ runId: 'a', rate: 10 }) },
    { manifest: manifest({ runId: 'b' }), summary: summary({ runId: 'b', rate: 20, verdict: 'fail' }) },
  ]);
  assert.equal(failed.capacity, null);
  assert.ok(failed.notes.some((note) => /did not pass/.test(note)));
});

test('capacityBoundary brackets the last pass and the first failure', () => {
  const boundary = capacityBoundary([
    { manifest: manifest({ runId: 'r20' }), summary: summary({ runId: 'r20', rate: 20, verdict: 'fail' }) },
    { manifest: manifest({ runId: 'r5' }), summary: summary({ runId: 'r5', rate: 5 }) },
    { manifest: manifest({ runId: 'r10' }), summary: summary({ runId: 'r10', rate: 10 }) },
  ]);

  assert.deepEqual(
    boundary.runs.map((run) => run.offeredRate),
    [5, 10, 20]
  );
  assert.equal(boundary.lastPassing.offeredRate, 10);
  assert.equal(boundary.firstFailing.offeredRate, 20);
  assert.equal(boundary.lowerBoundOnly, false);
});

test('no failing rate means a lower bound, not maximum capacity', () => {
  const boundary = capacityBoundary([
    { manifest: manifest({ runId: 'r5' }), summary: summary({ runId: 'r5', rate: 5 }) },
    { manifest: manifest({ runId: 'r10' }), summary: summary({ runId: 'r10', rate: 10 }) },
  ]);

  assert.equal(boundary.firstFailing, null);
  assert.equal(boundary.lowerBoundOnly, true);
  assert.equal(boundary.lastPassing.offeredRate, 10);
});

test('the markdown report refuses to present incomparable runs as one', () => {
  const report = compareRuns([
    { manifest: manifest({ runId: 'local' }), summary: summary({ runId: 'local' }) },
    {
      manifest: manifest({ runId: 'staging', suite: 'funnel', profile: 'baseline' }),
      summary: summary({ runId: 'staging' }),
    },
  ]);

  const markdown = toMarkdown(report);
  assert.match(markdown, /NOT COMPARABLE/);
  assert.match(markdown, /suite differs/);
});

test('describeRun separates a passing rate from a failed one', () => {
  const passing = describeRun({ manifest: manifest(), summary: summary({ verdict: 'pass' }) });
  const inconclusive = describeRun({ manifest: manifest(), summary: summary({ verdict: 'inconclusive' }) });

  assert.equal(passing.sustainableRate, 10);
  assert.equal(inconclusive.sustainableRate, null);
});

test('different application images block a scaling comparison even with the same harness commit', () => {
  const entries = ['digest-a', 'digest-b'].map((image, index) => ({
    manifest: manifest({ runId: `image-${index}`, deployment: { verified: true, image } }),
    summary: summary({ runId: `image-${index}` }),
  }));
  const result = compareRuns(entries);
  assert.equal(result.ok, false);
  assert.ok(result.blockers.some((entry) => entry.field === 'API image'));
  assert.equal(compareRuns(entries, { override: true }).overridden, true);
});

test('a mutable tag resolving to different worker images cannot hide a deployment change', () => {
  const entries = ['digest-a', 'digest-b'].map((imageID, index) => ({
    manifest: manifest({ runId: `worker-${index}`, deployment: { worker: { image: 'worker:latest', podImages: [{ imageID }] } } }),
    summary: summary({ runId: `worker-${index}` }),
  }));
  assert.ok(compareRuns(entries).blockers.some((entry) => entry.field === 'worker runtime images'));
});

test('diagnostic analytics settings cannot be mixed into normal-operation capacity evidence', () => {
  const entries = [true, false].map((enabled, index) => ({
    manifest: manifest({ runId: `diagnostic-${index}` }),
    summary: summary({ runId: `diagnostic-${index}` }),
    environment: { observed: { api: { env: { ANALYTICS_INGESTION_ENABLED: enabled } } } },
  }));
  assert.ok(compareRuns(entries).blockers.some((entry) => entry.field === 'analytics configuration'));
});
