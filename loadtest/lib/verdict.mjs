/**
 * Separated verdicts for one run.
 *
 * k6's pass/fail answers only "did the HTTP criteria hold". A report also has
 * to say whether the run was **valid** (the deployment matched what was
 * declared), whether the **business invariants** held, and whether the
 * **diagnostic evidence** is strong enough to explain the result. Collapsing
 * those into one boolean is how a fast run with broken inventory, or a clean
 * run with no telemetry, gets reported as a success.
 *
 * Policy (from the program plan, §5.3):
 *   - any correctness failure is a failure, even if requests were fast;
 *   - missing required reconciliation is inconclusive, never a pass;
 *   - dropped iterations make the offered-rate claim inconclusive (the
 *     normalized summary already encodes this);
 *   - declared/observed environment mismatches invalidate the run;
 *   - missing diagnostic telemetry can leave performance assessable, but the
 *     bottleneck explanation is then unverified - reported as a caveat, not a
 *     failure.
 *
 * Pure: the CLI reads artifacts and passes plain objects in.
 */

export const VERDICT_SCHEMA_VERSION = 1;
export const VERDICT_POLICY_VERSION = 1;

export const DIMENSION_NAMES = Object.freeze([
  "performance",
  "correctness",
  "environment",
  "evidence",
]);

export const DIMENSION_STATUSES = Object.freeze([
  "pass",
  "fail",
  "inconclusive",
  "not-applicable",
]);

const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function dimension(status, reasons = []) {
  return {
    status: DIMENSION_STATUSES.includes(status) ? status : "inconclusive",
    reasons: reasons.filter(
      (reason) => typeof reason === "string" && reason.trim() !== "",
    ),
  };
}

function normalizeDimension(name, value) {
  if (!isObject(value) || !DIMENSION_STATUSES.includes(value.status)) {
    return dimension("inconclusive", ["dimension was not evaluated"]);
  }
  return dimension(
    value.status,
    Array.isArray(value.reasons) ? value.reasons : [],
  );
}

/** Performance comes straight from the normalized k6 summary's own verdict. */
export function performanceFromSummary(summary) {
  if (!isObject(summary) || !isObject(summary.verdict)) {
    return dimension("inconclusive", [
      "no summary.json verdict; performance was not evaluated",
    ]);
  }
  const status = summary.verdict.status;
  const reasons = (summary.verdict.reasons ?? [])
    .map((reason) => (typeof reason === "string" ? reason : reason?.message))
    .filter((reason) => typeof reason === "string");
  return dimension(status, reasons);
}

/**
 * Environment: the run is valid only when the capture is complete and every
 * declared factor matches the observed deployment.
 */
export function environmentFromRecord(record, validate) {
  if (!isObject(record)) {
    return dimension("inconclusive", [
      "environment.json was not captured; settings are unverified",
    ]);
  }
  if (typeof validate === "function") {
    const validation = validate(record);
    if (!validation.ok) {
      return dimension("inconclusive", [
        `environment.json is invalid: ${validation.errors.join("; ")}`,
      ]);
    }
  }

  const mismatches = (record.differences ?? []).filter(
    (entry) => entry.matches === false,
  );
  if (mismatches.length > 0) {
    return dimension(
      "fail",
      mismatches.map(
        (entry) =>
          `declared ${entry.field}=${entry.declared}, observed ${entry.observed ?? "null"}`,
      ),
    );
  }

  if (record.status === "unavailable") {
    const details = Object.values(record.sources ?? {})
      .filter((source) => source.status === "unavailable")
      .map((source) => source.detail)
      .filter(Boolean);
    return dimension(
      "inconclusive",
      details.length > 0 ? details : ["environment could not be observed"],
    );
  }
  if (record.status === "partial") {
    const missing = Object.entries(record.sources ?? {})
      .filter(([, source]) => source.status !== "observed")
      .map(([name]) => name);
    missing.push(...Object.entries(record.observed ?? {}).filter(([, layer]) => layer.status !== 'observed').map(([name]) => name));
    return dimension("inconclusive", [
      `environment capture is partial; missing: ${[...new Set(missing)].join(", ")}`,
    ]);
  }

  return dimension("pass");
}

/** Correctness comes from the read-only verifier, when the suite has one. */
export function correctnessFromVerification(
  verification,
  { required = false } = {},
) {
  if (!isObject(verification)) {
    return required
      ? dimension("inconclusive", [
          "this suite requires verification.json, but it is missing; correctness is unresolved",
        ])
      : dimension("not-applicable", [
          "no correctness verification was produced for this suite",
        ]);
  }
  if (typeof verification.ok !== "boolean") {
    return dimension("inconclusive", [
      "verification.json has no boolean ok; invariants are unresolved",
    ]);
  }
  if (verification.ok) return dimension("pass");

  const failed = (verification.checks ?? [])
    .filter((check) => check && check.ok === false)
    .map((check) => `${check.id ?? "check"}: ${check.message ?? "failed"}`);
  return dimension(
    "fail",
    failed.length > 0 ? failed : ["verification reported ok=false"],
  );
}

/**
 * Evidence: can the bottleneck be explained? For the read suite that needs API
 * and MySQL telemetry at minimum; missing layers are named rather than treated
 * as zero.
 */
export function evidenceFromEnvironment(
  record,
  { requiredLayers = ["api", "mysql"] } = {},
) {
  if (!isObject(record) || !isObject(record.telemetry)) {
    return dimension("inconclusive", ["no telemetry status recorded"]);
  }
  const missing = requiredLayers.filter(
    (layer) => record.telemetry[layer] !== "observed",
  );
  if (missing.length > 0) {
    return dimension("inconclusive", [
      `telemetry not observed: ${missing.join(", ")}; the bottleneck explanation is unverified`,
    ]);
  }
  return dimension("pass");
}

/**
 * Evidence from both signals: the API status recorded in environment.json and
 * the per-source statuses in telemetry/summary.json. Required layers differ by
 * suite; a missing one is named, never assumed.
 */
export function evidenceFromSignals(
  { environment, telemetry } = {},
  { requiredSources = ["api", "mysql"] } = {},
) {
  const statuses = {};
  for (const [name, status] of Object.entries(environment?.telemetry ?? {})) {
    statuses[name] = status;
  }
  for (const [name, value] of Object.entries(telemetry?.sources ?? {})) {
    statuses[name] = value?.status;
  }

  if (Object.keys(statuses).length === 0) {
    return dimension("inconclusive", ["no telemetry status recorded"]);
  }

  const missing = requiredSources.filter(
    (name) => statuses[name] !== "observed",
  );
  if (missing.length > 0) {
    return dimension("inconclusive", [
      `telemetry not observed: ${missing.join(", ")}; the bottleneck explanation is unverified`,
    ]);
  }
  return dimension("pass");
}

/**
 * Combine the four dimensions.
 *
 * Precedence among the deciding dimensions (performance, correctness,
 * environment): fail > inconclusive > pass; `not-applicable` never decides.
 * `evidence` is advisory: missing telemetry cannot make a fast, correct run
 * fail, but it must appear as a caveat so the number is not presented as an
 * explained one.
 */
export function buildVerdict({
  runId = null,
  dimensions = {},
  now = new Date(),
} = {}) {
  const normalized = {};
  for (const name of DIMENSION_NAMES) {
    normalized[name] = normalizeDimension(name, dimensions[name]);
  }

  const decidingDimensions = ["performance", "correctness", "environment"];
  const failing = decidingDimensions.filter(
    (name) => normalized[name].status === "fail",
  );
  const inconclusive = decidingDimensions.filter(
    (name) => normalized[name].status === "inconclusive",
  );

  let status = "pass";
  let deciding = [];
  if (failing.length > 0) {
    status = "fail";
    deciding = failing;
  } else if (inconclusive.length > 0) {
    status = "inconclusive";
    deciding = inconclusive;
  }

  const reasons =
    status === "pass"
      ? []
      : deciding.flatMap((name) =>
          normalized[name].reasons.length > 0
            ? normalized[name].reasons.map((reason) => `${name}: ${reason}`)
            : [`${name}: ${normalized[name].status}`],
        );

  const caveats = [];
  if (normalized.evidence.status !== "pass") {
    caveats.push(
      "performance is assessable, but the bottleneck explanation is unverified " +
        `(evidence: ${normalized.evidence.status})`,
    );
  }
  if (status === "pass" && normalized.correctness.status === "not-applicable") {
    caveats.push("no correctness verification covered this run");
  }

  return {
    schemaVersion: VERDICT_SCHEMA_VERSION,
    policyVersion: VERDICT_POLICY_VERSION,
    runId,
    generatedAt: now.toISOString(),
    dimensions: normalized,
    overall: { status, reasons },
    caveats,
  };
}
