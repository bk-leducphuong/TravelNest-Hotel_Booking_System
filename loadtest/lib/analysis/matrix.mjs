/**
 * `matrix.json` construction for `scripts/run/run-matrix.sh`.
 *
 * The runner writes a TSV log (kind, rate, status, directory, role); this module
 * turns it into the artifact a report reads. Confirmation counts include the
 * discovery sweep, because `candidateRepeats` is a total execution count. Mixed
 * outcomes are named rather than resolved by picking the best run.
 *
 * Pure: the CLI passes parsed values in.
 */

export const MATRIX_SCHEMA_VERSION = 2;

const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function numberOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Parse the runner's five-column TSV. Malformed lines are skipped, not guessed. */
export function parseRunsTsv(text) {
  const runs = [];
  for (const line of String(text).split("\n")) {
    if (line.trim() === "") continue;
    const [kind, rate, status, dir, role] = line.split("\t");
    const parsedRate = numberOrNull(rate);
    if (!kind || parsedRate === null || !status || !dir) continue;
    runs.push({
      kind,
      rate: parsedRate,
      status,
      dir,
      role: role || null,
    });
  }
  return runs;
}

function rateSummary(runs, rate, kindFilter = () => true) {
  if (rate === null) {
    return { rate: null, total: 0, confirmations: 0, passed: 0, failed: 0 };
  }
  const selected = runs.filter(
    (run) => run.kind !== "warmup" && run.rate === rate && kindFilter(run),
  );
  return {
    rate,
    total: selected.length,
    confirmations: selected.filter((run) => run.kind === "confirmation").length,
    passed: selected.filter((run) => run.status === "passed").length,
    failed: selected.filter((run) => run.status === "failed").length,
  };
}

/** Rates that both passed and failed across their executions. */
export function mixedRates(runs) {
  const byRate = new Map();
  for (const run of runs) {
    if (run.kind === "warmup") continue;
    if (!byRate.has(run.rate)) byRate.set(run.rate, new Set());
    byRate.get(run.rate).add(run.status);
  }
  return [...byRate.entries()]
    .filter(([, statuses]) => statuses.size > 1)
    .map(([rate]) => rate)
    .sort((a, b) => a - b);
}

export function buildMatrix({
  matrixId,
  target,
  variant = null,
  startedAt,
  finishedAt,
  experiment,
  runs = [],
  lastPassingRate = null,
  firstFailingRate = null,
  confirmation = {},
}) {
  const confirmationEnabled = confirmation.enabled !== false;
  const passRate = numberOrNull(lastPassingRate);
  const failRate = numberOrNull(firstFailingRate);

  return {
    schemaVersion: MATRIX_SCHEMA_VERSION,
    matrixId,
    target,
    variant: variant || null,
    startedAt,
    finishedAt,
    experiment: isObject(experiment) ? experiment : null,
    runs,
    lastPassingRate: passRate,
    firstFailingRate: failRate,
    lowerBoundOnly: failRate === null,
    confirmation: !confirmationEnabled
      ? { enabled: false }
      : {
          enabled: true,
          confirmFailing: confirmation.confirmFailing === true,
          interleave: confirmation.interleave === true,
          passing: rateSummary(runs, passRate),
          failing: rateSummary(runs, failRate),
        },
    mixedRates: mixedRates(runs),
  };
}
