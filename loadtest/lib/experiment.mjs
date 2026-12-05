/**
 * Experiment definitions: a JSON description of a rate matrix.
 *
 * JSON (not YAML) so Node can parse it without adding a dependency. Validation
 * happens before any VM is created or any request is sent, and the runner uses
 * the normalized result rather than re-reading the file.
 */

export const EXPERIMENT_SCHEMA_VERSION = 1;

const DURATION_RE = /^(\d+[smh])+$/;

function isPositiveNumber(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function durationSeconds(value) {
  const parts = String(value).match(/\d+[smh]/g) ?? [];
  const factors = { s: 1, m: 60, h: 3600 };
  return parts.reduce(
    (total, part) =>
      total + Number(part.slice(0, -1)) * factors[part.slice(-1)],
    0,
  );
}

/**
 * @returns {{ ok: boolean, errors: Array<{code:string,message:string}>, experiment: object|null }}
 */
export function validateExperiment(value) {
  const errors = [];
  const bad = (message) => errors.push({ code: "invalid-experiment", message });

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {
      ok: false,
      errors: [
        {
          code: "invalid-experiment",
          message: "experiment must be a JSON object",
        },
      ],
      experiment: null,
    };
  }

  if (value.schemaVersion !== EXPERIMENT_SCHEMA_VERSION) {
    bad(`schemaVersion must be ${EXPERIMENT_SCHEMA_VERSION}`);
  }
  if (typeof value.name !== "string" || value.name.trim() === "") {
    bad("name is required");
  }
  if (value.suite !== "read")
    bad(
      'suite must be "read" (only the browsing workload has a capacity profile)',
    );
  if (value.profile !== "capacity") bad('profile must be "capacity"');
  if (!["local", "staging", "prod"].includes(value.target)) {
    bad("target must be local, staging or prod");
  }

  const rates = Array.isArray(value.rates) ? value.rates : [];
  if (rates.length === 0) bad("rates must be a non-empty array of numbers");
  for (const rate of rates) {
    if (!isPositiveNumber(rate))
      bad(`rate ${JSON.stringify(rate)} must be a positive number`);
  }
  const sortedRates = [...rates].filter(isPositiveNumber).sort((a, b) => a - b);

  const measurement = value.measurement ?? {};
  if (!DURATION_RE.test(String(measurement.duration ?? ""))) {
    bad("measurement.duration must look like 10m or 2h");
  }
  const timeUnit = measurement.timeUnit ?? "1s";
  if (!/^\d+(ms|s|m|h)$/.test(String(timeUnit))) {
    bad("measurement.timeUnit must look like 1s or 1m");
  }

  const warmup = value.warmup ?? { enabled: false };
  if (typeof warmup.enabled !== "boolean")
    bad("warmup.enabled must be true or false");
  if (warmup.enabled) {
    if (!isPositiveNumber(warmup.rate))
      bad("warmup.rate must be a positive number");
    if (!DURATION_RE.test(String(warmup.duration ?? "")))
      bad("warmup.duration must look like 2m");
  }

  const candidateRepeats = value.candidateRepeats ?? 1;
  if (
    !Number.isInteger(candidateRepeats) ||
    candidateRepeats < 1 ||
    candidateRepeats > 10
  ) {
    bad("candidateRepeats must be an integer between 1 and 10");
  }

  const workload = value.workload ?? {};
  if (workload.dataset && !["fixed", "diverse"].includes(workload.dataset)) {
    bad("workload.dataset must be fixed or diverse");
  }

  if (errors.length > 0) return { ok: false, errors, experiment: null };

  return {
    ok: true,
    errors: [],
    experiment: {
      schemaVersion: EXPERIMENT_SCHEMA_VERSION,
      name: value.name.trim(),
      suite: "read",
      profile: "capacity",
      target: value.target,
      rates: sortedRates,
      measurement: {
        duration: measurement.duration,
        timeUnit,
        seconds: durationSeconds(measurement.duration),
      },
      warmup: warmup.enabled
        ? {
            enabled: true,
            rate: warmup.rate,
            duration: warmup.duration,
            seconds: durationSeconds(warmup.duration),
          }
        : { enabled: false },
      candidateRepeats,
      stopOnFailure: value.stopOnFailure !== false,
      workload: {
        city: typeof workload.city === "string" ? workload.city : undefined,
        dataset: workload.dataset ?? "fixed",
      },
      notes: typeof value.notes === "string" ? value.notes : null,
    },
  };
}

/**
 * Planned runs for a matrix: **one** warm-up (when enabled) followed by one run
 * per rate, matching what `run-matrix.sh` executes.
 *
 * `candidateRepeats` is the total number of measured executions at the last
 * passing rate (3 = boundary run + two repeats), not extra repeats. The repeats
 * cannot be planned from the definition alone because they depend on which rate
 * passed, so they are deliberately absent here; the runner adds them after it
 * sees the results.
 */
export function plannedRuns(experiment) {
  const runs = [];

  if (experiment.warmup.enabled) {
    runs.push({
      kind: "warmup",
      rate: experiment.warmup.rate,
      duration: experiment.warmup.duration,
      label: `warmup-r${experiment.warmup.rate}`,
    });
  }

  for (const rate of experiment.rates) {
    runs.push({
      kind: "measurement",
      rate,
      duration: experiment.measurement.duration,
      label: `r${rate}`,
    });
  }

  return runs;
}
