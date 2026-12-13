/**
 * Normalize a k6 end-of-test summary into the versioned artifact contract.
 *
 * Imported twice:
 *   - by k6 (`k6/lib/summary.js`) inside `handleSummary`, which writes
 *     `<run>/summary.json` and the console table;
 *   - by Node (`scripts/analysis/compare-results.mjs`, tests) to compare runs.
 *
 * Pure: no `k6` import, no filesystem access. The raw k6 data is embedded
 * verbatim under `raw` so a threshold can be re-derived later without re-running
 * the test.
 */

import { BROWSING_MIX, BROWSING_MIX_VERSION, BROWSING_ENDPOINTS } from '../mix.mjs';

export const SUMMARY_SCHEMA_VERSION = 1;

const DURATION_TAG = /^http_req_duration\{name:(.+)\}$/;

function finite(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function round(value, digits = 1) {
  if (value === null) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/** `http_req_duration{name:X}` sub-metrics, in a stable (declared-first) order. */
function endpointNames(metrics, preferred) {
  const discovered = Object.keys(metrics)
    .map((key) => DURATION_TAG.exec(key)?.[1])
    .filter(Boolean);

  const ordered = [];
  for (const name of preferred ?? []) {
    if (discovered.includes(name)) ordered.push(name);
  }
  for (const name of discovered.sort()) {
    if (!ordered.includes(name)) ordered.push(name);
  }
  return ordered;
}

/** Per-check pass/fail from `data.root_group.checks`, keyed by check name. */
function checkIndex(rootGroup) {
  const index = {};
  const walk = (group) => {
    for (const check of group?.checks ?? []) {
      index[check.name] = { passes: check.passes ?? 0, fails: check.fails ?? 0 };
    }
    for (const child of group?.groups ?? []) walk(child);
  };
  walk(rootGroup);
  return index;
}

function thresholdResults(metrics) {
  const results = [];
  for (const [metric, value] of Object.entries(metrics)) {
    for (const [expression, result] of Object.entries(value?.thresholds ?? {})) {
      results.push({ metric, expression, ok: result?.ok === true });
    }
  }
  return results;
}

/**
 * The verdict is deliberately stricter than "k6 exited 0":
 *   - any failing threshold, throttle or explicit invariant is a `fail`;
 *   - a dropped-iteration shortfall or a too-small sample is `inconclusive`,
 *     because neither proves the API met the criteria.
 */
function verdictFor({ thresholds, throttled, droppedIterations, requests, minSamples }) {
  const reasons = [];

  const failed = thresholds.filter((threshold) => !threshold.ok);
  const hardFailures = failed.filter((threshold) => threshold.metric !== 'dropped_iterations');

  for (const threshold of hardFailures) {
    reasons.push({
      code: 'threshold-failed',
      message: `${threshold.metric} ${threshold.expression} failed`,
    });
  }
  if (throttled > 0) {
    reasons.push({
      code: 'throttled',
      message: `${throttled} request(s) were throttled (HTTP 429); the run measured the rate limiter`,
    });
  }

  if (reasons.length > 0) return { status: 'fail', reasons };

  if (droppedIterations > 0) {
    reasons.push({
      code: 'dropped-iterations',
      message:
        `${droppedIterations} iteration(s) could not be started at the requested rate; ` +
        'the offered load was not sustained, so this is not a capacity result',
    });
  }
  if (minSamples && requests < minSamples) {
    reasons.push({
      code: 'low-sample',
      message: `only ${requests} requests (minimum ${minSamples}); percentiles are not reliable`,
    });
  }

  if (reasons.length > 0) return { status: 'inconclusive', reasons };
  return { status: 'pass', reasons };
}

/**
 * Map of k6 counter names to the business-outcome keys a report reads.
 * Counters absent from a run stay 0.
 */
export const BUSINESS_METRICS = Object.freeze({
  accepted: 'business_accepted',
  soldOut: 'business_sold_out',
  inProgress: 'business_in_progress',
  replay: 'business_replay',
  conflict: 'business_conflict',
  unexpected: 'contention_unexpected',
});

export function businessOutcomes(metrics) {
  const outcomes = {};
  for (const [key, metricName] of Object.entries(BUSINESS_METRICS)) {
    outcomes[key] = finite(metrics[metricName]?.values?.count) ?? 0;
  }

  // Concurrency window: the spread between the first and last attempt. k6 is not
  // a distributed barrier, so the report has to say how tight the start was.
  const attempt = metrics.contention_attempt_ms?.values;
  outcomes.attemptWindowMs =
    attempt && Number.isFinite(attempt.min) && Number.isFinite(attempt.max)
      ? Math.round(attempt.max - attempt.min)
      : null;

  return outcomes;
}

/**
 * @param {object} data     k6 `handleSummary(data)`
 * @param {object} meta     run metadata from the resolved experiment config
 */
export function normalizeSummary(data, meta = {}) {
  const metrics = data?.metrics ?? {};
  const rootChecks = checkIndex(data?.root_group);

  const requests = finite(metrics.http_reqs?.values?.count) ?? 0;
  const failedRate = finite(metrics.http_req_failed?.values?.rate) ?? 0;
  const checksRate = finite(metrics.checks?.values?.rate) ?? null;
  const throttled = finite(metrics.rate_limited?.values?.count) ?? 0;
  const droppedIterations = finite(metrics.dropped_iterations?.values?.count) ?? 0;
  const iterations = finite(metrics.iterations?.values?.count) ?? 0;
  const runDurationMs = finite(data?.state?.testRunDurationMs) ?? null;

  const preferred = meta.endpoints ?? (meta.suite === 'read' ? BROWSING_ENDPOINTS : undefined);
  const names = endpointNames(metrics, preferred);

  const endpoints = names.map((name) => {
    const values = metrics[`http_req_duration{name:${name}}`]?.values ?? null;
    const samples = finite(metrics[`http_reqs{name:${name}}`]?.values?.count);
    const ok = rootChecks[`${name}: 200`] ?? null;
    const envelope = rootChecks[`${name}: success envelope`] ?? null;

    return {
      name,
      sharePct: BROWSING_MIX[name] ?? null,
      samples,
      latencyMs: values
        ? {
            avg: round(finite(values.avg)),
            min: round(finite(values.min)),
            p50: round(finite(values.med)),
            p90: round(finite(values['p(90)'])),
            p95: round(finite(values['p(95)'])),
            p99: round(finite(values['p(99)'])),
            max: round(finite(values.max)),
          }
        : null,
      checks: {
        status: ok ? { passes: ok.passes, fails: ok.fails } : null,
        envelope: envelope ? { passes: envelope.passes, fails: envelope.fails } : null,
      },
    };
  });

  const thresholds = thresholdResults(metrics);
  const verdict = verdictFor({
    thresholds,
    throttled,
    droppedIterations,
    requests,
    minSamples: meta.minSamples ?? null,
  });

  const durationSeconds = runDurationMs === null ? null : round(runDurationMs / 1000, 2);
  const expectedIterations =
    !meta.load?.ramping && meta.load?.rate && durationSeconds
      ? Math.round(meta.load.rate * durationSeconds)
      : null;

  return {
    schemaVersion: SUMMARY_SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    run: {
      runId: meta.runId ?? null,
      suite: meta.suite ?? null,
      profile: meta.profile ?? null,
      target: meta.target ?? null,
      dataset: meta.dataset ?? null,
      workloadMixVersion: BROWSING_MIX_VERSION,
      acceptancePolicyVersion: meta.acceptancePolicyVersion ?? null,
      startedAt: meta.startedAt ?? null,
    },
    offered: {
      ratePerSecond: meta.load?.rate ?? null,
      peakRatePerSecond: meta.load?.peakRate ?? null,
      timeUnit: meta.load?.timeUnit ?? null,
      duration: meta.load?.duration ?? null,
      peakVus: meta.load?.vus ?? null,
    },
    achieved: {
      requests,
      requestsPerSecond: durationSeconds ? round(requests / durationSeconds, 3) : null,
      iterations,
      expectedIterations,
      droppedIterations,
      runDurationSeconds: durationSeconds,
      failureRate: round(failedRate, 5),
      checkRate: round(checksRate, 5),
      throttled,
    },
    endpoints,
    business: meta.businessMetrics ? businessOutcomes(metrics) : null,
    thresholds,
    verdict,
    raw: data,
  };
}

function pad(value, width) {
  return String(value).padStart(width);
}

function decision(artifact) {
  const label = { pass: 'PASS', fail: 'FAIL', inconclusive: 'INCONCLUSIVE' }[artifact.verdict.status];
  return label ?? String(artifact.verdict.status).toUpperCase();
}

/** Human-readable console table. Keeps the shape people already recognize. */
export function formatSummaryConsole(artifact) {
  const { achieved, endpoints, thresholds, run } = artifact;
  const ms = (value) => (value === null || value === undefined ? '-' : `${Math.round(value)}ms`);
  const lines = [];

  lines.push('');
  lines.push(`TravelNest ${run.suite ?? 'load'} test — ${run.profile ?? 'unknown profile'}`);
  lines.push('─────────────────────────────────────────────');
  if (run.runId) lines.push(`run id       ${run.runId}`);
  if (run.target) lines.push(`target       ${run.target}`);
  lines.push(`requests     ${achieved.requests}${achieved.requestsPerSecond === null ? '' : ` (${achieved.requestsPerSecond.toFixed(1)}/s)`}`);
  if (artifact.run.suite === 'contention' && artifact.business) {
    lines.push(
      `failed       ${((achieved.failureRate ?? 0) * 100).toFixed(2)}% (includes documented ` +
        'sold-out / duplicate / busy responses)'
    );
  } else {
    lines.push(`failed       ${((achieved.failureRate ?? 0) * 100).toFixed(2)}%`);
  }
  if (achieved.droppedIterations > 0) {
    lines.push(`dropped      ${achieved.droppedIterations} iteration(s)`);
  }
  if (achieved.throttled > 0) lines.push(`rate limited ${achieved.throttled} x HTTP 429`);
  lines.push('');

  const showShare = endpoints.some((endpoint) => endpoint.sharePct !== null);
  lines.push(
    `${'endpoint'.padEnd(24)} ${showShare ? 'share' : 'count'}      p50      p95      p99      max`
  );
  for (const endpoint of endpoints) {
    const bucket = showShare
      ? `${pad(`${endpoint.sharePct}%`, 5)}`
      : `${pad(endpoint.samples ?? '-', 5)}`;
    if (!endpoint.latencyMs) {
      lines.push(`${endpoint.name.padEnd(24)} ${bucket}  (no samples)`);
      continue;
    }
    lines.push(
      `${endpoint.name.padEnd(24)} ${bucket}  ` +
        `${ms(endpoint.latencyMs.p50).padStart(8)} ${ms(endpoint.latencyMs.p95).padStart(8)} ` +
        `${ms(endpoint.latencyMs.p99).padStart(8)} ${ms(endpoint.latencyMs.max).padStart(8)}`
    );
  }

  lines.push('');
  lines.push('thresholds');
  for (const threshold of thresholds) {
    lines.push(`  ${threshold.ok ? 'PASS' : 'FAIL'}  ${threshold.metric} ${threshold.expression}`);
  }

  lines.push('');
  lines.push(`verdict      ${decision(artifact)}`);
  for (const reason of artifact.verdict.reasons) {
    lines.push(`  - ${reason.message}`);
  }

  if (artifact.business) {
    const outcomes = Object.entries(artifact.business)
      .map(([key, count]) => `${key}=${count}`)
      .join(' ');
    lines.push(`business     ${outcomes}`);
  }

  if (artifact.verdict.status === 'fail' && (achieved.throttled ?? 0) > 0) {
    lines.push('');
    lines.push('The run was throttled; treat the latency numbers as invalid.');
  }

  lines.push('');
  return `${lines.join('\n')}\n`;
}
