/**
 * Summarize the worker/MySQL/Redis/container samples written by
 * `scripts/vm-telemetry-collector.sh`.
 *
 * Contract: every source is either `observed` (at least one body sample in the
 * window) or `unavailable` (no samples, or only error records) **with a
 * reason**. A collector that failed must never be summarized as zero usage.
 *
 * Counters use first/last deltas; a restart (counter or MySQL `Uptime` going
 * backwards) is reported rather than hidden. Gauges keep the worst sample, which
 * is what explains a tail. Nothing here averages per-pod percentiles: these are
 * single-process scalars, not distributions.
 */

import { parsePromText } from "./vm-metrics.mjs";

function numeric(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** `SHOW GLOBAL STATUS` TSV text -> `{Name: number}` (non-numeric values skipped). */
export function parseMysqlStatus(text) {
  const values = {};
  for (const line of String(text).split("\n")) {
    const [name, raw] = line.split("\t");
    if (!name) continue;
    const value = numeric(raw);
    if (value !== null) values[name.trim()] = value;
  }
  return values;
}

/** Redis `INFO` text -> `{key: number}` (non-numeric values skipped). */
export function parseRedisInfo(text) {
  const values = {};
  for (const line of String(text).split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) continue;
    const separator = trimmed.indexOf(":");
    if (separator === -1) continue;
    const value = numeric(trimmed.slice(separator + 1));
    if (value !== null) values[trimmed.slice(0, separator)] = value;
  }
  return values;
}

const QUEUE_STATES = ["waiting", "active", "delayed", "failed", "completed"];

/** Selected worker `/metrics` scalars, including the queue gauges by state. */
export function parseWorkerMetrics(text) {
  const metrics = parsePromText(text);
  const gauge = (name) => {
    const samples = metrics.get(name);
    if (!samples || samples.length === 0) return null;
    return samples.reduce((max, sample) => Math.max(max, sample.value), 0);
  };

  // Registered-but-empty gauges emit HELP/TYPE and no samples, so presence is
  // detected from the exposition header. A missing metric is `null`, not zero:
  // "queue empty" and "queue depth not instrumented" are different facts.
  const queuesObserved = /^# TYPE bullmq_queue_jobs\b/m.test(String(text));
  const queues = queuesObserved
    ? Object.fromEntries(QUEUE_STATES.map((state) => [state, 0]))
    : null;
  for (const sample of metrics.get("bullmq_queue_jobs") ?? []) {
    const state = sample.labels.state;
    if (queues && state in queues) queues[state] += sample.value;
  }

  const poolWaiting = (metrics.get("db_pool_connections") ?? [])
    .filter((sample) => sample.labels.state === "waiting")
    .reduce((sum, sample) => sum + sample.value, 0);

  return {
    cpuSeconds: gauge("process_cpu_seconds_total"),
    rssBytes: gauge("process_resident_memory_bytes"),
    eventloopP99Seconds: gauge("nodejs_eventloop_lag_p99_seconds"),
    poolWaiting,
    queues,
    queuesObserved,
  };
}

function memoryToBytes(raw) {
  const match = String(raw)
    .trim()
    .match(/^([\d.]+)\s*([KMGTP]i?)?$/i);
  if (!match) return null;
  const value = Number(match[1]);
  const unit = (match[2] ?? "").toUpperCase();
  const factors = {
    "": 1,
    K: 1e3,
    KI: 1024,
    M: 1e6,
    MI: 1024 ** 2,
    G: 1e9,
    GI: 1024 ** 3,
    T: 1e12,
    TI: 1024 ** 4,
  };
  return Number.isFinite(value) && factors[unit] ? value * factors[unit] : null;
}

function cpuToMillicores(raw) {
  const text = String(raw).trim();
  const milli = text.match(/^([\d.]+)m$/);
  if (milli) return Number(milli[1]);
  const cores = numeric(text);
  return cores === null ? null : cores * 1000;
}

/** `kubectl top pods --no-headers` text -> per-pod usage. */
export function parseTopPods(text) {
  const pods = {};
  for (const line of String(text).trim().split("\n")) {
    const [pod, cpu, memory] = line.split(/\s+/);
    if (!pod || pod === "NAME") continue;
    pods[pod] = {
      cpuMillicores: cpuToMillicores(cpu),
      memoryBytes: memoryToBytes(memory),
    };
  }
  return pods;
}

export function selectWindow(samples, { from, to } = {}) {
  const fromMs = from ? Date.parse(from) : -Infinity;
  const toMs = to ? Date.parse(to) : Infinity;
  return samples.filter((sample) => {
    const ts = Date.parse(sample.ts);
    return Number.isFinite(ts) && ts >= fromMs && ts <= toMs;
  });
}

function sorted(samples) {
  return [...samples].sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
}

function unavailable(detail) {
  return { status: "unavailable", detail };
}

function summarizeWorker(samples) {
  const ordered = sorted(
    samples.filter((sample) => typeof sample.body === "string"),
  );
  if (ordered.length === 0) {
    const error = samples.find((sample) => sample.error)?.error;
    return unavailable(error ?? "no worker samples");
  }

  const parsed = ordered.map((sample) => parseWorkerMetrics(sample.body));
  const first = parsed[0];
  const last = parsed[parsed.length - 1];
  const seconds =
    (Date.parse(ordered[ordered.length - 1].ts) - Date.parse(ordered[0].ts)) /
    1000;

  const cpuDelta =
    first.cpuSeconds !== null && last.cpuSeconds !== null
      ? last.cpuSeconds - first.cpuSeconds
      : null;

  const max = (key) =>
    parsed.reduce((value, entry) => {
      const current = entry[key];
      return current !== null && current > value ? current : value;
    }, 0);

  return {
    status: "observed",
    samples: ordered.length,
    instances: [...new Set(ordered.map((sample) => sample.instance))],
    cpuCores:
      cpuDelta !== null && cpuDelta >= 0 && seconds > 0
        ? cpuDelta / seconds
        : null,
    cpuCounterReset: cpuDelta !== null && cpuDelta < 0,
    rssMaxMb: max("rssBytes") / (1024 * 1024),
    eventloopP99MaxMs: max("eventloopP99Seconds") * 1000,
    poolWaitingMax: parsed.reduce(
      (value, entry) => Math.max(value, entry.poolWaiting),
      0,
    ),
    queuesObserved: parsed.some((entry) => entry.queuesObserved),
    queuesMax: parsed.some((entry) => entry.queuesObserved)
      ? Object.fromEntries(
          QUEUE_STATES.map((state) => [
            state,
            parsed.reduce(
              (value, entry) => Math.max(value, entry.queues?.[state] ?? 0),
              0,
            ),
          ]),
        )
      : null,
  };
}

function summarizeMysql(samples) {
  const ordered = sorted(
    samples.filter((sample) => typeof sample.body === "string"),
  );
  if (ordered.length === 0) {
    const error = samples.find((sample) => sample.error)?.error;
    return unavailable(error ?? "no mysql samples");
  }

  const parsed = ordered.map((sample) => parseMysqlStatus(sample.body));
  const first = parsed[0];
  const last = parsed[parsed.length - 1];
  const seconds =
    (Date.parse(ordered[ordered.length - 1].ts) - Date.parse(ordered[0].ts)) /
    1000;

  const uptimes = parsed
    .map((entry) => entry.Uptime)
    .filter((value) => value !== undefined);
  const restarts = uptimes.reduce(
    (count, uptime, index) =>
      index > 0 && uptime < uptimes[index - 1] ? count + 1 : count,
    0,
  );

  const max = (key) =>
    parsed.reduce((value, entry) => {
      const current = entry[key];
      return current !== undefined && current > value ? current : value;
    }, 0);

  const questions =
    first.Questions !== undefined && last.Questions !== undefined
      ? last.Questions - first.Questions
      : null;

  return {
    status: "observed",
    samples: ordered.length,
    instances: [...new Set(ordered.map((sample) => sample.instance))],
    threadsRunningMax: max("Threads_running"),
    threadsConnectedMax: max("Threads_connected"),
    slowQueriesMax: max("Slow_queries"),
    restarts,
    uptimeSecondsLast: last.Uptime ?? null,
    queriesPerSecond:
      questions !== null && questions >= 0 && seconds > 0
        ? questions / seconds
        : null,
  };
}

function summarizeRedis(samples) {
  const ordered = sorted(
    samples.filter((sample) => typeof sample.body === "string"),
  );
  if (ordered.length === 0) {
    const error = samples.find((sample) => sample.error)?.error;
    return unavailable(error ?? "no redis samples");
  }

  const parsed = ordered.map((sample) => parseRedisInfo(sample.body));
  const max = (key) =>
    parsed.reduce((value, entry) => {
      const current = entry[key];
      return current !== undefined && current > value ? current : value;
    }, 0);

  return {
    status: "observed",
    samples: ordered.length,
    usedMemoryMaxMb: max("used_memory") / (1024 * 1024),
    connectedClientsMax: max("connected_clients"),
    evictedKeysMax: max("evicted_keys"),
    blockedClientsMax: max("blocked_clients"),
  };
}

/** Generator sampler body: `{"cpuPercent":..,"memBytes":..,"load1":..}`. */
export function parseGeneratorSample(body) {
  try {
    const value = JSON.parse(body);
    return {
      cpuPercent: numeric(value.cpuPercent),
      memBytes: numeric(value.memBytes),
      load1: numeric(value.load1),
    };
  } catch {
    return null;
  }
}

function summarizeGenerator(samples) {
  const ordered = sorted(
    samples.filter((sample) => typeof sample.body === "string"),
  );
  if (ordered.length === 0) {
    const error = samples.find((sample) => sample.error)?.error;
    return unavailable(error ?? "no generator samples");
  }

  const parsed = ordered
    .map((sample) => parseGeneratorSample(sample.body))
    .filter(Boolean);
  if (parsed.length === 0)
    return unavailable("generator samples are not parseable");

  const max = (key) =>
    parsed.reduce((value, entry) => {
      const current = entry[key];
      return current !== null && current > value ? current : value;
    }, 0);

  return {
    status: "observed",
    samples: parsed.length,
    cpuPercentMax: max("cpuPercent"),
    memMaxMb: max("memBytes") / (1024 * 1024),
    load1Max: max("load1"),
  };
}

function summarizeContainers(samples) {
  const ordered = sorted(
    samples.filter((sample) => typeof sample.body === "string"),
  );
  if (ordered.length === 0) {
    const error = samples.find((sample) => sample.error)?.error;
    return unavailable(error ?? "no container samples");
  }

  // `top` is a snapshot, not a series: report the worst sample per pod so a
  // short spike is not averaged away.
  const worst = {};
  for (const sample of ordered) {
    for (const [pod, usage] of Object.entries(parseTopPods(sample.body))) {
      const current = worst[pod] ?? { cpuMillicores: 0, memoryBytes: 0 };
      worst[pod] = {
        cpuMillicores: Math.max(
          current.cpuMillicores ?? 0,
          usage.cpuMillicores ?? 0,
        ),
        memoryBytes: Math.max(current.memoryBytes ?? 0, usage.memoryBytes ?? 0),
      };
    }
  }

  return { status: "observed", samples: ordered.length, pods: worst };
}

/**
 * @param {Array<{ts:string,source:string,instance?:string,body?:string,error?:string}>} samples
 * @param {{from?:string,to?:string}} [window]
 */
export function summarizeTelemetry(samples, window = {}) {
  const selected = selectWindow(
    samples.filter((sample) => sample && typeof sample.source === "string"),
    window,
  );

  const bySource = new Map();
  for (const sample of selected) {
    if (!bySource.has(sample.source)) bySource.set(sample.source, []);
    bySource.get(sample.source).push(sample);
  }

  const sources = {
    worker: summarizeWorker(bySource.get("worker") ?? []),
    mysql: summarizeMysql(bySource.get("mysql") ?? []),
    redis: summarizeRedis(bySource.get("redis") ?? []),
    containers: summarizeContainers(bySource.get("containers") ?? []),
    generator: summarizeGenerator(bySource.get("generator") ?? []),
  };

  const timestamps = selected.map((sample) => sample.ts).sort();
  return {
    window: {
      from: timestamps[0] ?? null,
      to: timestamps[timestamps.length - 1] ?? null,
    },
    sources,
    missing: Object.entries(sources)
      .filter(([, value]) => value.status !== "observed")
      .map(([name]) => name),
  };
}

/** Status map for the verdict's `evidence` dimension (API comes from the scraper). */
export function telemetryStatuses(summary) {
  return Object.fromEntries(
    Object.entries(summary?.sources ?? {}).map(([name, value]) => [
      name,
      value.status,
    ]),
  );
}

export { QUEUE_STATES };
