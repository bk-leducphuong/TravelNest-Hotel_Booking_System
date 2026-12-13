/**
 * `analysis.json` — derived evidence for one run.
 *
 * `summary.json` answers "what did k6 see for the whole run". That aggregate
 * cannot say whether the measurement was steady, when a fault stopped hurting,
 * or whether a repeat agreed with its siblings. This module reduces the
 * artifacts already on disk (manifest, phase markers, per-pod API metrics,
 * telemetry, faults, verification) into those answers without inventing data:
 * every section carries the window it used and why it is unavailable when it is.
 *
 * Quantiles come from summed histogram bucket deltas, never from averaging
 * per-pod or per-interval percentiles. Pure functions; the CLI reads files.
 */

import { parsePromText, quantileFromBuckets } from "../telemetry/vm-metrics.mjs";

export const ANALYSIS_SCHEMA_VERSION = 1;

export const DEFAULT_STEADY_STATE = Object.freeze({
  warmupSeconds: 60,
  tailSeconds: 30,
  minimumSeconds: 60,
});

const STEADY_PHASE_NAMES = new Set([
  "steady",
  "steady-state",
  "baseline",
  "hold",
  "peak",
  "measurement",
]);

const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function secondsBetween(from, to) {
  const start = Date.parse(from);
  const end = Date.parse(to);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return 0;
  return (end - start) / 1000;
}

function addSeconds(iso, seconds) {
  const start = Date.parse(iso);
  if (!Number.isFinite(start)) return null;
  return new Date(start + seconds * 1000).toISOString();
}

function median(values) {
  const finite = values
    .filter((value) => Number.isFinite(value))
    .sort((a, b) => a - b);
  if (finite.length === 0) return null;
  const middle = Math.floor(finite.length / 2);
  return finite.length % 2 === 1
    ? finite[middle]
    : (finite[middle - 1] + finite[middle]) / 2;
}

function mean(values) {
  const finite = values.filter((value) => Number.isFinite(value));
  if (finite.length === 0) return null;
  return finite.reduce((sum, value) => sum + value, 0) / finite.length;
}

/**
 * Turn absolute phase markers into closed windows. The last phase ends at the
 * run's finish (or the last observed sample), never at an assumed duration.
 */
export function buildPhaseWindows(
  phases,
  { startedAt = null, finishedAt = null, lastSampleAt = null } = {},
) {
  const markers = Array.isArray(phases?.phases) ? phases.phases : [];
  const ordered = markers
    .filter((phase) => Number.isFinite(Number(phase.atMs)))
    .sort((a, b) => Number(a.atMs) - Number(b.atMs));
  const end = finishedAt ?? lastSampleAt ?? null;

  return ordered.map((phase, index) => {
    const from = phase.at ?? new Date(Number(phase.atMs)).toISOString();
    const to =
      index + 1 < ordered.length
        ? ordered[index + 1].at
        : (end ?? addSeconds(from, 0));
    return {
      name: phase.name,
      from,
      to,
      seconds: secondsBetween(from, to),
    };
  });
}

/**
 * Select the window a steady-state claim may use.
 *
 * When the profile logged phase markers, the longest named steady phase is the
 * honest window. Otherwise this excludes a warm-up and a tail (defaults 60 s
 * and 30 s) and labels the window `derived`; a short run falls back to the whole
 * interval rather than inventing a negative window.
 */
export function steadyStateWindow({
  manifest,
  phases,
  options = DEFAULT_STEADY_STATE,
} = {}) {
  const from = manifest?.startedAt ?? null;
  const to = manifest?.finishedAt ?? null;
  if (!from || !to || secondsBetween(from, to) <= 0) {
    return {
      status: "unavailable",
      from: null,
      to: null,
      seconds: 0,
      basis: "manifest-window-missing",
    };
  }

  const windows = buildPhaseWindows(phases, {
    startedAt: from,
    finishedAt: to,
  });
  const candidates = windows
    .filter((window) =>
      STEADY_PHASE_NAMES.has(String(window.name).toLowerCase()),
    )
    .filter((window) => window.seconds > 0);
  if (candidates.length > 0) {
    const chosen = candidates.reduce((best, window) =>
      window.seconds > best.seconds ? window : best,
    );
    return { status: "observed", ...chosen, basis: `phase:${chosen.name}` };
  }

  const warmup = Number(
    options.warmupSeconds ?? DEFAULT_STEADY_STATE.warmupSeconds,
  );
  const tail = Number(options.tailSeconds ?? DEFAULT_STEADY_STATE.tailSeconds);
  const minimum = Number(
    options.minimumSeconds ?? DEFAULT_STEADY_STATE.minimumSeconds,
  );
  const total = secondsBetween(from, to);
  const derivedFrom = addSeconds(from, warmup);
  const derivedTo = addSeconds(to, -tail);
  const derivedSeconds =
    derivedFrom && derivedTo ? secondsBetween(derivedFrom, derivedTo) : 0;

  if (derivedSeconds >= minimum) {
    return {
      status: "observed",
      from: derivedFrom,
      to: derivedTo,
      seconds: derivedSeconds,
      basis: `derived:warmup=${warmup}s,tail=${tail}s`,
    };
  }

  return {
    status: "observed",
    from,
    to,
    seconds: total,
    basis: "full-window:too-short-for-derived-window",
  };
}

function bucketMap(metrics, name) {
  const totals = new Map();
  for (const sample of metrics.get(name) ?? []) {
    const le =
      sample.labels.le === "+Inf" ? Infinity : Number(sample.labels.le);
    if (!Number.isFinite(le) && le !== Infinity) continue;
    totals.set(le, (totals.get(le) ?? 0) + sample.value);
  }
  return totals;
}

function counterTotal(metrics, name) {
  const samples = metrics.get(name);
  if (!samples) return 0;
  return samples.reduce(
    (sum, sample) => sum + (Number.isFinite(sample.value) ? sample.value : 0),
    0,
  );
}

function gaugeTotal(metrics, name, labelFilter = () => true) {
  let total = 0;
  let seen = false;
  for (const sample of metrics.get(name) ?? []) {
    if (!labelFilter(sample.labels)) continue;
    if (!Number.isFinite(sample.value)) continue;
    total += sample.value;
    seen = true;
  }
  return seen ? total : null;
}

function gaugeMax(metrics, name) {
  let max = null;
  for (const sample of metrics.get(name) ?? []) {
    if (!Number.isFinite(sample.value)) continue;
    max = max === null ? sample.value : Math.max(max, sample.value);
  }
  return max;
}

function delta(current, previous) {
  if (previous === null || previous === undefined) return 0;
  // A restart resets the counter; the absolute value is then the true count.
  return current >= previous ? current - previous : current;
}

/**
 * Per-interval API series from `vm-metrics-scraper.sh` samples.
 *
 * Samples are grouped by their scrape timestamp. Each pod's counters are
 * differenced against that pod's previous sample, so one pod restarting cannot
 * produce a negative cluster rate. Histogram buckets are summed across pods
 * *before* the quantile is calculated.
 *
 * @param {Array<{ts:string,pod:string,metrics:string}>} samples
 */
export function apiIntervals(samples) {
  const usable = (Array.isArray(samples) ? samples : [])
    .filter((sample) => sample && typeof sample.metrics === "string")
    .map((sample) => ({ ...sample, tsMs: Date.parse(sample.ts) }))
    .filter((sample) => Number.isFinite(sample.tsMs));

  const byTimestamp = new Map();
  for (const sample of usable) {
    const key = sample.tsMs;
    if (!byTimestamp.has(key)) byTimestamp.set(key, []);
    byTimestamp.get(key).push(sample);
  }

  const timestamps = [...byTimestamp.keys()].sort((a, b) => a - b);
  const previousByPod = new Map();
  const intervals = [];

  for (let index = 0; index < timestamps.length; index += 1) {
    const tsMs = timestamps[index];
    const dtSeconds =
      index === 0 ? 0 : Math.max(0, (tsMs - timestamps[index - 1]) / 1000);
    const group = byTimestamp.get(tsMs);
    const bucketDeltas = new Map();

    let requests = 0;
    let errors = 0;
    let cpuSeconds = 0;
    let poolWaiting = 0;
    let poolUsed = 0;
    let poolLimit = 0;
    let eventloopP99Max = 0;
    let rssMaxBytes = 0;
    let pods = 0;

    for (const sample of group) {
      const metrics = parsePromText(sample.metrics);
      const previous = previousByPod.get(sample.pod) ?? null;

      const currentRequests = counterTotal(metrics, "http_requests_total");
      const currentCpu = counterTotal(metrics, "process_cpu_seconds_total");
      const currentError = (metrics.get("http_requests_total") ?? []).reduce(
        (sum, entry) => {
          const status = Number(
            entry.labels.status_code ?? entry.labels.status,
          );
          return Number.isFinite(status) && status >= 500
            ? sum + entry.value
            : sum;
        },
        0,
      );

      requests += delta(currentRequests, previous?.requests);
      cpuSeconds += delta(currentCpu, previous?.cpu);
      errors += delta(currentError, previous?.errors);

      const currentBuckets = bucketMap(
        metrics,
        "http_request_duration_seconds_bucket",
      );
      for (const [le, count] of currentBuckets) {
        const previousCount = previous?.buckets?.get(le) ?? 0;
        const change = count >= previousCount ? count - previousCount : count;
        bucketDeltas.set(le, (bucketDeltas.get(le) ?? 0) + change);
      }

      poolWaiting +=
        gaugeTotal(
          metrics,
          "db_pool_connections",
          (labels) => labels.state === "waiting",
        ) ?? 0;
      const used =
        gaugeTotal(
          metrics,
          "db_pool_connections",
          (labels) => labels.state === "used",
        ) ?? 0;
      poolUsed += used;
      const limit = gaugeMax(metrics, "db_pool_connections_max");
      if (limit !== null) poolLimit += limit;

      const lag = gaugeMax(metrics, "nodejs_eventloop_lag_p99_seconds");
      if (lag !== null) eventloopP99Max = Math.max(eventloopP99Max, lag * 1000);
      const rss = gaugeMax(metrics, "process_resident_memory_bytes");
      if (rss !== null) rssMaxBytes = Math.max(rssMaxBytes, rss);
      pods += 1;

      previousByPod.set(sample.pod, {
        requests: currentRequests,
        cpu: currentCpu,
        errors: currentError,
        buckets: currentBuckets,
      });
    }

    const buckets = [...bucketDeltas.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([le, count]) => ({ le, count }));

    intervals.push({
      ts: new Date(tsMs).toISOString(),
      tsMs,
      dtSeconds,
      pods,
      requests,
      errors,
      rps: dtSeconds > 0 ? requests / dtSeconds : null,
      cpuCores: dtSeconds > 0 ? cpuSeconds / dtSeconds : null,
      p95Ms:
        quantileFromBuckets(buckets, 0.95) === null
          ? null
          : (quantileFromBuckets(buckets, 0.95) ?? 0) * 1000,
      poolWaitingMax: poolWaiting,
      poolUsedMax: poolUsed,
      poolLimitMax: poolLimit > 0 ? poolLimit : null,
      eventloopP99MaxMs: eventloopP99Max,
      rssMaxMb: rssMaxBytes / (1024 * 1024),
      buckets,
    });
  }

  return intervals;
}

function intervalsWithin(intervals, { from, to }) {
  const fromMs = from ? Date.parse(from) : -Infinity;
  const toMs = to ? Date.parse(to) : Infinity;
  return intervals.filter(
    (interval) => interval.tsMs >= fromMs && interval.tsMs <= toMs,
  );
}

/** Sum bucket deltas over a set of intervals (not an average of p95s). */
function bucketsFrom(intervals) {
  const totals = new Map();
  for (const interval of intervals) {
    for (const bucket of interval.buckets ?? []) {
      totals.set(bucket.le, (totals.get(bucket.le) ?? 0) + bucket.count);
    }
  }
  return [...totals.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([le, count]) => ({ le, count }));
}

/**
 * Summarize a set of intervals. `p95Ms` is computed from the summed buckets;
 * `p95MedianMs` is the median of the per-interval p95s and is only there to
 * expose variability, never to be quoted as the run's p95.
 */
export function summarizeIntervals(intervals) {
  const usable = intervals.filter((interval) => interval.dtSeconds > 0);
  if (usable.length === 0) {
    return {
      status: "unavailable",
      detail: "no API metric intervals with a positive duration",
    };
  }

  const rpsValues = usable
    .map((interval) => interval.rps)
    .filter(Number.isFinite);
  const p95Values = usable
    .map((interval) => interval.p95Ms)
    .filter(Number.isFinite);
  const totalRequests = usable.reduce(
    (sum, interval) => sum + interval.requests,
    0,
  );
  const totalSeconds = usable.reduce(
    (sum, interval) => sum + interval.dtSeconds,
    0,
  );
  const meanRps = totalSeconds > 0 ? totalRequests / totalSeconds : null;
  const spread =
    meanRps && meanRps > 0 && rpsValues.length > 0
      ? Math.sqrt(
          rpsValues.reduce((sum, value) => sum + (value - meanRps) ** 2, 0) /
            rpsValues.length,
        ) / meanRps
      : null;

  // Least-squares slope of p95 over elapsed minutes. It describes the trend
  // inside the window; it is not a forecast.
  let trend = null;
  if (p95Values.length >= 3) {
    const xs = usable
      .filter((interval) => Number.isFinite(interval.p95Ms))
      .map((interval) => (interval.tsMs - usable[0].tsMs) / 60000);
    const meanX = mean(xs);
    const meanY = mean(p95Values);
    const numerator = xs.reduce(
      (sum, x, index) => sum + (x - meanX) * (p95Values[index] - meanY),
      0,
    );
    const denominator = xs.reduce((sum, x) => sum + (x - meanX) ** 2, 0);
    trend = denominator > 0 ? numerator / denominator : null;
  }

  const buckets = bucketsFrom(usable);
  return {
    status: "observed",
    intervals: usable.length,
    from: usable[0].ts,
    to: usable[usable.length - 1].ts,
    seconds: totalSeconds,
    requests: totalRequests,
    meanRps,
    minRps: rpsValues.length > 0 ? Math.min(...rpsValues) : null,
    maxRps: rpsValues.length > 0 ? Math.max(...rpsValues) : null,
    rpsCoefficientOfVariation: spread,
    p95Ms:
      quantileFromBuckets(buckets, 0.95) === null
        ? null
        : (quantileFromBuckets(buckets, 0.95) ?? 0) * 1000,
    p95MedianMs: median(p95Values),
    p95TrendPerMinute:
      trend === null
        ? null
        : {
            direction:
              Math.abs(trend) < 1 ? "flat" : trend > 0 ? "rising" : "falling",
            msPerMinute: trend,
          },
    cpuCoresMean: mean(usable.map((interval) => interval.cpuCores)),
    eventloopP99MaxMs: Math.max(
      0,
      ...usable.map((interval) => interval.eventloopP99MaxMs),
    ),
    poolWaitingMax: Math.max(
      0,
      ...usable.map((interval) => interval.poolWaitingMax),
    ),
    poolUsedMax: Math.max(0, ...usable.map((interval) => interval.poolUsedMax)),
    poolLimitMax:
      Math.max(0, ...usable.map((interval) => interval.poolLimitMax ?? 0)) ||
      null,
  };
}

export const DEFAULT_RECOVERY_ENVELOPE = Object.freeze({
  minRpsFraction: 0.8,
  maxP95Multiplier: 2,
  consecutiveWindowSeconds: 60,
  requiredConsecutiveWindows: 3,
});

function windowsOf(intervals, seconds) {
  if (intervals.length === 0) return [];
  const sizeMs = seconds * 1000;
  const start = intervals[0].tsMs;
  const end = intervals[intervals.length - 1].tsMs + 1;
  const windows = [];
  for (let from = start; from < end; from += sizeMs) {
    const members = intervals.filter(
      (interval) => interval.tsMs >= from && interval.tsMs < from + sizeMs,
    );
    if (members.length === 0) continue;
    const summary = summarizeIntervals(members);
    windows.push({ from: new Date(from).toISOString(), ...summary });
  }
  return windows;
}

/**
 * Measure how long the API took to return inside a predeclared envelope after
 * each fault. The envelope is an input, not something tuned after seeing the
 * failure: `faults.json` carries it, falling back to the documented default.
 */
export function analyzeRecovery({
  faults,
  intervals,
  defaultEnvelope,
  runStartedAt = null,
} = {}) {
  const list = Array.isArray(faults?.faults) ? faults.faults : [];
  if (list.length === 0 || intervals.length === 0) {
    return {
      status: "unavailable",
      detail: "no faults.json or no API intervals",
      faults: [],
    };
  }

  const results = list.map((fault) => {
    const envelope = {
      ...DEFAULT_RECOVERY_ENVELOPE,
      ...(isObject(defaultEnvelope) ? defaultEnvelope : {}),
      ...(isObject(fault.envelope) ? fault.envelope : {}),
    };
    const startedAt = fault.startedAt ?? fault.actualStart ?? null;
    const endedAt = fault.endedAt ?? fault.actualEnd ?? null;
    if (!startedAt || !endedAt || secondsBetween(startedAt, endedAt) < 0) {
      return {
        id: fault.id ?? null,
        action: fault.action ?? null,
        status: "inconclusive",
        detail: "fault start/end are missing or invalid",
      };
    }

    const baselineFloor = runStartedAt ?? addSeconds(startedAt, -300);
    const baselineFrom =
      Date.parse(baselineFloor) > Date.parse(addSeconds(startedAt, -300))
        ? baselineFloor
        : addSeconds(startedAt, -300);
    const baselineIntervals = intervals.filter(
      (interval) =>
        interval.tsMs >= Date.parse(baselineFrom) &&
        interval.tsMs < Date.parse(startedAt),
    );
    const baseline = summarizeIntervals(baselineIntervals);
    if (
      baseline.status !== "observed" ||
      !Number.isFinite(baseline.meanRps) ||
      baseline.meanRps <= 0
    ) {
      return {
        id: fault.id ?? null,
        action: fault.action ?? null,
        status: "inconclusive",
        detail:
          "no positive pre-fault baseline in the 5 minutes before the fault",
      };
    }

    const afterFault = intervals.filter(
      (interval) => interval.tsMs >= Date.parse(endedAt),
    );
    const windows = windowsOf(afterFault, envelope.consecutiveWindowSeconds);
    const required = Math.max(
      1,
      Number(envelope.requiredConsecutiveWindows) || 1,
    );
    if (windows.length < required) {
      return {
        id: fault.id ?? null,
        action: fault.action ?? null,
        target: fault.target ?? null,
        startedAt,
        endedAt,
        envelope,
        baseline: {
          from: baselineFrom,
          requests: baseline.requests,
          meanRps: baseline.meanRps,
          p95Ms: baseline.p95Ms,
        },
        status: "inconclusive",
        detail: `only ${windows.length} post-fault window(s); ${required} required before a recovery claim`,
        recoveredAt: null,
        recoveredInSeconds: null,
        windowsEvaluated: windows.length,
      };
    }
    let streak = 0;
    let recoveredAt = null;
    let evaluated = 0;

    for (const window of windows) {
      if (window.status !== "observed") continue;
      evaluated += 1;
      const rpsOk =
        Number.isFinite(window.meanRps) &&
        window.meanRps >= baseline.meanRps * envelope.minRpsFraction;
      const latencyOk =
        !Number.isFinite(baseline.p95Ms) ||
        !Number.isFinite(window.p95Ms) ||
        window.p95Ms <= baseline.p95Ms * envelope.maxP95Multiplier;
      if (rpsOk && latencyOk) {
        streak += 1;
        if (streak >= required) {
          recoveredAt = window.from;
          break;
        }
      } else {
        streak = 0;
      }
    }

    return {
      id: fault.id ?? null,
      action: fault.action ?? null,
      target: fault.target ?? null,
      startedAt,
      endedAt,
      envelope,
      baseline: {
        from: baselineFrom,
        requests: baseline.requests,
        meanRps: baseline.meanRps,
        p95Ms: baseline.p95Ms,
      },
      status: recoveredAt ? "recovered" : "not-recovered",
      recoveredAt,
      recoveredInSeconds: recoveredAt
        ? secondsBetween(endedAt, recoveredAt)
        : null,
      windowsEvaluated: windows.length,
    };
  });

  return {
    status: results.every((result) => result.status === "recovered")
      ? "observed"
      : "attention",
    faults: results,
  };
}

/**
 * Repeat statistics for a confirmation group: median and range, never a
 * fabricated confidence interval. Non-passing repeats are counted, not dropped.
 */
export function repeatStats(runs = []) {
  const usable = runs.filter((run) => isObject(run) && isObject(run.summary));
  if (usable.length === 0) return { status: "unavailable", count: 0 };

  const rps = usable
    .map((run) => run.summary.achieved?.requestsPerSecond)
    .filter(Number.isFinite);
  const p95 = usable
    .map((run) => run.summary.endpoints ?? [])
    .map((endpoints) => {
      const values = endpoints
        .map(
          (endpoint) =>
            endpoint.latencyMs?.p95 ?? endpoint.p95Ms ?? endpoint.p95,
        )
        .filter(Number.isFinite);
      return values.length > 0 ? Math.max(...values) : null;
    })
    .filter(Number.isFinite);
  const statuses = usable.map(
    (run) => run.summary.verdict?.status ?? "unknown",
  );

  return {
    status: "observed",
    count: usable.length,
    passed: statuses.filter((status) => status === "pass").length,
    failed: statuses.filter((status) => status === "fail").length,
    inconclusive: statuses.filter((status) => status === "inconclusive").length,
    requestsPerSecond: {
      median: median(rps),
      min: rps.length > 0 ? Math.min(...rps) : null,
      max: rps.length > 0 ? Math.max(...rps) : null,
    },
    worstEndpointP95Ms: {
      median: median(p95),
      min: p95.length > 0 ? Math.min(...p95) : null,
      max: p95.length > 0 ? Math.max(...p95) : null,
    },
  };
}

/**
 * @param {object} input
 * @param {object} [input.manifest]
 * @param {object} [input.summary]
 * @param {object} [input.phases]
 * @param {Array}  [input.apiSamples]  raw scraper samples
 * @param {object} [input.telemetry]   `telemetry/summary.json`
 * @param {object} [input.faults]
 * @param {object} [input.verification]
 * @param {object} [input.recoveryEnvelope]
 * @param {Date}   [input.now]
 */
export function buildAnalysis({
  manifest = null,
  summary = null,
  phases = null,
  apiSamples = [],
  telemetry = null,
  faults = null,
  verification = null,
  recoveryEnvelope = null,
  now = new Date(),
} = {}) {
  const window = {
    from: manifest?.startedAt ?? null,
    to: manifest?.finishedAt ?? null,
    seconds: secondsBetween(manifest?.startedAt, manifest?.finishedAt),
  };
  const steady = steadyStateWindow({ manifest, phases });
  const runFrom = manifest?.startedAt
    ? Date.parse(manifest.startedAt)
    : -Infinity;
  const runTo = manifest?.finishedAt
    ? Date.parse(manifest.finishedAt)
    : Infinity;
  const intervals = apiIntervals(
    (Array.isArray(apiSamples) ? apiSamples : []).filter((sample) => {
      const ts = Date.parse(sample?.ts);
      return Number.isFinite(ts) && ts >= runFrom && ts <= runTo;
    }),
  );
  const steadyIntervals =
    steady.status === "observed"
      ? intervalsWithin(intervals, { from: steady.from, to: steady.to })
      : [];

  const evidence = {
    apiSeries:
      intervals.length > 0
        ? { status: "observed", intervals: intervals.length }
        : {
            status: "unavailable",
            detail:
              "no per-pod API metrics were attached (telemetry/metrics-*.jsonl)",
          },
    telemetry: telemetry?.sources
      ? {
          status: "observed",
          sources: Object.fromEntries(
            Object.entries(telemetry.sources).map(([name, value]) => [
              name,
              value?.status ?? "unknown",
            ]),
          ),
          missing: telemetry.missing ?? [],
        }
      : {
          status: "unavailable",
          detail: "telemetry/summary.json is absent",
        },
    correctness: verification
      ? { status: verification.ok === true ? "pass" : "fail" }
      : { status: "not-attached" },
    faults: faults
      ? { status: "observed", count: faults.faults?.length ?? 0 }
      : { status: "not-attached" },
  };

  return {
    schemaVersion: ANALYSIS_SCHEMA_VERSION,
    runId: manifest?.runId ?? summary?.run?.runId ?? null,
    generatedAt: now.toISOString(),
    window,
    steadyState: {
      ...steady,
      api: summarizeIntervals(steadyIntervals),
    },
    phases: buildPhaseWindows(phases, {
      startedAt: manifest?.startedAt,
      finishedAt: manifest?.finishedAt,
    }),
    traffic: {
      offeredRatePerSecond: summary?.offered?.ratePerSecond ?? null,
      duration: summary?.offered?.duration ?? null,
      requests: summary?.achieved?.requests ?? null,
      achievedRequestsPerSecond: summary?.achieved?.requestsPerSecond ?? null,
      droppedIterations: summary?.achieved?.droppedIterations ?? null,
    },
    recovery: analyzeRecovery({
      faults,
      intervals,
      defaultEnvelope: recoveryEnvelope,
      runStartedAt: manifest?.startedAt ?? null,
    }),
    evidence,
  };
}

/**
 * Aggregate `matrix.json` directories into repeat evidence. A run without a
 * summary is counted as missing, not excluded.
 */
export function analyzeMatrix(matrix, { runs = [] } = {}) {
  if (!isObject(matrix)) {
    return { schemaVersion: ANALYSIS_SCHEMA_VERSION, status: "unavailable" };
  }
  const groups = new Map();
  for (const run of runs) {
    const rate = run.rate ?? null;
    const key = `${rate}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(run);
  }
  return {
    schemaVersion: ANALYSIS_SCHEMA_VERSION,
    matrixId: matrix.matrixId ?? null,
    target: matrix.target ?? null,
    variant: matrix.variant ?? null,
    lastPassingRate: matrix.lastPassingRate ?? null,
    firstFailingRate: matrix.firstFailingRate ?? null,
    lowerBoundOnly: matrix.lowerBoundOnly === true,
    confirmation: matrix.confirmation ?? null,
    mixedRates: matrix.mixedRates ?? [],
    rates: [...groups.entries()]
      .map(([rate, entries]) => ({
        rate: rate === "null" ? null : Number(rate),
        ...repeatStats(entries),
      }))
      .sort((a, b) => (a.rate ?? -Infinity) - (b.rate ?? -Infinity)),
  };
}
