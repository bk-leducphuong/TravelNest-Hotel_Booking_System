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
} from "../lib/telemetry.mjs";

const workerBody = ({
  cpu = 10,
  rss = 100 * 1024 * 1024,
  lag = 0.01,
  waiting = 0,
  queue = 0,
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
      body: workerBody({ cpu: 10, lag: 0.02, waiting: 3 }),
    },
    {
      ts: "2026-12-06T10:01:00.000Z",
      source: "worker",
      instance: "w1",
      body: workerBody({ cpu: 40, lag: 0.09, waiting: 11 }),
    },
  ];
  const summary = summarizeTelemetry(samples);
  const worker = summary.sources.worker;

  assert.equal(worker.status, "observed");
  assert.equal(worker.cpuCores, 0.5);
  assert.equal(worker.eventloopP99MaxMs, 90);
  assert.equal(worker.poolWaitingMax, 11);
  assert.deepEqual(summary.missing, [
    "mysql",
    "redis",
    "containers",
    "generator",
  ]);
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
    "worker",
    "mysql",
    "redis",
    "containers",
    "generator",
  ]);
  assert.deepEqual(telemetryStatuses(summary), {
    worker: "unavailable",
    mysql: "unavailable",
    redis: "unavailable",
    containers: "unavailable",
    generator: "unavailable",
  });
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
