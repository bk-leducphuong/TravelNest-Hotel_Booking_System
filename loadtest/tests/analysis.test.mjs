import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  analyzeRecovery,
  apiIntervals,
  buildAnalysis,
  buildPhaseWindows,
  repeatStats,
  steadyStateWindow,
} from "../lib/analysis/analysis.mjs";

const SCRIPT = path.resolve(
  import.meta.dirname,
  "..",
  "scripts",
  "analysis/analyze-run.mjs",
);

function promBody({ requests, seconds, bucketCounts, waiting = 0 }) {
  const lines = [
    "# TYPE http_requests_total counter",
    `http_requests_total{method="GET",route="/api/v1/search/hotels",status_class="2xx"} ${requests}`,
    "# TYPE http_requests_total counter",
    `http_requests_total{method="GET",route="/api/v1/search/hotels",status_class="5xx"} 0`,
    "# TYPE process_cpu_seconds_total counter",
    `process_cpu_seconds_total ${seconds}`,
    "# TYPE nodejs_eventloop_lag_p99_seconds gauge",
    "nodejs_eventloop_lag_p99_seconds 0.05",
    "# TYPE process_resident_memory_bytes gauge",
    "process_resident_memory_bytes 104857600",
    "# TYPE db_pool_connections gauge",
    `db_pool_connections{state="used"} 2`,
    `db_pool_connections{state="idle"} 8`,
    `db_pool_connections{state="waiting"} ${waiting}`,
    "# TYPE db_pool_connections_max gauge",
    "db_pool_connections_max 10",
    "# TYPE http_request_duration_seconds_bucket counter",
  ];
  for (const [le, count] of Object.entries(bucketCounts)) {
    lines.push(`http_request_duration_seconds_bucket{le="${le}"} ${count}`);
  }
  lines.push(`http_request_duration_seconds_bucket{le="+Inf"} ${requests}`);
  return lines.join("\n");
}

const sample = (ts, pod, body) => ({ ts, pod, metrics: body });

test("buildPhaseWindows closes each phase at the next marker or the run finish", () => {
  const windows = buildPhaseWindows(
    {
      phases: [
        { name: "baseline", atMs: 1000, at: "2026-12-06T10:00:01.000Z" },
        { name: "peak", atMs: 61000, at: "2026-12-06T10:01:01.000Z" },
      ],
    },
    { finishedAt: "2026-12-06T10:03:01.000Z" },
  );

  assert.deepEqual(
    windows.map((window) => [window.name, window.seconds]),
    [
      ["baseline", 60],
      ["peak", 120],
    ],
  );
});

test("steadyStateWindow prefers a named steady phase and labels a derived window", () => {
  const manifest = {
    startedAt: "2026-12-06T10:00:00.000Z",
    finishedAt: "2026-12-06T10:10:00.000Z",
  };
  const phased = steadyStateWindow({
    manifest,
    phases: {
      phases: [
        {
          name: "baseline",
          atMs: Date.parse(manifest.startedAt),
          at: manifest.startedAt,
        },
      ],
    },
  });
  assert.equal(phased.status, "observed");
  assert.equal(phased.basis, "phase:baseline");
  assert.equal(phased.seconds, 600);

  const derived = steadyStateWindow({ manifest, phases: null });
  assert.equal(derived.basis, "derived:warmup=60s,tail=30s");
  assert.equal(derived.seconds, 510);

  const short = steadyStateWindow({
    manifest: {
      startedAt: "2026-12-06T10:00:00.000Z",
      finishedAt: "2026-12-06T10:00:45.000Z",
    },
  });
  assert.equal(short.basis, "full-window:too-short-for-derived-window");
  assert.equal(short.seconds, 45);
});

test("apiIntervals differences per pod, sums buckets before the quantile and survives a restart", () => {
  const t0 = "2026-12-06T10:00:00.000Z";
  const t1 = "2026-12-06T10:00:10.000Z";
  const t2 = "2026-12-06T10:00:20.000Z";

  const intervals = apiIntervals([
    sample(
      t0,
      "api-1",
      promBody({
        requests: 100,
        seconds: 10,
        bucketCounts: { 0.1: 90, 0.5: 100 },
      }),
    ),
    sample(
      t0,
      "api-2",
      promBody({
        requests: 50,
        seconds: 5,
        bucketCounts: { 0.1: 45, 0.5: 50 },
      }),
    ),
    sample(
      t1,
      "api-1",
      promBody({
        requests: 300,
        seconds: 20,
        bucketCounts: { 0.1: 260, 0.5: 300 },
      }),
    ),
    sample(
      t1,
      "api-2",
      promBody({
        requests: 250,
        seconds: 10,
        bucketCounts: { 0.1: 225, 0.5: 250 },
      }),
    ),
    sample(
      t2,
      "api-1",
      promBody({
        requests: 400,
        seconds: 30,
        bucketCounts: { 0.1: 360, 0.5: 400 },
      }),
    ),
    // Restart: counters are smaller than the previous sample.
    sample(
      t2,
      "api-2",
      promBody({
        requests: 20,
        seconds: 2,
        bucketCounts: { 0.1: 18, 0.5: 20 },
      }),
    ),
  ]);

  assert.equal(intervals.length, 3);
  assert.equal(intervals[1].dtSeconds, 10);
  assert.equal(intervals[1].requests, 400);
  assert.equal(intervals[1].rps, 40);
  assert.equal(intervals[1].cpuCores, 1.5);
  assert.equal(intervals[2].requests, 120);
  assert.equal(intervals[1].pods, 2);
  assert.ok(intervals[1].p95Ms > 0);
  assert.equal(intervals[1].poolLimitMax, 20);
});

test("buildAnalysis states why the API series or steady state is unavailable", () => {
  const analysis = buildAnalysis({
    manifest: {
      runId: "legacy",
      startedAt: "2026-12-06T10:00:00.000Z",
      finishedAt: "2026-12-06T10:10:00.000Z",
    },
    summary: {
      offered: { ratePerSecond: 20, duration: "600s" },
      achieved: {
        requests: 12000,
        requestsPerSecond: 19.9,
        droppedIterations: 0,
      },
    },
  });

  assert.equal(analysis.runId, "legacy");
  assert.equal(analysis.steadyState.basis, "derived:warmup=60s,tail=30s");
  assert.equal(analysis.steadyState.api.status, "unavailable");
  assert.match(analysis.evidence.apiSeries.detail, /metrics/);
  assert.equal(analysis.recovery.status, "unavailable");
});

function interval(
  ts,
  { requests = 600, rps = 10, p95Ms = 100, dtSeconds = 60 } = {},
) {
  return {
    ts,
    tsMs: Date.parse(ts),
    dtSeconds,
    pods: 1,
    requests,
    errors: 0,
    rps,
    cpuCores: 0.5,
    p95Ms,
    poolWaitingMax: 0,
    poolUsedMax: 2,
    poolLimitMax: 10,
    eventloopP99MaxMs: 10,
    rssMaxMb: 100,
    buckets: [
      { le: 0.1, count: requests },
      { le: Infinity, count: requests },
    ],
  };
}

test("analyzeRecovery times the return to a predeclared envelope after a fault", () => {
  const start = Date.parse("2026-12-06T10:00:00.000Z");
  const intervals = [];
  for (let minute = 0; minute < 5; minute += 1) {
    intervals.push(
      interval(new Date(start + minute * 60000).toISOString(), {
        requests: 1200,
        rps: 20,
        p95Ms: 100,
      }),
    );
  }
  // Fault at 10:05, ends 10:06. The first minute after the fault is bad, then
  // two good minutes; the default envelope needs three, so add a third.
  intervals.push(
    interval(new Date(start + 5 * 60000).toISOString(), {
      requests: 60,
      rps: 1,
      p95Ms: 900,
    }),
  );
  intervals.push(
    interval(new Date(start + 6 * 60000).toISOString(), {
      requests: 80,
      rps: 1.3,
      p95Ms: 800,
    }),
  );
  for (let minute = 7; minute < 11; minute += 1) {
    intervals.push(
      interval(new Date(start + minute * 60000).toISOString(), {
        requests: 1200,
        rps: 20,
        p95Ms: 110,
      }),
    );
  }

  const recovery = analyzeRecovery({
    faults: {
      faults: [
        {
          id: "api-restart",
          action: "delete one api pod",
          startedAt: "2026-12-06T10:05:00.000Z",
          endedAt: "2026-12-06T10:06:00.000Z",
        },
      ],
    },
    intervals,
  });

  assert.equal(recovery.status, "observed");
  assert.equal(recovery.faults[0].status, "recovered");
  assert.equal(recovery.faults[0].baseline.meanRps, 20);
  assert.equal(recovery.faults[0].recoveredInSeconds, 180);

  const missing = analyzeRecovery({ faults: { faults: [] }, intervals });
  assert.equal(missing.status, "unavailable");
});

test("recovery baseline starts at run start, not five minutes of pre-run idle", () => {
  const faultStart = "2026-12-06T10:02:00.000Z";
  const intervals = [
    interval("2026-12-06T10:00:30.000Z", { requests: 1200, rps: 20 }),
    interval("2026-12-06T10:01:30.000Z", { requests: 1200, rps: 20 }),
    interval("2026-12-06T10:02:30.000Z", { requests: 120, rps: 2 }),
  ];
  const result = analyzeRecovery({
    faults: {
      faults: [
        {
          id: "restart",
          action: "restart",
          startedAt: faultStart,
          endedAt: "2026-12-06T10:02:05.000Z",
        },
      ],
    },
    intervals,
    runStartedAt: "2026-12-06T10:00:00.000Z",
  });
  assert.equal(result.faults[0].baseline.meanRps, 20);
  assert.equal(result.faults[0].status, "inconclusive");
  assert.match(result.faults[0].detail, /post-fault window/);
});

test("repeatStats reports a median and range, and counts non-passing runs", () => {
  const summary = (status, rps, p95) => ({
    verdict: { status },
    achieved: { requestsPerSecond: rps },
    endpoints: [{ latencyMs: { p95 } }],
  });
  const stats = repeatStats([
    { summary: summary("pass", 20, 100) },
    { summary: summary("pass", 21, 110) },
    { summary: summary("fail", 22, 900) },
  ]);

  assert.equal(stats.count, 3);
  assert.equal(stats.passed, 2);
  assert.equal(stats.failed, 1);
  assert.equal(stats.requestsPerSecond.median, 21);
  assert.equal(stats.worstEndpointP95Ms.median, 110);
  assert.equal(stats.worstEndpointP95Ms.max, 900);
});

test("the CLI writes analysis.json for a legacy run and links it in the manifest", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "tn-analysis-"));
  cpSync(
    path.resolve(import.meta.dirname, "..", "results", "baseline-local-full"),
    dir,
    { recursive: true },
  );

  execFileSync(process.execPath, [SCRIPT, "--run-dir", dir]);

  const analysis = JSON.parse(
    readFileSync(path.join(dir, "analysis.json"), "utf8"),
  );
  assert.equal(analysis.runId, "baseline-local-full");
  assert.equal(analysis.evidence.apiSeries.status, "unavailable");

  const manifest = JSON.parse(
    readFileSync(path.join(dir, "manifest.json"), "utf8"),
  );
  assert.equal(manifest.artifacts.analysis, "analysis.json");
});

test("the CLI analyzes attached per-pod samples inside the run window", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "tn-analysis-api-"));
  mkdirSync(path.join(dir, "telemetry"), { recursive: true });
  writeFileSync(
    path.join(dir, "manifest.json"),
    JSON.stringify({
      runId: "with-metrics",
      startedAt: "2026-12-06T10:00:00.000Z",
      finishedAt: "2026-12-06T10:02:00.000Z",
    }),
  );
  writeFileSync(
    path.join(dir, "summary.json"),
    JSON.stringify({ offered: { rate: 20 }, achieved: { requests: 2000 } }),
  );
  const lines = [
    sample(
      "2026-12-06T10:00:05.000Z",
      "api-1",
      promBody({
        requests: 100,
        seconds: 5,
        bucketCounts: { 0.1: 90, 0.5: 100 },
      }),
    ),
    sample(
      "2026-12-06T10:00:15.000Z",
      "api-1",
      promBody({
        requests: 300,
        seconds: 15,
        bucketCounts: { 0.1: 280, 0.5: 300 },
      }),
    ),
    sample(
      "2026-12-06T10:01:15.000Z",
      "api-1",
      promBody({
        requests: 1500,
        seconds: 45,
        bucketCounts: { 0.1: 1400, 0.5: 1500 },
      }),
    ),
  ];
  writeFileSync(
    path.join(dir, "telemetry", "metrics-test.jsonl"),
    `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`,
  );

  execFileSync(process.execPath, [SCRIPT, "--run-dir", dir]);
  const analysis = JSON.parse(
    readFileSync(path.join(dir, "analysis.json"), "utf8"),
  );

  assert.equal(analysis.evidence.apiSeries.status, "observed");
  assert.equal(analysis.evidence.apiSeries.intervals, 3);
  assert.equal(analysis.steadyState.api.status, "observed");
  assert.ok(analysis.steadyState.api.meanRps > 0);
});
