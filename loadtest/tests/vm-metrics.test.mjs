import assert from "node:assert/strict";
import test from "node:test";
import {
  parsePromText,
  quantileFromBuckets,
  selectWindow,
  summarizeMetrics,
} from "../lib/vm-metrics.mjs";

const MB = 1024 * 1024;

const sample = ({
  ts,
  pod = "api-1",
  requests = 0,
  errors = 0,
  cpu = 0,
  lag = 0,
  rss = 0,
}) => ({
  ts,
  pod,
  ip: "10.42.0.1",
  metrics: [
    `# TYPE http_requests_total counter`,
    `http_requests_total{method="GET",route="/a",status_code="200"} ${requests - errors}`,
    `http_requests_total{method="GET",route="/a",status_code="500"} ${errors}`,
    `# TYPE process_cpu_seconds_total counter`,
    `process_cpu_seconds_total ${cpu}`,
    `# TYPE nodejs_eventloop_lag_p99_seconds gauge`,
    `nodejs_eventloop_lag_p99_seconds ${lag}`,
    `# TYPE process_resident_memory_bytes gauge`,
    `process_resident_memory_bytes ${rss}`,
    `# TYPE db_pool_connections gauge`,
    `db_pool_connections{state="used"} 2`,
    `db_pool_connections{state="idle"} 8`,
    `db_pool_connections{state="waiting"} 0`,
    `# TYPE db_pool_connections_max gauge`,
    `db_pool_connections_max 10`,
    `# TYPE http_request_duration_seconds histogram`,
    `http_request_duration_seconds_bucket{le="0.01"} 0`,
    `http_request_duration_seconds_bucket{le="0.1"} ${requests}`,
    `http_request_duration_seconds_bucket{le="+Inf"} ${requests}`,
  ].join("\n"),
});

test("parsePromText reads labels and values, ignoring comments", () => {
  const metrics = parsePromText(
    ["# TYPE x counter", 'x{a="1",b="two"} 3', "y 4.5", "bad line"].join("\n"),
  );
  assert.deepEqual(metrics.get("x"), [
    { labels: { a: "1", b: "two" }, value: 3 },
  ]);
  assert.deepEqual(metrics.get("y"), [{ labels: {}, value: 4.5 }]);
  assert.equal(metrics.has("bad"), false);
});

test("quantileFromBuckets interpolates inside the landing bucket", () => {
  const buckets = [
    { le: 0.1, count: 50 },
    { le: 0.2, count: 95 },
    { le: 0.3, count: 100 },
    { le: Infinity, count: 100 },
  ];
  // p95 lands exactly on the 0.2 bucket edge.
  assert.equal(quantileFromBuckets(buckets, 0.95), 0.2);
  // p90 is inside 0.1..0.2: 0.1 + (90-50)/(95-50) * 0.1
  assert.ok(
    Math.abs(quantileFromBuckets(buckets, 0.9) - (0.1 + (40 / 45) * 0.1)) <
      1e-9,
  );
  assert.equal(quantileFromBuckets([], 0.95), null);
});

test("selectWindow keeps only samples inside the manifest window", () => {
  const rows = [
    sample({ ts: "2026-12-04T10:00:00.000Z" }),
    sample({ ts: "2026-12-04T10:05:00.000Z" }),
    sample({ ts: "2026-12-04T10:10:00.000Z" }),
  ];
  const kept = selectWindow(rows, {
    from: "2026-12-04T10:01:00Z",
    to: "2026-12-04T10:09:00Z",
  });
  assert.equal(kept.length, 1);
  assert.equal(kept[0].ts, "2026-12-04T10:05:00.000Z");
});

test("summarizeMetrics turns counter deltas into rps and cores per pod", () => {
  const rows = [
    sample({
      ts: "2026-12-04T10:00:00.000Z",
      requests: 100,
      cpu: 10,
      lag: 0.01,
      rss: 50 * MB,
    }),
    sample({
      ts: "2026-12-04T10:01:00.000Z",
      requests: 700,
      errors: 5,
      cpu: 40,
      lag: 0.05,
      rss: 80 * MB,
    }),
  ];
  const summary = summarizeMetrics(rows);

  assert.equal(summary.pods.length, 1);
  const [pod] = summary.pods;
  assert.equal(pod.requests, 600);
  assert.equal(pod.errors, 5);
  assert.equal(pod.elapsedSeconds, 60);
  assert.equal(pod.rps, 10);
  assert.equal(pod.cpuCores, 0.5);
  assert.equal(pod.eventloopP99MaxMs, 50);
  assert.equal(pod.rssMaxMb, 80);
  assert.deepEqual(pod.poolMax, { used: 2, idle: 8, waiting: 0 });
  assert.equal(pod.poolMaxLimit, 10);
  assert.equal(summary.totals.errorRate, 5 / 600);
});

test("summarizeMetrics reports pool acquisition latency and time spent waiting", () => {
  const body = ({ waiting, count, under10ms, under100ms }) =>
    [
      `# TYPE db_pool_connections gauge`,
      `db_pool_connections{state="used"} 10`,
      `db_pool_connections{state="idle"} 0`,
      `db_pool_connections{state="waiting"} ${waiting}`,
      `# TYPE db_pool_connections_max gauge`,
      `db_pool_connections_max 10`,
      `# TYPE db_pool_acquisition_duration_seconds histogram`,
      `db_pool_acquisition_duration_seconds_bucket{le="0.01"} ${under10ms}`,
      `db_pool_acquisition_duration_seconds_bucket{le="0.1"} ${under100ms}`,
      `db_pool_acquisition_duration_seconds_bucket{le="+Inf"} ${count}`,
      `db_pool_acquisition_duration_seconds_count ${count}`,
      `db_pool_acquisition_errors_total{reason="timeout"} 0`,
      `# TYPE http_requests_total counter`,
      `http_requests_total{method="GET",route="/a",status_code="200"} ${count}`,
    ].join("\n");

  const rows = [
    {
      ts: "2026-12-04T10:00:00.000Z",
      pod: "api-1",
      metrics: body({ waiting: 0, count: 0, under10ms: 0, under100ms: 0 }),
    },
    {
      ts: "2026-12-04T10:00:05.000Z",
      pod: "api-1",
      metrics: body({ waiting: 3, count: 10, under10ms: 5, under100ms: 10 }),
    },
    {
      ts: "2026-12-04T10:00:10.000Z",
      pod: "api-1",
      metrics: body({ waiting: 0, count: 20, under10ms: 10, under100ms: 20 }),
    },
  ];
  const summary = summarizeMetrics(rows);
  const [pod] = summary.pods;

  assert.equal(pod.poolWaitingSamples, 1);
  assert.equal(pod.poolWaitingFraction, 1 / 3);
  assert.equal(pod.poolAcquisition.count, 20);
  assert.equal(pod.poolAcquisition.errors, 0);
  assert.ok(pod.poolAcquisition.p95Ms > 80 && pod.poolAcquisition.p95Ms < 100);
  assert.equal(summary.totals.poolAcquisitionCount, 20);
  assert.equal(summary.totals.poolWaitingFraction, 1 / 3);
});

test("summarizeMetrics sums replicas and takes the worst event-loop lag", () => {
  const rows = [
    sample({
      ts: "2026-12-04T10:00:00.000Z",
      pod: "api-1",
      requests: 0,
      cpu: 0,
      lag: 0.01,
    }),
    sample({
      ts: "2026-12-04T10:01:00.000Z",
      pod: "api-1",
      requests: 600,
      cpu: 30,
      lag: 0.09,
    }),
    sample({
      ts: "2026-12-04T10:00:00.000Z",
      pod: "api-2",
      requests: 0,
      cpu: 0,
      lag: 0.02,
    }),
    sample({
      ts: "2026-12-04T10:01:00.000Z",
      pod: "api-2",
      requests: 600,
      cpu: 30,
      lag: 0.12,
    }),
  ];
  const summary = summarizeMetrics(rows);

  assert.equal(summary.pods.length, 2);
  assert.equal(summary.totals.requests, 1200);
  assert.equal(summary.totals.rps, 20);
  assert.equal(summary.totals.cpuCores, 1);
  assert.equal(summary.totals.eventloopP99MaxMs, 120);
});

test("a pod that restarted mid-window does not produce a negative delta", () => {
  const rows = [
    sample({ ts: "2026-12-04T10:00:00.000Z", requests: 5000, cpu: 100 }),
    sample({ ts: "2026-12-04T10:01:00.000Z", requests: 20, cpu: 1 }),
  ];
  const [pod] = summarizeMetrics(rows).pods;
  assert.equal(pod.requests, 20);
  assert.equal(pod.cpuCores, 1 / 60);
});

test("pool states are reported separately so starvation is visible", () => {
  const rows = [
    sample({ ts: "2026-12-04T10:00:00.000Z" }),
    sample({ ts: "2026-12-04T10:01:00.000Z" }),
  ];
  // The second sample is a saturated pool: every connection used, 787 queued.
  rows[1].metrics = rows[1].metrics
    .replace(
      'db_pool_connections{state="used"} 2',
      'db_pool_connections{state="used"} 10',
    )
    .replace(
      'db_pool_connections{state="waiting"} 0',
      'db_pool_connections{state="waiting"} 787',
    );

  const summary = summarizeMetrics(rows);
  assert.deepEqual(summary.totals.poolMax, { used: 10, idle: 8, waiting: 787 });
});
