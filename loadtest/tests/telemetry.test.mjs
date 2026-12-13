import assert from "node:assert/strict";
import test from "node:test";
import {
  parseGeneratorSample,
  parseMysqlStatus,
  parseRedisInfo,
  parseTopPods,
  parseWorkerMetrics,
  summarizeTelemetry,
  telemetryStatuses,
} from "../lib/telemetry/telemetry.mjs";

const workerBody = ({
  cpu = 10,
  rss = 100 * 1024 * 1024,
  lag = 0.01,
  waiting = 0,
  queue = 0,
  waittotal = 0,
  waitUnder1 = 0,
  completed = 0,
  failed = 0,
} = {}) =>
  [
    "# TYPE process_cpu_seconds_total counter",
    `process_cpu_seconds_total ${cpu}`,
    "# TYPE process_resident_memory_bytes gauge",
    `process_resident_memory_bytes ${rss}`,
    "# TYPE nodejs_eventloop_lag_p99_seconds gauge",
    `nodejs_eventloop_lag_p99_seconds ${lag}`,
    "# TYPE db_pool_connections gauge",
    'db_pool_connections{state="used"} 4',
    `db_pool_connections{state="waiting"} ${waiting}`,
    "# TYPE db_pool_connections_max gauge",
    "db_pool_connections_max 10",
    "# TYPE bullmq_job_wait_seconds histogram",
    `bullmq_job_wait_seconds_bucket{queue="holdExpiry",job_name="scan-expired-holds",le="1"} ${waitUnder1}`,
    `bullmq_job_wait_seconds_bucket{queue="holdExpiry",job_name="scan-expired-holds",le="+Inf"} ${waittotal}`,
    `bullmq_job_wait_seconds_count{queue="holdExpiry",job_name="scan-expired-holds"} ${waittotal}`,
    "# TYPE bullmq_job_outcomes_total counter",
    `bullmq_job_outcomes_total{queue="holdExpiry",status="completed"} ${completed}`,
    `bullmq_job_outcomes_total{queue="holdExpiry",status="failed"} ${failed}`,
    "# TYPE bullmq_queue_jobs gauge",
    `bullmq_queue_jobs{queue="payoutProcessing",state="waiting"} ${queue}`,
    `bullmq_queue_jobs{queue="holdExpiry",state="waiting"} ${queue}`,
    'bullmq_queue_jobs{queue="holdExpiry",state="active"} 1',
  ].join("\n");

const mysqlBody = ({
  uptime = 100,
  running = 2,
  connected = 20,
  questions = 1000,
} = {}) =>
  [
    `Uptime\t${uptime}`,
    `Threads_running\t${running}`,
    `Threads_connected\t${connected}`,
    `Slow_queries\t0`,
    `Questions\t${questions}`,
  ].join("\n");

const redisBody = ({ memory = 10 * 1024 * 1024, clients = 5 } = {}) =>
  [
    "# Server",
    "redis_version:7.4.12",
    `used_memory:${memory}`,
    `connected_clients:${clients}`,
  ].join("\n");

test("parseMysqlStatus and parseRedisInfo keep numeric fields only", () => {
  const mysql = parseMysqlStatus(
    "Threads_running\t3\nSome_text\tabc\nUptime\t99\n",
  );
  assert.deepEqual(mysql, { Threads_running: 3, Uptime: 99 });

  const redis = parseRedisInfo("# Memory\nused_memory:1024\nrole:master\n");
  assert.deepEqual(redis, { used_memory: 1024 });
});

test("parseWorkerMetrics exposes counters, pool waiters and queue depth", () => {
  const parsed = parseWorkerMetrics(
    workerBody({ cpu: 12, waiting: 7, queue: 3 }),
  );
  assert.equal(parsed.cpuSeconds, 12);
  assert.equal(parsed.poolWaiting, 7);
  assert.equal(parsed.queues.waiting, 6);
  assert.equal(parsed.queues.active, 1);
});

test("an absent queue metric is null, not an empty queue", () => {
  const body = [
    "# TYPE process_cpu_seconds_total counter",
    "process_cpu_seconds_total 5",
    "# TYPE process_resident_memory_bytes gauge",
    "process_resident_memory_bytes 1024",
  ].join("\n");
  const parsed = parseWorkerMetrics(body);
  assert.equal(parsed.queuesObserved, false);
  assert.equal(parsed.queues, null);

  const summary = summarizeTelemetry([
    { ts: "2026-12-06T10:00:00.000Z", source: "worker", body },
  ]);
  assert.equal(summary.sources.worker.queuesObserved, false);
  assert.equal(summary.sources.worker.queuesMax, null);
});

test("the generator sampler reports CPU, memory and load without inventing values", () => {
  assert.deepEqual(
    parseGeneratorSample('{"cpuPercent":12.5,"memBytes":1024,"load1":0.8}'),
    {
      cpuPercent: 12.5,
      memBytes: 1024,
      load1: 0.8,
    },
  );
  assert.equal(parseGeneratorSample("not json"), null);

  const summary = summarizeTelemetry([
    {
      ts: "2026-12-06T10:00:00.000Z",
      source: "generator",
      body: '{"cpuPercent":10,"memBytes":1024,"load1":0.5}',
    },
    {
      ts: "2026-12-06T10:00:02.000Z",
      source: "generator",
      body: '{"cpuPercent":80,"memBytes":2048,"load1":1.5}',
    },
  ]);
  const generator = summary.sources.generator;
  assert.equal(generator.status, "observed");
  assert.equal(generator.cpuPercentMax, 80);
  assert.equal(generator.load1Max, 1.5);
  assert.equal(generator.memMaxMb, 2048 / (1024 * 1024));
});

test("parseTopPods converts millicores and binary units", () => {
  const pods = parseTopPods("api-1  250m  512Mi\nmysql-0  1  3Gi\n");
  assert.equal(pods["api-1"].cpuMillicores, 250);
  assert.equal(pods["api-1"].memoryBytes, 512 * 1024 ** 2);
  assert.equal(pods["mysql-0"].cpuMillicores, 1000);
  assert.equal(pods["mysql-0"].memoryBytes, 3 * 1024 ** 3);
});

test("worker summary turns the CPU counter into cores and keeps the worst tail", () => {
  const samples = [
    {
      ts: "2026-12-06T10:00:00.000Z",
      source: "worker",
      instance: "w1",
      body: workerBody({ cpu: 10, lag: 0.02, waiting: 3, completed: 5 }),
    },
    {
      ts: "2026-12-06T10:01:00.000Z",
      source: "worker",
      instance: "w1",
      body: workerBody({
        cpu: 40,
        lag: 0.09,
        waiting: 11,
        completed: 15,
        failed: 1,
        waittotal: 10,
        waitUnder1: 8,
      }),
    },
  ];
  const summary = summarizeTelemetry(samples);
  const worker = summary.sources.worker;

  assert.equal(worker.status, "observed");
  assert.equal(worker.cpuCores, 0.5);
  assert.equal(worker.eventloopP99MaxMs, 90);
  assert.equal(worker.poolWaitingMax, 11);
  assert.equal(worker.poolWaitingSamples, 2);
  assert.equal(worker.poolWaitingFraction, 1);
  assert.equal(worker.poolLimit, 10);
  assert.equal(worker.jobWaitSamples, 10);
  assert.equal(worker.jobWaitP95Ms, 1000);
  assert.deepEqual(worker.jobOutcomes, { completed: 10, failed: 1 });
  assert.deepEqual(summary.missing, [
    "api",
    "mysql",
    "redis",
    "containers",
    "node",
    "pods",
    "generator",
  ]);
});

test("worker summaries keep instances separate for CPU but not for cluster-wide queues", () => {
  const samples = [
    {
      ts: "2026-12-06T10:00:00.000Z",
      source: "worker",
      instance: "w1",
      body: workerBody({ cpu: 0, queue: 10, waittotal: 0 }),
    },
    {
      ts: "2026-12-06T10:01:00.000Z",
      source: "worker",
      instance: "w1",
      body: workerBody({ cpu: 60, queue: 10, waittotal: 1 }),
    },
    {
      ts: "2026-12-06T10:00:00.000Z",
      source: "worker",
      instance: "w2",
      body: workerBody({ cpu: 100, queue: 10, waittotal: 5 }),
    },
    {
      ts: "2026-12-06T10:01:00.000Z",
      source: "worker",
      instance: "w2",
      body: workerBody({ cpu: 160, queue: 10, waittotal: 8 }),
    },
  ];
  const worker = summarizeTelemetry(samples).sources.worker;

  assert.equal(worker.cpuCores, 2);
  assert.equal(worker.cpuSeconds, 120);
  // Each exposition has two queues at 10, so the worst instance is 20; a sum
  // across the two worker instances would be 40.
  assert.equal(worker.queuesMax.waiting, 20);
  assert.equal(worker.jobWaitSamples, 4);
});

test("a MySQL Uptime that goes backwards is reported as a restart", () => {
  const samples = [
    {
      ts: "2026-12-06T10:00:00.000Z",
      source: "mysql",
      body: mysqlBody({ uptime: 500 }),
    },
    {
      ts: "2026-12-06T10:01:00.000Z",
      source: "mysql",
      body: mysqlBody({ uptime: 5 }),
    },
  ];
  const mysql = summarizeTelemetry(samples).sources.mysql;
  assert.equal(mysql.restarts, 1);
  assert.equal(mysql.threadsRunningMax, 2);
});

test("MySQL counters are differenced and configuration is read, not guessed", () => {
  const body = (overrides) =>
    [
      `Uptime\t100`,
      `Threads_running\t3`,
      `Threads_connected\t12`,
      `Questions\t${overrides.questions}`,
      `Slow_queries\t${overrides.slow}`,
      `Innodb_buffer_pool_reads\t${overrides.reads}`,
      `Innodb_buffer_pool_read_requests\t${overrides.readRequests}`,
      `Innodb_row_lock_waits\t${overrides.lockWaits}`,
      `Innodb_deadlocks\t${overrides.deadlocks}`,
      `Created_tmp_disk_tables\t${overrides.tmpDisk}`,
      `Created_tmp_tables\t${overrides.tmp}`,
      `Config_Innodb_buffer_pool_size\t134217728`,
      `Config_max_connections\t151`,
    ].join("\n");
  const samples = [
    {
      ts: "2026-12-06T10:00:00.000Z",
      source: "mysql",
      body: body({
        questions: 1000,
        slow: 2,
        reads: 100,
        readRequests: 10000,
        lockWaits: 1,
        deadlocks: 0,
        tmpDisk: 5,
        tmp: 50,
      }),
    },
    {
      ts: "2026-12-06T10:01:00.000Z",
      source: "mysql",
      body: body({
        questions: 1600,
        slow: 4,
        reads: 150,
        readRequests: 16000,
        lockWaits: 4,
        deadlocks: 1,
        tmpDisk: 7,
        tmp: 80,
      }),
    },
  ];
  const mysql = summarizeTelemetry(samples).sources.mysql;

  assert.equal(mysql.queriesPerSecond, 10);
  assert.equal(mysql.slowQueries, 2);
  assert.equal(mysql.rowLockWaits, 3);
  assert.equal(mysql.deadlocks, 1);
  assert.equal(mysql.createdTmpDiskTables, 2);
  assert.equal(mysql.bufferPoolHitRatio, 1 - 50 / 6000);
  assert.equal(mysql.bufferPoolSizeBytes, 128 * 1024 * 1024);
  assert.equal(mysql.maxConnections, 151);
});

test("failed sources are unavailable with a reason, never zero usage", () => {
  const samples = [
    {
      ts: "2026-12-06T10:00:00.000Z",
      source: "redis",
      instance: "redis-0",
      error: "redis INFO failed",
    },
  ];
  const summary = summarizeTelemetry(samples);
  assert.equal(summary.sources.redis.status, "unavailable");
  assert.equal(summary.sources.redis.detail, "redis INFO failed");
  assert.deepEqual(summary.missing, [
    "api",
    "worker",
    "mysql",
    "redis",
    "containers",
    "node",
    "pods",
    "generator",
  ]);
  assert.deepEqual(telemetryStatuses(summary), {
    api: "unavailable",
    worker: "unavailable",
    mysql: "unavailable",
    redis: "unavailable",
    containers: "unavailable",
    node: "unavailable",
    pods: "unavailable",
    generator: "unavailable",
  });
});

const nodeBody = ({
  load,
  cpu,
  totalKb = 1000,
  availableKb = 500,
  swapTotalKb = 0,
  swapFreeKb = 0,
  diskPercent = 20,
  diskTotalKb = 1000,
  diskAvailableKb = 800,
  diskioMs = 1000,
  periods = 1000,
  throttled = 100,
  throttledUsec = 100000,
  oomKills = 0,
}) =>
  [
    `load1 ${load}`,
    `cpu ${cpu.join(" ")}`,
    `memory ${totalKb} ${availableKb} ${swapTotalKb} ${swapFreeKb}`,
    `disk ${diskPercent} ${diskTotalKb} ${diskAvailableKb}`,
    `diskio ${diskioMs}`,
    `cgroup 2 ${periods} ${throttled} ${throttledUsec} ${oomKills}`,
  ].join("\n");

test("node telemetry turns CPU, cgroup and disk counters into utilisation", () => {
  const samples = [
    {
      ts: "2026-12-06T10:00:00.000Z",
      source: "node",
      body: nodeBody({ load: 0.5, cpu: [100, 0, 100, 800, 0, 0, 0, 0] }),
    },
    {
      ts: "2026-12-06T10:00:10.000Z",
      source: "node",
      body: nodeBody({
        load: 3,
        cpu: [300, 0, 300, 1400, 0, 0, 0, 0],
        availableKb: 100,
        diskPercent: 80,
        diskioMs: 5000,
        periods: 2000,
        throttled: 400,
        throttledUsec: 500000,
        oomKills: 2,
      }),
    },
  ];

  const node = summarizeTelemetry(samples).sources.node;
  assert.equal(node.status, "observed");
  assert.equal(node.cpuBusyFraction, 0.4);
  assert.equal(node.load1Max, 3);
  assert.equal(node.memoryAvailableMinFraction, 0.1);
  assert.equal(node.diskUsedPercentMax, 80);
  assert.equal(node.diskIoBusyFraction, 0.4);
  assert.equal(node.cgroupThrottle.fraction, 0.3);
  assert.equal(node.cgroupThrottle.throttledMs, 400);
  assert.equal(node.cgroupOomKills, 2);
});

test("unreadable cgroup counters stay unknown instead of becoming zero", () => {
  const body = [
    "load1 0.2",
    "cpu 1 2 3 100 5 6 7 8",
    "memory 1000 500 0 0",
    "disk 10 1000 900",
    "diskio 100",
    "cgroup 2 -1 -1 -1 -1",
  ].join("\n");
  const node = summarizeTelemetry([
    { ts: "2026-12-06T10:00:00.000Z", source: "node", body },
  ]).sources.node;

  assert.equal(node.status, "observed");
  assert.equal(node.cgroupThrottle, null);
  assert.equal(node.cgroupOomKills, null);
});

test("pod samples surface restarts and not-ready containers", () => {
  const rows = [
    {
      ts: "2026-12-06T10:00:00.000Z",
      source: "pods",
      body: JSON.stringify([
        {
          name: "api-1",
          phase: "Running",
          ready: true,
          restarts: 0,
          containers: 1,
        },
        {
          name: "worker-1",
          phase: "Running",
          ready: false,
          restarts: 1,
          containers: 1,
        },
      ]),
    },
    {
      ts: "2026-12-06T10:00:05.000Z",
      source: "pods",
      body: JSON.stringify([
        {
          name: "api-1",
          phase: "Running",
          ready: true,
          restarts: 2,
          containers: 1,
        },
        {
          name: "worker-1",
          phase: "Running",
          ready: true,
          restarts: 1,
          containers: 1,
        },
      ]),
    },
  ];
  const pods = summarizeTelemetry(rows).sources.pods;

  assert.equal(pods.status, "observed");
  assert.deepEqual(pods.restartedPods, ["api-1"]);
  assert.deepEqual(pods.notReadyPods, []);
  assert.equal(pods.worstRestarts, 2);
  assert.equal(pods.podsObserved, 2);
});

test("API scraper lines become an observed api source in the same summary", () => {
  const body = (requests) =>
    [
      "# TYPE http_requests_total counter",
      `http_requests_total{method="GET",route="/a",status_code="200"} ${requests}`,
      "# TYPE http_request_duration_seconds histogram",
      `http_request_duration_seconds_bucket{le="0.1"} ${requests}`,
      `http_request_duration_seconds_bucket{le="+Inf"} ${requests}`,
    ].join("\n");

  const summary = summarizeTelemetry([
    {
      ts: "2026-12-06T10:00:00.000Z",
      pod: "api-1",
      ip: "10.0.0.1",
      metrics: body(100),
    },
    {
      ts: "2026-12-06T10:01:00.000Z",
      pod: "api-1",
      ip: "10.0.0.1",
      metrics: body(700),
    },
  ]);

  assert.equal(summary.sources.api.status, "observed");
  assert.equal(summary.sources.api.totals.requests, 600);
  assert.equal(summary.sources.api.totals.rps, 10);
  assert.equal(telemetryStatuses(summary).api, "observed");
});

test("summarizeTelemetry respects the window and keeps the worst container sample", () => {
  const samples = [
    {
      ts: "2026-12-06T09:00:00.000Z",
      source: "containers",
      body: "api-1  900m  900Mi",
    },
    {
      ts: "2026-12-06T10:00:00.000Z",
      source: "containers",
      body: "api-1  300m  400Mi",
    },
    {
      ts: "2026-12-06T10:01:00.000Z",
      source: "containers",
      body: "api-1  700m  800Mi",
    },
  ];
  const summary = summarizeTelemetry(samples, { from: "2026-12-06T09:59:00Z" });
  assert.equal(summary.sources.containers.status, "observed");
  assert.equal(summary.sources.containers.pods["api-1"].cpuMillicores, 700);
  assert.equal(summary.sources.containers.samples, 2);
});
