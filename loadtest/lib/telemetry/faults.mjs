/**
 * `faults.json` — the explicit lab actions performed during a run.
 *
 * A fault is never a side effect of a load profile. This artifact records what
 * was requested, the exact target, when it actually started and ended, and what
 * happened, so recovery timing can be tied to evidence instead of a story told
 * afterwards.
 *
 * Pure: the CLI performs/witnesses the action and passes values in.
 */

export const FAULTS_SCHEMA_VERSION = 1;

const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const isTimestamp = (value) =>
  typeof value === "string" && Number.isFinite(Date.parse(value));

function slug(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

export function emptyFaults(runId = null, now = new Date()) {
  return {
    schemaVersion: FAULTS_SCHEMA_VERSION,
    runId,
    createdAt: now.toISOString(),
    faults: [],
  };
}

/**
 * Start a fault record. The id is derived from the action and start time so a
 * later `end` can address it without carrying state in memory.
 */
export function startFault(
  record,
  {
    action,
    target,
    expectedImpact = null,
    envelope = null,
    requestedAt = new Date(),
  } = {},
) {
  const faults = Array.isArray(record?.faults) ? [...record.faults] : [];
  const fault = {
    id: `${slug(action) || "fault"}-${requestedAt.getTime()}`,
    action: typeof action === "string" ? action : "unknown",
    target: typeof target === "string" ? target : null,
    requestedAt: requestedAt.toISOString(),
    startedAt: requestedAt.toISOString(),
    endedAt: null,
    expectedImpact: typeof expectedImpact === "string" ? expectedImpact : null,
    outcome: "pending",
    detail: null,
    envelope: isObject(envelope) ? envelope : null,
  };
  faults.push(fault);
  return {
    ...(isObject(record) ? record : emptyFaults(null, requestedAt)),
    schemaVersion: FAULTS_SCHEMA_VERSION,
    faults,
  };
}

/** Close a pending fault with the observed outcome. */
export function finishFault(
  record,
  { id, endedAt = new Date(), outcome = "observed", detail = null } = {},
) {
  if (!isObject(record) || !Array.isArray(record.faults)) {
    throw new Error("finishFault: faults record is missing");
  }
  const index = record.faults.findIndex((fault) => fault.id === id);
  if (index === -1) throw new Error(`finishFault: unknown fault id "${id}"`);
  const faults = [...record.faults];
  faults[index] = {
    ...faults[index],
    endedAt: endedAt.toISOString(),
    outcome,
    detail: typeof detail === "string" ? detail : null,
  };
  return { ...record, faults };
}

export function validateFaults(record) {
  const errors = [];
  if (!isObject(record)) {
    return { ok: false, errors: ["faults.json must be an object"] };
  }
  if (record.schemaVersion !== FAULTS_SCHEMA_VERSION) {
    errors.push(`schemaVersion must be ${FAULTS_SCHEMA_VERSION}`);
  }
  if (!Array.isArray(record.faults)) {
    errors.push("faults must be an array");
    return { ok: false, errors };
  }
  record.faults.forEach((fault, index) => {
    if (!isObject(fault)) {
      errors.push(`faults[${index}] must be an object`);
      return;
    }
    for (const field of ["id", "action"]) {
      if (typeof fault[field] !== "string" || fault[field].trim() === "") {
        errors.push(`faults[${index}].${field} is required`);
      }
    }
    if (!isTimestamp(fault.startedAt)) {
      errors.push(`faults[${index}].startedAt must be an ISO timestamp`);
    }
    if (fault.endedAt !== null && !isTimestamp(fault.endedAt)) {
      errors.push(`faults[${index}].endedAt must be an ISO timestamp or null`);
    }
    if (
      isTimestamp(fault.startedAt) &&
      isTimestamp(fault.endedAt) &&
      Date.parse(fault.endedAt) < Date.parse(fault.startedAt)
    ) {
      errors.push(`faults[${index}].endedAt is before startedAt`);
    }
    if (typeof fault.outcome !== "string") {
      errors.push(`faults[${index}].outcome must be a string`);
    }
  });
  return { ok: errors.length === 0, errors };
}

export function pendingFaults(record) {
  return (record?.faults ?? []).filter((fault) => fault.outcome === "pending");
}
