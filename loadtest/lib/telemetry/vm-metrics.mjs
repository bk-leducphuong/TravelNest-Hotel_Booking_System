/**
 * Summarize the per-pod Prometheus samples collected by
 * `scripts/telemetry/vm-metrics-scraper.sh` during the KVM experiment.
 *
 * The scraper writes one JSONL line per pod per interval
 * (`{ts, pod, ip, metrics}`), where `metrics` is the raw `/metrics` body. This
 * module turns a window of those samples into the numbers the report needs:
 * offered load the server actually saw, the CPU cores it burned, event-loop lag,
 * memory, and a latency p95 recomputed from the histogram buckets.
 *
 * Why recompute p95 from buckets: the k6 client measures what the network and
 * the ingress returned, while the server histogram measures what the process
 * spent. Comparing the two is how a run proves the tail came from the app and
 * not from the load generator.
 */

/**
 * Parse a Prometheus text exposition into `Map<name, Array<{labels, value}>>`.
 * Comments and unparseable lines are ignored; `NaN`/`+Inf` values are kept
 * because histogram `le="+Inf"` buckets are needed for the denominator.
 */
export function parsePromText(text) {
  const metrics = new Map();

  for (const raw of String(text).split("\n")) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;

    const match = line.match(
      /^([a-zA-Z_:][a-zA-Z0-9_:]*)(\{[^}]*\})?\s+(\S+)(?:\s+\S+)?$/,
    );
    if (!match) continue;

    const [, name, labelBlock, rawValue] = match;
    const value = Number(rawValue);
    if (!Number.isFinite(value) && rawValue !== "+Inf") continue;

    const labels = {};
    if (labelBlock) {
      for (const pair of labelBlock
        .slice(1, -1)
        .matchAll(/([a-zA-Z_][a-zA-Z0-9_]*)="((?:[^"\\]|\\.)*)"/g)) {
        labels[pair[1]] = pair[2].replace(/\\"/g, '"').replace(/\\\\/g, "\\");
      }
    }

    if (!metrics.has(name)) metrics.set(name, []);
    metrics
      .get(name)
      .push({ labels, value: rawValue === "+Inf" ? Infinity : value });
  }

  return metrics;
}

/** Counter value for one sample, summed across label sets. */
function counterTotal(metrics, name) {
  const samples = metrics.get(name);
  if (!samples) return 0;
  return samples.reduce(
    (sum, sample) => sum + (Number.isFinite(sample.value) ? sample.value : 0),
    0,
  );
}

/** Largest gauge value for one sample, across label sets. */
function gaugeMax(metrics, name) {
  const samples = metrics.get(name);
  if (!samples || samples.length === 0) return null;
  return samples.reduce(
    (max, sample) =>
      Number.isFinite(sample.value) && sample.value > max ? sample.value : max,
    0,
  );
}

/**
 * Max of each `db_pool_connections{state=...}` series. The pool is capped, so
 * `used` saturates at the cap while `waiting` is the request queue behind it:
 * a large `waiting` is pool starvation, and lumping the states into one maximum
 * would hide which one grew.
 */
function poolStateMaxima(metrics) {
  const maxima = { used: 0, idle: 0, waiting: 0 };
  for (const sample of metrics.get("db_pool_connections") ?? []) {
    const state = sample.labels.state;
    if (!(state in maxima) || !Number.isFinite(sample.value)) continue;
    maxima[state] = Math.max(maxima[state], sample.value);
  }
  return maxima;
}

/** Requests that are server errors, summed across label sets. */
function errorTotal(metrics) {
  const samples = metrics.get("http_requests_total");
  if (!samples) return 0;
  return samples.reduce((sum, sample) => {
    const status = Number(sample.labels.status_code ?? sample.labels.status);
    return Number.isFinite(status) && status >= 500 ? sum + sample.value : sum;
  }, 0);
}

/**
 * Cumulative histogram buckets for a window (`last - first`), summed across
 * label sets. A pod that restarted mid-window has a smaller "last" value, so the
 * absolute last value is used instead of a negative delta.
 */
function histogramDelta(
  firstMetrics,
  lastMetrics,
  name = "http_request_duration_seconds_bucket",
) {
  const sumByLe = (metrics) => {
    const totals = new Map();
    for (const bucket of metrics.get(name) ?? []) {
      const le =
        bucket.labels.le === "+Inf" ? Infinity : Number(bucket.labels.le);
      if (!Number.isFinite(le) && le !== Infinity) continue;
      totals.set(le, (totals.get(le) ?? 0) + bucket.value);
    }
    return totals;
  };

  const first = sumByLe(firstMetrics);
  const last = sumByLe(lastMetrics);

  return [...last.entries()]
    .map(([le, count]) => {
      const delta = count - (first.get(le) ?? 0);
      return { le, count: delta >= 0 ? delta : count };
    })
    .sort((a, b) => a.le - b.le);
}

/**
 * Select the samples whose `ts` parses to `[from, to]`. Bounds are inclusive so
 * a window built from manifest timestamps does not drop the boundary sample.
 */
export function selectWindow(samples, { from, to }) {
  const fromMs = from ? Date.parse(from) : -Infinity;
  const toMs = to ? Date.parse(to) : Infinity;
  return samples.filter((sample) => {
    const ts = Date.parse(sample.ts);
    return Number.isFinite(ts) && ts >= fromMs && ts <= toMs;
  });
}

/**
 * Quantile from cumulative bucket counts (`[{le, count}]`, ascending `le`).
 * Uses linear interpolation inside the bucket the quantile lands in, matching
 * the common `histogram_quantile` approximation. Returns `null` when empty.
 */
export function quantileFromBuckets(buckets, quantile) {
  if (!Array.isArray(buckets) || buckets.length === 0) return null;

  const total = buckets[buckets.length - 1].count;
  if (!(total > 0)) return null;

  const target = quantile * total;
  let previousCount = 0;
  let previousLe = 0;

  for (const bucket of buckets) {
    if (bucket.count >= target) {
      if (!Number.isFinite(bucket.le)) return previousLe;
      const span = bucket.count - previousCount;
      if (span <= 0) return bucket.le;
      const fraction = (target - previousCount) / span;
      return previousLe + fraction * (bucket.le - previousLe);
    }
    previousCount = bucket.count;
    previousLe = bucket.le;
  }

  return buckets[buckets.length - 1].le;
}

/**
 * Parse MySQL `SHOW GLOBAL STATUS`/`VARIABLES` output (`Variable_name\tValue`
 * lines, as written by `mysql -N -B`). Blank lines and the password warning are
 * ignored; unknown keys are kept so the caller decides what matters.
 */
export function parseMysqlStatus(text) {
  const values = new Map();
  for (const line of String(text).split("\n")) {
    const [name, value] = line.split("\t");
    if (!name || value === undefined) continue;
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name.trim())) continue;
    values.set(name.trim(), value.trim());
  }
  return values;
}

/**
 * Summarize MySQL samples (`{ts, mysql}`) in a window.
 *
 * Counters are deltas between the first and last sample, gauges are maxima.
 * A decreasing `Uptime` is a restart: deltas across it are then reported as
 * null rather than as a large negative or a misleadingly small positive number.
 * Returns `null` when the window has no samples.
 */
export function summarizeMysql(samples, window = {}) {
  const selected = selectWindow(
    samples.filter((sample) => typeof sample.mysql === "string"),
    window,
  ).sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
  if (selected.length === 0) return null;

  const parsed = selected.map((sample) => parseMysqlStatus(sample.mysql));
  const first = parsed[0];
  const last = parsed[parsed.length - 1];
  const number = (map, key) => {
    const value = Number(map.get(key));
    return Number.isFinite(value) ? value : null;
  };

  let restarts = 0;
  for (let index = 1; index < parsed.length; index += 1) {
    const previous = number(parsed[index - 1], "Uptime");
    const current = number(parsed[index], "Uptime");
    if (previous !== null && current !== null && current < previous) restarts += 1;
  }

  const delta = (key) => {
    if (restarts > 0) return null;
    const before = number(first, key);
    const after = number(last, key);
    if (before === null || after === null || after < before) return null;
    return after - before;
  };

  const elapsedSeconds = Math.max(
    (Date.parse(selected[selected.length - 1].ts) - Date.parse(selected[0].ts)) /
      1000,
    0,
  );
  const queries = delta("Queries");
  const readRequests = delta("Innodb_buffer_pool_read_requests");
  const diskReads = delta("Innodb_buffer_pool_reads");
  const bufferPoolSize = number(last, "innodb_buffer_pool_size");
  const maxConnections = number(last, "max_connections");

  const maxGauge = (key) =>
    parsed.reduce((max, map) => {
      const value = number(map, key);
      return value !== null && value > max ? value : max;
    }, 0);

  return {
    samples: selected.length,
    from: selected[0].ts,
    to: selected[selected.length - 1].ts,
    seconds: elapsedSeconds,
    threadsRunningMax: maxGauge("Threads_running"),
    threadsConnectedMax: maxGauge("Threads_connected"),
    queriesPerSecond:
      queries !== null && elapsedSeconds > 0 ? queries / elapsedSeconds : null,
    slowQueries: delta("Slow_queries"),
    rowLockWaits: delta("Innodb_row_lock_waits"),
    deadlocks: delta("Innodb_deadlocks"),
    tmpDiskTables: delta("Created_tmp_disk_tables"),
    abortedConnects: delta("Aborted_connects"),
    bufferPoolReads: diskReads,
    bufferPoolReadRequests: readRequests,
    bufferPoolHitRatio:
      readRequests !== null && readRequests > 0 && diskReads !== null
        ? 1 - diskReads / readRequests
        : null,
    bufferPoolSizeBytes: bufferPoolSize,
    maxConnections,
    restarts,
  };
}

/**
 * Aggregate one pod's samples over the window.
 *
 * Counters use `last - first`; if the pod restarted inside the window the delta
 * goes negative, and the first sample's absolute value is used instead (the
 * counter restarted at zero).
 */
function summarizePod(pod, samples) {
  const ordered = [...samples].sort(
    (a, b) => Date.parse(a.ts) - Date.parse(b.ts),
  );
  const first = ordered[0];
  const last = ordered[ordered.length - 1];
  const elapsedSeconds = Math.max(
    (Date.parse(last.ts) - Date.parse(first.ts)) / 1000,
    0,
  );

  const firstMetrics = parsePromText(first.metrics);
  const lastMetrics = parsePromText(last.metrics);

  const counterDelta = (name) => {
    const delta =
      counterTotal(lastMetrics, name) - counterTotal(firstMetrics, name);
    return delta >= 0 ? delta : counterTotal(lastMetrics, name);
  };

  const requests = counterDelta("http_requests_total");
  const errors = Math.max(
    errorTotal(lastMetrics) - errorTotal(firstMetrics),
    0,
  );
  const cpuSeconds = counterDelta("process_cpu_seconds_total");

  // Event-loop lag and memory are gauges: the worst sample in the window is the
  // number that explains a tail, so take the max rather than an average.
  let eventloopP99Max = 0;
  let rssMaxBytes = 0;
  let heapUsedMaxBytes = 0;
  const poolMax = { used: 0, idle: 0, waiting: 0 };
  let poolLimit = 0;
  let poolWaitingSamples = 0;

  for (const sample of ordered) {
    const metrics = parsePromText(sample.metrics);

    const p99 = gaugeMax(metrics, "nodejs_eventloop_lag_p99_seconds");
    if (p99 !== null && Number.isFinite(p99))
      eventloopP99Max = Math.max(eventloopP99Max, p99);

    const rss = gaugeMax(metrics, "process_resident_memory_bytes");
    if (rss !== null && Number.isFinite(rss))
      rssMaxBytes = Math.max(rssMaxBytes, rss);

    const heap = gaugeMax(metrics, "nodejs_heap_size_used_bytes");
    if (heap !== null && Number.isFinite(heap))
      heapUsedMaxBytes = Math.max(heapUsedMaxBytes, heap);

    const pool = poolStateMaxima(metrics);
    for (const state of Object.keys(poolMax))
      poolMax[state] = Math.max(poolMax[state], pool[state]);
    if (pool.waiting > 0) poolWaitingSamples += 1;

    const limit = gaugeMax(metrics, "db_pool_connections_max");
    if (limit !== null && Number.isFinite(limit))
      poolLimit = Math.max(poolLimit, limit);
  }

  // Histogram buckets are cumulative counters, so the window's distribution is
  // the last sample minus the first. Summing every sample would weight quiet
  // periods as heavily as busy ones and inflate every bucket.
  const buckets = histogramDelta(firstMetrics, lastMetrics);
  const acquisitionBuckets = histogramDelta(
    firstMetrics,
    lastMetrics,
    "db_pool_acquisition_duration_seconds_bucket",
  );
  const acquisitionCount =
    counterTotal(lastMetrics, "db_pool_acquisition_duration_seconds_count") -
    counterTotal(firstMetrics, "db_pool_acquisition_duration_seconds_count");
  const acquisitionErrors =
    counterTotal(lastMetrics, "db_pool_acquisition_errors_total") -
    counterTotal(firstMetrics, "db_pool_acquisition_errors_total");

  return {
    pod,
    samples: ordered.length,
    elapsedSeconds,
    requests,
    rps: elapsedSeconds > 0 ? requests / elapsedSeconds : 0,
    errors,
    cpuSeconds,
    cpuCores: elapsedSeconds > 0 ? cpuSeconds / elapsedSeconds : 0,
    eventloopP99MaxMs: eventloopP99Max * 1000,
    rssMaxMb: rssMaxBytes / (1024 * 1024),
    heapUsedMaxMb: heapUsedMaxBytes / (1024 * 1024),
    poolMax,
    poolMaxLimit: poolLimit > 0 ? poolLimit : null,
    poolWaitingSamples,
    poolWaitingFraction:
      ordered.length > 0 ? poolWaitingSamples / ordered.length : null,
    poolAcquisition: {
      count: acquisitionCount >= 0 ? acquisitionCount : null,
      errors: acquisitionErrors >= 0 ? acquisitionErrors : null,
      p95Ms:
        quantileFromBuckets(acquisitionBuckets, 0.95) === null
          ? null
          : (quantileFromBuckets(acquisitionBuckets, 0.95) ?? 0) * 1000,
      buckets: acquisitionBuckets,
    },
    buckets,
  };
}

/**
 * Summarize all samples in a window.
 *
 * @param {Array<{ts:string,pod:string,metrics:string}>} samples
 * @param {{from?:string,to?:string}} [window]
 */
export function summarizeMetrics(samples, window = {}) {
  const selected = selectWindow(
    samples.filter((sample) => typeof sample.metrics === "string"),
    window,
  );

  const byPod = new Map();
  for (const sample of selected) {
    if (!byPod.has(sample.pod)) byPod.set(sample.pod, []);
    byPod.get(sample.pod).push(sample);
  }

  const pods = [...byPod.entries()]
    .map(([pod, podSamples]) => summarizePod(pod, podSamples))
    .sort((a, b) => a.pod.localeCompare(b.pod));

  const bucketTotals = new Map();
  for (const pod of pods) {
    for (const bucket of pod.buckets) {
      bucketTotals.set(
        bucket.le,
        (bucketTotals.get(bucket.le) ?? 0) + bucket.count,
      );
    }
  }
  const buckets = [...bucketTotals.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([le, count]) => ({ le, count }));

  const acquisitionTotals = new Map();
  for (const pod of pods) {
    for (const bucket of pod.poolAcquisition?.buckets ?? []) {
      acquisitionTotals.set(
        bucket.le,
        (acquisitionTotals.get(bucket.le) ?? 0) + bucket.count,
      );
    }
  }
  const acquisitionBuckets = [...acquisitionTotals.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([le, count]) => ({ le, count }));
  const acquisitionCount = pods.reduce(
    (sum, pod) => sum + (pod.poolAcquisition?.count ?? 0),
    0,
  );
  const acquisitionErrors = pods.reduce(
    (sum, pod) => sum + (pod.poolAcquisition?.errors ?? 0),
    0,
  );
  const totalSamples = pods.reduce((sum, pod) => sum + pod.samples, 0);
  const waitingSamples = pods.reduce(
    (sum, pod) => sum + (pod.poolWaitingSamples ?? 0),
    0,
  );

  const seconds = Math.max(...pods.map((pod) => pod.elapsedSeconds), 0);
  const requests = pods.reduce((sum, pod) => sum + pod.requests, 0);
  const errors = pods.reduce((sum, pod) => sum + pod.errors, 0);
  const cpuCores = pods.reduce((sum, pod) => sum + pod.cpuCores, 0);

  const timestamps = selected.map((sample) => sample.ts).sort();

  return {
    window: {
      from: timestamps[0] ?? null,
      to: timestamps[timestamps.length - 1] ?? null,
      seconds,
    },
    pods,
    totals: {
      requests,
      errors,
      errorRate: requests > 0 ? errors / requests : 0,
      rps: seconds > 0 ? requests / seconds : 0,
      cpuCores,
      p95Ms: (quantileFromBuckets(buckets, 0.95) ?? 0) * 1000,
      p99Ms: (quantileFromBuckets(buckets, 0.99) ?? 0) * 1000,
      eventloopP99MaxMs: Math.max(
        0,
        ...pods.map((pod) => pod.eventloopP99MaxMs),
      ),
      rssMaxMb: Math.max(0, ...pods.map((pod) => pod.rssMaxMb)),
      poolMax: {
        used: Math.max(0, ...pods.map((pod) => pod.poolMax.used)),
        idle: Math.max(0, ...pods.map((pod) => pod.poolMax.idle)),
        waiting: Math.max(0, ...pods.map((pod) => pod.poolMax.waiting)),
      },
      poolMaxLimit:
        Math.max(0, ...pods.map((pod) => pod.poolMaxLimit ?? 0)) || null,
      poolWaitingFraction:
        totalSamples > 0 ? waitingSamples / totalSamples : null,
      poolAcquisitionCount: acquisitionCount,
      poolAcquisitionErrors: acquisitionErrors,
      poolAcquisitionP95Ms:
        quantileFromBuckets(acquisitionBuckets, 0.95) === null
          ? null
          : (quantileFromBuckets(acquisitionBuckets, 0.95) ?? 0) * 1000,
    },
  };
}

/** Markdown table for the report, one row per pod plus a total row. */
export function toMarkdown(summary) {
  const round = (value, digits = 1) => Number(value).toFixed(digits);
  const pool = (value, limit) =>
    `${round(value.used, 0)}/${round(value.idle, 0)}/${round(value.waiting, 0)}` +
    (limit ? ` of ${round(limit, 0)}` : "");
  const lines = [
    "| pod | samples | requests | rps | errors | cpu cores | eventloop p99 max | rss max | pool used/idle/waiting | pool waiting samples | pool acquisition p95 |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...summary.pods.map(
      (pod) =>
        `| ${pod.pod} | ${pod.samples} | ${pod.requests} | ${round(pod.rps)} | ${pod.errors} | ` +
        `${round(pod.cpuCores, 2)} | ${round(pod.eventloopP99MaxMs)} ms | ${round(pod.rssMaxMb)} MB | ${pool(pod.poolMax, pod.poolMaxLimit)} | ` +
        `${pod.poolWaitingSamples ?? 0}/${pod.samples} | ${pod.poolAcquisition?.p95Ms == null ? "n/a" : `${round(pod.poolAcquisition.p95Ms)} ms`} |`,
    ),
    `| **total** | - | ${summary.totals.requests} | ${round(summary.totals.rps)} | ${summary.totals.errors} | ` +
      `${round(summary.totals.cpuCores, 2)} | ${round(summary.totals.eventloopP99MaxMs)} ms | ` +
      `${round(summary.totals.rssMaxMb)} MB | ${pool(summary.totals.poolMax, summary.totals.poolMaxLimit)} | ` +
      `${Math.round((summary.totals.poolWaitingFraction ?? 0) * 100)}% | ${summary.totals.poolAcquisitionP95Ms == null ? "n/a" : `${round(summary.totals.poolAcquisitionP95Ms)} ms`} |`,
  ];
  return lines.join("\n");
}
