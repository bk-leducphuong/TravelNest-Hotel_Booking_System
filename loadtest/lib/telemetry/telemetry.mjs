/**
 * Summarize the worker/MySQL/Redis/container samples written by
 * `scripts/telemetry/vm-telemetry-collector.sh`.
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

import {
  parsePromText,
  quantileFromBuckets,
  summarizeMetrics,
} from "./vm-metrics.mjs";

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

  const poolLimit = (metrics.get("db_pool_connections_max") ?? []).reduce(
    (max, sample) =>
      Number.isFinite(sample.value) && sample.value > max ? sample.value : max,
    0,
  );

  const jobWaitBuckets = new Map();
  for (const bucket of metrics.get("bullmq_job_wait_seconds_bucket") ?? []) {
    const le =
      bucket.labels.le === "+Inf" ? Infinity : Number(bucket.labels.le);
    if (!Number.isFinite(le) && le !== Infinity) continue;
    jobWaitBuckets.set(le, (jobWaitBuckets.get(le) ?? 0) + bucket.value);
  }

  const jobOutcomes = {};
  for (const sample of metrics.get("bullmq_job_outcomes_total") ?? []) {
    const status = sample.labels.status;
    if (!status) continue;
    jobOutcomes[status] = (jobOutcomes[status] ?? 0) + sample.value;
  }

  return {
    cpuSeconds: gauge("process_cpu_seconds_total"),
    rssBytes: gauge("process_resident_memory_bytes"),
    eventloopP99Seconds: gauge("nodejs_eventloop_lag_p99_seconds"),
    poolWaiting,
    poolLimit: poolLimit > 0 ? poolLimit : null,
    queues,
    queuesObserved,
    jobWaitBuckets,
    jobOutcomes,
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

  // Keep instances separate: a queue gauge is cluster-wide and must not be
  // summed across workers, while CPU counters are per process and must be
  // differenced per process before summing.
  const byInstance = new Map();
  for (const sample of ordered) {
    const instance = sample.instance ?? "unknown";
    if (!byInstance.has(instance)) byInstance.set(instance, []);
    byInstance.get(instance).push({
      ts: sample.ts,
      parsed: parseWorkerMetrics(sample.body),
    });
  }

  const parsed = ordered.map((sample) => parseWorkerMetrics(sample.body));
  const max = (key) =>
    parsed.reduce((value, entry) => {
      const current = entry[key];
      return current !== null && current > value ? current : value;
    }, 0);

  let cpuSeconds = 0;
  let cpuCores = 0;
  let cpuObserved = false;
  let cpuReset = false;
  const waitBuckets = new Map();
  const outcomes = {};

  for (const entries of byInstance.values()) {
    const first = entries[0].parsed;
    const last = entries[entries.length - 1].parsed;
    const seconds =
      (Date.parse(entries[entries.length - 1].ts) - Date.parse(entries[0].ts)) /
      1000;

    if (first.cpuSeconds !== null && last.cpuSeconds !== null) {
      const delta = last.cpuSeconds - first.cpuSeconds;
      if (delta < 0) {
        cpuReset = true;
        cpuSeconds += last.cpuSeconds;
      } else {
        cpuSeconds += delta;
        cpuObserved = true;
        if (seconds > 0) cpuCores += delta / seconds;
      }
    }

    for (const [le, count] of last.jobWaitBuckets) {
      const previous = first.jobWaitBuckets.get(le) ?? 0;
      const delta = count >= previous ? count - previous : count;
      waitBuckets.set(le, (waitBuckets.get(le) ?? 0) + delta);
    }

    for (const status of new Set([
      ...Object.keys(first.jobOutcomes),
      ...Object.keys(last.jobOutcomes),
    ])) {
      const delta =
        (last.jobOutcomes[status] ?? 0) - (first.jobOutcomes[status] ?? 0);
      outcomes[status] =
        (outcomes[status] ?? 0) +
        (delta >= 0 ? delta : (last.jobOutcomes[status] ?? 0));
    }
  }

  const waitBucketList = [...waitBuckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([le, count]) => ({ le, count }));
  const waitCount = waitBuckets.get(Infinity) ?? 0;

  return {
    status: "observed",
    samples: ordered.length,
    instances: [...byInstance.keys()],
    cpuSeconds: cpuObserved ? cpuSeconds : null,
    cpuCores: cpuObserved ? cpuCores : null,
    cpuCounterReset: cpuReset,
    rssMaxMb: max("rssBytes") / (1024 * 1024),
    eventloopP99MaxMs: max("eventloopP99Seconds") * 1000,
    poolWaitingMax: parsed.reduce(
      (value, entry) => Math.max(value, entry.poolWaiting),
      0,
    ),
    poolWaitingSamples: parsed.filter((entry) => entry.poolWaiting > 0).length,
    poolWaitingFraction: parsed.length
      ? parsed.filter((entry) => entry.poolWaiting > 0).length / parsed.length
      : null,
    poolLimit: max("poolLimit") || null,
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
    jobWaitP95Ms:
      waitCount > 0 && quantileFromBuckets(waitBucketList, 0.95) !== null
        ? (quantileFromBuckets(waitBucketList, 0.95) ?? 0) * 1000
        : null,
    jobWaitSamples: waitCount,
    jobOutcomes: outcomes,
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

  const total = (key) =>
    first[key] !== undefined && last[key] !== undefined
      ? last[key] - first[key]
      : null;

  const questions = total("Questions");
  const slowQueries = total("Slow_queries");
  const bufferPoolReads = total("Innodb_buffer_pool_reads");
  const bufferPoolReadRequests = total("Innodb_buffer_pool_read_requests");
  const rowLockWaits = total("Innodb_row_lock_waits");
  const deadlocks = total("Innodb_deadlocks");
  const createdTmpDiskTables = total("Created_tmp_disk_tables");
  const createdTmpTables = total("Created_tmp_tables");
  const lastEntry = parsed[parsed.length - 1];

  return {
    status: "observed",
    samples: ordered.length,
    instances: [...new Set(ordered.map((sample) => sample.instance))],
    threadsRunningMax: max("Threads_running"),
    threadsConnectedMax: max("Threads_connected"),
    // Counters, not gauges: a lifetime total is not "slow queries in this run".
    slowQueries: slowQueries !== null && slowQueries >= 0 ? slowQueries : null,
    rowLockWaits:
      rowLockWaits !== null && rowLockWaits >= 0 ? rowLockWaits : null,
    deadlocks: deadlocks !== null && deadlocks >= 0 ? deadlocks : null,
    createdTmpDiskTables:
      createdTmpDiskTables !== null && createdTmpDiskTables >= 0
        ? createdTmpDiskTables
        : null,
    createdTmpTables:
      createdTmpTables !== null && createdTmpTables >= 0
        ? createdTmpTables
        : null,
    bufferPoolHitRatio:
      bufferPoolReads !== null &&
      bufferPoolReadRequests !== null &&
      bufferPoolReadRequests > 0
        ? Math.max(0, 1 - bufferPoolReads / bufferPoolReadRequests)
        : null,
    bufferPoolSizeBytes: lastEntry.Config_Innodb_buffer_pool_size ?? null,
    maxConnections: lastEntry.Config_max_connections ?? null,
    restarts,
    uptimeSecondsLast: lastEntry.Uptime ?? null,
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

/**
 * Node sampler body, one `key value...` line per source:
 *
 *   load1 0.12
 *   cpu <user> <nice> <system> <idle> <iowait> <irq> <softirq> <steal>
 *   memory <totalKb> <availableKb> <swapTotalKb> <swapFreeKb>
 *   disk <usedPercent> <totalKb> <availableKb>
 *   diskio <ioMs>
 *   cgroup <version> <periods> <throttled> <throttledUsec> <oomKills>
 *
 * `cgroup` values are `-1` when the collector could not read them; that is
 * unknown, not zero.
 */
export function parseNodeSample(body) {
  const parsed = {
    load1: null,
    cpu: null,
    memory: null,
    disk: null,
    diskioMs: null,
    cgroup: null,
  };

  for (const line of String(body).split("\n")) {
    const [key, ...rest] = line.trim().split(/\s+/);
    const values = rest.map(numeric);
    if (key === "load1") parsed.load1 = values[0] ?? null;
    else if (key === "cpu" && values.length >= 8) {
      parsed.cpu = {
        user: values[0],
        nice: values[1],
        system: values[2],
        idle: values[3],
        iowait: values[4],
        irq: values[5],
        softirq: values[6],
        steal: values[7],
      };
    } else if (key === "memory" && values.length >= 4) {
      parsed.memory = {
        totalKb: values[0],
        availableKb: values[1],
        swapTotalKb: values[2],
        swapFreeKb: values[3],
      };
    } else if (key === "disk" && values.length >= 3) {
      parsed.disk = {
        usedPercent: values[0],
        totalKb: values[1],
        availableKb: values[2],
      };
    } else if (key === "diskio") parsed.diskioMs = values[0] ?? null;
    else if (key === "cgroup" && values.length >= 5) {
      parsed.cgroup = {
        version: values[0],
        periods: values[1],
        throttled: values[2],
        throttledUsec: values[3],
        oomKills: values[4],
      };
    }
  }

  return parsed;
}

function cpuTotal(cpu) {
  if (!cpu) return null;
  const total = Object.values(cpu).reduce(
    (sum, value) => sum + (Number.isFinite(value) ? value : 0),
    0,
  );
  return total > 0 ? total : null;
}

function summarizeNode(samples) {
  const ordered = sorted(
    samples.filter((sample) => typeof sample.body === "string"),
  );
  if (ordered.length === 0) {
    const error = samples.find((sample) => sample.error)?.error;
    return unavailable(error ?? "no node samples");
  }

  const parsed = ordered.map((sample) => parseNodeSample(sample.body));
  const withCpu = parsed.filter((entry) => cpuTotal(entry.cpu) !== null);
  const first = withCpu[0];
  const last = withCpu[withCpu.length - 1];
  const seconds =
    withCpu.length > 1
      ? (Date.parse(ordered[ordered.length - 1].ts) -
          Date.parse(ordered[0].ts)) /
        1000
      : 0;

  let cpuBusyFraction = null;
  if (first && last && seconds > 0) {
    const firstTotal = cpuTotal(first.cpu);
    const lastTotal = cpuTotal(last.cpu);
    if (lastTotal !== null && firstTotal !== null && lastTotal >= firstTotal) {
      const idleDelta =
        last.cpu.idle + last.cpu.iowait - (first.cpu.idle + first.cpu.iowait);
      const totalDelta = lastTotal - firstTotal;
      cpuBusyFraction =
        totalDelta > 0
          ? Math.min(1, Math.max(0, 1 - idleDelta / totalDelta))
          : null;
    }
  }

  const withCgroup = parsed.filter(
    (entry) => entry.cgroup && entry.cgroup.periods >= 0,
  );
  let throttle = null;
  let oomKills = null;
  if (withCgroup.length >= 1) {
    const firstCgroup = withCgroup[0].cgroup;
    const lastCgroup = withCgroup[withCgroup.length - 1].cgroup;
    const periods = lastCgroup.periods - firstCgroup.periods;
    const throttled = lastCgroup.throttled - firstCgroup.throttled;
    const oomDelta = lastCgroup.oomKills - firstCgroup.oomKills;
    throttle = {
      version: lastCgroup.version,
      periods: periods >= 0 ? periods : null,
      throttled: throttled >= 0 ? throttled : null,
      fraction:
        periods > 0 && throttled >= 0
          ? Math.min(1, Math.max(0, throttled / periods))
          : null,
      throttledMs:
        lastCgroup.throttledUsec >= 0 && firstCgroup.throttledUsec >= 0
          ? (lastCgroup.throttledUsec - firstCgroup.throttledUsec) / 1000
          : null,
      source: "kubepods leaf cgroups",
    };
    oomKills = oomDelta >= 0 ? oomDelta : null;
  }

  const diskio = parsed
    .map((entry) => entry.diskioMs)
    .filter((value) => value !== null);
  const ioBusyFraction =
    diskio.length >= 2 && seconds > 0
      ? Math.max(0, (diskio[diskio.length - 1] - diskio[0]) / 1000 / seconds)
      : null;

  const availableFractions = parsed
    .map((entry) =>
      entry.memory &&
      Number.isFinite(entry.memory.totalKb) &&
      entry.memory.totalKb > 0
        ? entry.memory.availableKb / entry.memory.totalKb
        : null,
    )
    .filter((value) => value !== null);
  const swapUsedKb = parsed
    .filter((entry) => entry.memory)
    .map(
      (entry) =>
        (entry.memory.swapTotalKb ?? 0) - (entry.memory.swapFreeKb ?? 0),
    );

  return {
    status: "observed",
    samples: ordered.length,
    cpuBusyFraction,
    load1Max: maxOf(parsed.map((entry) => entry.load1)),
    memoryAvailableMinFraction:
      availableFractions.length > 0 ? Math.min(...availableFractions) : null,
    swapUsedMaxKb: swapUsedKb.length > 0 ? Math.max(...swapUsedKb) : null,
    diskUsedPercentMax: maxOf(
      parsed.map((entry) => entry.disk?.usedPercent ?? null),
    ),
    diskIoBusyFraction: ioBusyFraction,
    cgroupThrottle: throttle,
    cgroupOomKills: oomKills,
  };
}

/** `kubectl get pods -o json` cut to the fields a run needs. */
export function parsePodsSample(body) {
  try {
    const value = JSON.parse(body);
    if (!Array.isArray(value)) return null;
    return value.map((pod) => ({
      name: typeof pod.name === "string" ? pod.name : null,
      phase: typeof pod.phase === "string" ? pod.phase : null,
      ready: pod.ready === true,
      restarts: numeric(pod.restarts) ?? 0,
      containers: numeric(pod.containers) ?? 0,
    }));
  } catch {
    return null;
  }
}

function summarizePods(samples) {
  const ordered = sorted(
    samples.filter((sample) => typeof sample.body === "string"),
  );
  if (ordered.length === 0) {
    const error = samples.find((sample) => sample.error)?.error;
    return unavailable(error ?? "no pod samples");
  }

  const parsed = ordered
    .map((sample) => parsePodsSample(sample.body))
    .filter(Boolean);
  if (parsed.length === 0) return unavailable("pod samples are not parseable");

  const first = parsed[0];
  const last = parsed[parsed.length - 1];
  const byName = new Map();
  for (const list of parsed) {
    for (const pod of list) {
      if (!pod.name) continue;
      const current = byName.get(pod.name) ?? {
        name: pod.name,
        restartsMax: 0,
        readyLast: null,
        phaseLast: null,
      };
      current.restartsMax = Math.max(current.restartsMax, pod.restarts);
      byName.set(pod.name, current);
    }
  }
  const firstRestarts = new Map(first.map((pod) => [pod.name, pod.restarts]));
  const lastRestarts = new Map(last.map((pod) => [pod.name, pod.restarts]));
  const restartedPods = [...lastRestarts.entries()]
    .filter(([name, count]) => count > (firstRestarts.get(name) ?? 0))
    .map(([name]) => name);
  for (const pod of last) {
    const entry = byName.get(pod.name);
    if (entry) {
      entry.readyLast = pod.ready;
      entry.phaseLast = pod.phase;
    }
  }

  return {
    status: "observed",
    samples: ordered.length,
    podsObserved: byName.size,
    restartedPods,
    notReadyPods: [...byName.values()]
      .filter((pod) => pod.readyLast === false)
      .map((pod) => pod.name),
    worstRestarts: Math.max(0, ...last.map((pod) => pod.restarts)),
    pods: [...byName.values()],
  };
}

function maxOf(values) {
  const finite = values.filter((value) => Number.isFinite(value));
  return finite.length > 0 ? Math.max(...finite) : null;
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
 * API pods are collected by `vm-metrics-scraper.sh` as `{pod,metrics}` lines,
 * while worker/MySQL/Redis lines carry a `source`. Recognize the API shape here
 * so one attach step can produce the evidence the verdict needs.
 */
function summarizeApi(samples) {
  const raw = samples.filter((sample) => typeof sample.metrics === "string");
  if (raw.length === 0) {
    return unavailable("no per-pod API metrics samples");
  }
  const summary = summarizeMetrics(raw);
  if (!summary.pods || summary.pods.length === 0) {
    return unavailable("API samples were present but did not parse");
  }
  return {
    status: "observed",
    ...summary,
  };
}

/**
 * @param {Array<{ts:string,source:string,instance?:string,body?:string,error?:string}>} samples
 * @param {{from?:string,to?:string}} [window]
 */
export function summarizeTelemetry(samples, window = {}) {
  const selected = selectWindow(
    samples.filter(
      (sample) =>
        sample &&
        (typeof sample.source === "string" ||
          typeof sample.metrics === "string"),
    ),
    window,
  );

  const bySource = new Map();
  for (const sample of selected) {
    if (!bySource.has(sample.source)) bySource.set(sample.source, []);
    bySource.get(sample.source).push(sample);
  }

  const sources = {
    api: summarizeApi(selected),
    worker: summarizeWorker(bySource.get("worker") ?? []),
    mysql: summarizeMysql(bySource.get("mysql") ?? []),
    redis: summarizeRedis(bySource.get("redis") ?? []),
    containers: summarizeContainers(bySource.get("containers") ?? []),
    node: summarizeNode(bySource.get("node") ?? []),
    pods: summarizePods(bySource.get("pods") ?? []),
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
