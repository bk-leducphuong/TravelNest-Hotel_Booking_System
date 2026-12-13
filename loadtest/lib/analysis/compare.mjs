/**
 * Compare normalized run artifacts.
 *
 * The point of this module is to refuse the easy lie: two runs from different
 * workloads, targets or generators are not a scaling comparison, and presenting
 * them as one is how a capacity report becomes wrong. Environment mismatches are
 * blockers unless the caller passes an explicit override, and overrides are
 * reported back so a report can carry the warning.
 *
 * Pure: callers pass parsed `manifest.json` + `summary.json` objects.
 */

const COMPARABLE = [
  { field: 'suite', read: (run) => run.manifest.suite },
  { field: 'profile', read: (run) => run.manifest.profile },
  { field: 'workload mix', read: (run) => run.manifest.workload.mixVersion },
  { field: 'dataset', read: (run) => run.manifest.workload.dataset },
  { field: 'dataset cities', read: (run) => (run.manifest.workload.cities ?? []).join(',') },
  { field: 'target', read: (run) => run.manifest.target.name },
  { field: 'generator', read: (run) => run.manifest.generator.name },
  { field: 'generator CPU set', read: (run) => run.manifest.generator.cpuset ?? null },
  { field: 'API image', read: (run) => run.manifest.deployment.image ?? null },
  { field: 'API runtime images', read: (run) => [...new Set((run.manifest.deployment.podImages ?? []).map((pod) => pod.imageID))].sort() },
  { field: 'worker image', read: (run) => run.manifest.deployment.worker?.image ?? null },
  { field: 'worker runtime images', read: (run) => [...new Set((run.manifest.deployment.worker?.podImages ?? []).map((pod) => pod.imageID))].sort() },
  { field: 'analytics configuration', read: (run) => Object.fromEntries(['api', 'worker'].map((layer) => [layer,
    Object.fromEntries(Object.entries(run.environment?.observed?.[layer]?.env ?? {}).filter(([key]) => key.startsWith('ANALYTICS_')).sort(([a], [b]) => a.localeCompare(b)))
  ])) },
];

const INFORMATIONAL = [
  { field: 'commit', read: (run) => run.manifest.commit.sha, why: 'harness checkout revision changed; deployed application identity is recorded separately' },
  { field: 'k6 image', read: (run) => run.manifest.k6.image, why: 'generator version changed' },
  { field: 'cache policy', read: (run) => run.manifest.workload.cachePolicy, why: 'cache state changed' },
  {
    field: 'variant',
    read: (run) => run.manifest.variant ?? null,
    why: 'deployment variant differs; a capacity comparison must name which shapes produced the rates',
  },
  {
    field: 'deployment',
    read: (run) => JSON.stringify(run.manifest.deployment.resources ?? null),
    why: 'deployment resources changed (expected for a scaling comparison)',
  },
  {
    field: 'stay windows',
    read: (run) => (run.manifest.workload.windows ?? []).map((w) => `${w.checkIn}>${w.checkOut}`).join(','),
    why: 'stay dates differ, so inventory and cache locality differ',
  },
];

function p95Map(summary) {
  const map = {};
  for (const endpoint of summary.endpoints ?? []) {
    const value = endpoint.latencyMs?.p95;
    if (typeof value === 'number') map[endpoint.name] = value;
  }
  return map;
}

/** The rate a capacity run can claim: only a passing run supports a claim. */
function sustainableRate(summary) {
  if (summary.run?.profile !== 'capacity') return null;
  const rate = summary.offered?.ratePerSecond;
  if (typeof rate !== 'number') return null;
  return summary.verdict?.status === 'pass' ? rate : null;
}

export function describeRun({ manifest, summary }) {
  return {
    runId: summary.run?.runId ?? manifest.runId,
    suite: manifest.suite,
    profile: manifest.profile,
    target: manifest.target.name,
    baseUrl: manifest.target.baseUrl,
    commit: manifest.commit.sha,
    image: manifest.k6.image,
    generator: manifest.generator.name,
    dataset: manifest.workload.dataset,
    datasetId: manifest.workload.datasetId,
    cities: manifest.workload.cities,
    windows: manifest.workload.windows,
    offeredRate: summary.offered?.ratePerSecond ?? null,
    duration: summary.offered?.duration ?? manifest.load.duration,
    requests: summary.achieved?.requests ?? 0,
    throughputRps: summary.achieved?.requestsPerSecond ?? null,
    failureRate: summary.achieved?.failureRate ?? null,
    droppedIterations: summary.achieved?.droppedIterations ?? 0,
    checkRate: summary.achieved?.checkRate ?? null,
    p95: p95Map(summary),
    verdict: summary.verdict?.status ?? 'unknown',
    reasons: summary.verdict?.reasons ?? [],
    sustainableRate: sustainableRate(summary),
    startedAt: manifest.startedAt,
  };
}

/**
 * @param {Array<{manifest:object, summary:object}>} entries one or more runs
 * @param {{override?: boolean}} options
 */
export function compareRuns(entries, { override = false } = {}) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new Error('compareRuns: at least one run is required');
  }

  const runs = entries.map(describeRun);
  const blockers = [];
  const warnings = [];
  if (entries.some((entry) => !entry.manifest.deployment?.image || !entry.manifest.deployment?.podImages?.length)) {
    warnings.push({ field: 'application identity', message: 'Some running application image identities were not observed; matching harness commits do not establish application equivalence.' });
  }

  for (const rule of COMPARABLE) {
    const values = runs.map((run, index) => ({
      runId: run.runId,
      index,
      value: rule.read(entries[index]),
    }));
    const unique = new Set(values.map((entry) => JSON.stringify(entry.value ?? null)));
    if (unique.size > 1) {
      blockers.push({
        field: rule.field,
        values,
        message: `${rule.field} differs between runs: ${values
          .map((entry) => `${entry.runId}=${JSON.stringify(entry.value)}`)
          .join(', ')}`,
      });
    }
  }

  for (const rule of INFORMATIONAL) {
    const values = runs.map((run, index) => rule.read(entries[index]));
    if (new Set(values.map((value) => JSON.stringify(value ?? null))).size > 1) {
      warnings.push({
        field: rule.field,
        message: `${rule.why}: ${values.map((value, index) => `${runs[index].runId}=${JSON.stringify(value)}`).join(', ')}`,
      });
    }
  }

  const overridden = blockers.length > 0 && override === true;
  if (overridden) {
    warnings.unshift({
      field: 'comparability',
      message: 'OVERRIDE: runs are not directly comparable; conclusions must carry this caveat',
    });
  }

  // Deltas are only computed once the runs are comparable (or explicitly forced).
  const deltas = [];
  const comparable = blockers.length === 0 || override === true;
  if (comparable) {
    for (let index = 1; index < runs.length; index += 1) {
      const from = runs[index - 1];
      const to = runs[index];
      const endpoints = Object.keys(from.p95).filter((name) => name in to.p95);
      const throughputDeltaPct =
        from.throughputRps && to.throughputRps
          ? ((to.throughputRps - from.throughputRps) / from.throughputRps) * 100
          : null;

      deltas.push({
        from: from.runId,
        to: to.runId,
        throughputDeltaPct: throughputDeltaPct === null ? null : Number(throughputDeltaPct.toFixed(1)),
        offeredRateDeltaPct:
          from.offeredRate && to.offeredRate
            ? Number((((to.offeredRate - from.offeredRate) / from.offeredRate) * 100).toFixed(1))
            : null,
        p95DeltaPct: Object.fromEntries(
          endpoints.map((name) => [
            name,
            Number((((to.p95[name] - from.p95[name]) / from.p95[name]) * 100).toFixed(1)),
          ])
        ),
        failureRateDelta:
          from.failureRate !== null && to.failureRate !== null
            ? Number((to.failureRate - from.failureRate).toFixed(5))
            : null,
      });
    }
  }

  const first = runs[0];
  const last = runs[runs.length - 1];
  const capacity =
    first.sustainableRate && last.sustainableRate
      ? {
          baselineRate: first.sustainableRate,
          candidateRate: last.sustainableRate,
          gain: Number((last.sustainableRate / first.sustainableRate).toFixed(3)),
          note:
            'gain = candidate sustainable rate / baseline sustainable rate; both must have passed their whole interval',
        }
      : null;

  const notes = [];
  if (runs.some((run) => run.verdict !== 'pass')) {
    notes.push('at least one run did not pass; do not present it as a capacity or regression datapoint');
  }
  if (runs.some((run) => run.droppedIterations > 0)) {
    notes.push('at least one run dropped iterations: the generator, not the API, capped the offered rate');
  }
  if (runs.length === 1) {
    notes.push('single run: there is no comparison or variability estimate here');
  }

  return {
    ok: comparable,
    overridden,
    blockers,
    warnings,
    notes,
    runs,
    deltas,
    capacity,
  };
}

/**
 * Bracket the capacity boundary from a set of runs at different rates.
 * Returns the highest passing rate and the lowest failing rate, or null for
 * whichever side was not reached.
 */
export function capacityBoundary(entries) {
  const runs = entries.map(describeRun).filter((run) => run.profile === 'capacity');
  const sorted = [...runs].sort((a, b) => (a.offeredRate ?? 0) - (b.offeredRate ?? 0));

  const passing = sorted.filter((run) => run.verdict === 'pass');
  const failing = sorted.filter((run) => run.verdict === 'fail');

  return {
    runs: sorted,
    lastPassing: passing.length > 0 ? passing[passing.length - 1] : null,
    firstFailing: failing.length > 0 ? failing[0] : null,
    lowerBoundOnly: failing.length === 0,
  };
}

/** Markdown table for a comparison; used by `compare-results.mjs --markdown`. */
export function toMarkdown(report) {
  const lines = [];
  lines.push('| run | target | profile | rate | requests | throughput | failed | verdict |');
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const run of report.runs) {
    lines.push(
      `| ${run.runId} | ${run.target} | ${run.profile} | ${run.offeredRate ?? '-'} | ` +
        `${run.requests} | ${run.throughputRps ?? '-'}/s | ` +
        `${run.failureRate === null ? '-' : `${(run.failureRate * 100).toFixed(2)}%`} | ${run.verdict} |`
    );
  }

  if (report.capacity) {
    lines.push('');
    lines.push(
      `Capacity: ${report.capacity.baselineRate}/s \u2192 ${report.capacity.candidateRate}/s ` +
        `(\u00d7${report.capacity.gain})`
    );
  }

  if (report.blockers.length > 0) {
    lines.push('');
    lines.push(report.ok ? 'Blocking differences (overridden):' : 'NOT COMPARABLE:');
    for (const blocker of report.blockers) lines.push(`- ${blocker.message}`);
  }

  if (report.warnings.length > 0) {
    lines.push('');
    lines.push('Caveats:');
    for (const warning of report.warnings) lines.push(`- ${warning.message}`);
  }

  if (report.notes.length > 0) {
    lines.push('');
    for (const note of report.notes) lines.push(`> ${note}`);
  }

  return `${lines.join('\n')}\n`;
}
