/**
 * Deterministic fault selection for the provider simulator.
 *
 * A scenario file declares a default and optional per-operation sequences or
 * metadata hints. Every choice is recorded in the journal, so "the refund timed
 * out" is an input the report can point at, not an unexplained flake.
 */

export const FAULTS = Object.freeze([
  "success",
  "decline",
  "throttle",
  "slow",
  "fail-before-accept",
  "accept-lost-response",
  "accept-then-error",
]);

const KNOWN = new Set(FAULTS);

function confidence(value) {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/**
 * @param {object} scenarioConfig parsed scenario file
 * @param {object} operationConfig one operation's config
 * @param {object} input {hint, operation, store}
 */
export function selectScenario({
  scenario = {},
  operationConfig = {},
  hint = null,
  operation = "generic",
  store = null,
} = {}) {
  const byScenario =
    operationConfig.byScenario && typeof operationConfig.byScenario === "object"
      ? operationConfig.byScenario
      : {};
  const hintValue = confidence(hint);
  let fault = null;
  let source = null;

  if (hintValue && byScenario[hintValue]) {
    fault = byScenario[hintValue];
    source = `byScenario:${hintValue}`;
  } else if (hintValue && KNOWN.has(hintValue)) {
    fault = hintValue;
    source = "hint";
  }

  if (
    !fault &&
    Array.isArray(operationConfig.sequence) &&
    operationConfig.sequence.length > 0
  ) {
    const valid = operationConfig.sequence.filter((value) => KNOWN.has(value));
    if (valid.length > 0) {
      const index = store ? store.nextSequence(`scenario:${operation}`) : 0;
      fault = valid[index % valid.length];
      source = `sequence:${index % valid.length}`;
    }
  }

  if (!fault) {
    const fallback =
      confidence(operationConfig.default) ?? confidence(scenario.default);
    fault = KNOWN.has(fallback) ? fallback : "success";
    source = source ?? "default";
  }

  return {
    fault,
    source,
    hint: hintValue,
    slowMs: Number.isFinite(scenario.slowMs) ? scenario.slowMs : 750,
    throttleRetryAfterSeconds: Number.isFinite(
      scenario.throttleRetryAfterSeconds,
    )
      ? scenario.throttleRetryAfterSeconds
      : 1,
  };
}

/** Normalize only the documented webhook section; unknown keys are ignored. */
export function webhookConfig(scenario = {}) {
  const input = scenario.webhooks ?? {};
  return {
    url: confidence(input.url) ?? null,
    secret: confidence(input.secret) ?? null,
    duplicate: Number.isInteger(input.duplicate)
      ? Math.max(0, input.duplicate)
      : 0,
    delayMs: Number.isFinite(input.delayMs) ? Math.max(0, input.delayMs) : 0,
    // Lab-only: never accept a non-http webhook target.
    enabled: input.enabled !== false && Boolean(confidence(input.url)),
  };
}
