/**
 * `environment.json` — what the run actually observed, as opposed to what it
 * intended.
 *
 * The capacity reports can only explain a result if the observed deployment
 * (replicas, limits, probes, database settings, generator allocation) is
 * recorded next to it, together with an explicit status for every source that
 * could **not** be read. Missing telemetry must never look like zero usage, so
 * every source is `observed` or `unavailable`, and the record carries the reason.
 *
 * Pure: the CLI (`scripts/telemetry/capture-environment.mjs`) talks to the cluster and
 * passes plain JSON in, which keeps the mapping and the comparisons testable.
 */

export const ENVIRONMENT_SCHEMA_VERSION = 1;

export const SOURCE_STATUSES = Object.freeze(["observed", "unavailable"]);
export const RECORD_STATUSES = Object.freeze([
  "complete",
  "partial",
  "unavailable",
]);
export const TELEMETRY_STATUSES = Object.freeze([
  "observed",
  "unavailable",
  "unknown",
]);

const SECRET_KEY =
  /(secret|token|password|passwd|credential|api[_-]?key|private[_-]?key)/i;

const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function numberOrNull(value) {
  if (value === undefined || value === null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Container facts worth recording: image, limits, and probe timing. Probe
 * timing matters because a 1 s liveness timeout turns an overload into a
 * restart loop (see the D/MySQL incident in the 2026-12-04 report).
 */
export function summarizeContainer(container = {}) {
  const probe = (value) =>
    value
      ? {
          timeoutSeconds: numberOrNull(value.timeoutSeconds),
          periodSeconds: numberOrNull(value.periodSeconds),
          failureThreshold: numberOrNull(value.failureThreshold),
        }
      : null;

  return {
    image: container.image ?? null,
    resources: {
      requests: {
        cpu: container.resources?.requests?.cpu ?? null,
        memory: container.resources?.requests?.memory ?? null,
      },
      limits: {
        cpu: container.resources?.limits?.cpu ?? null,
        memory: container.resources?.limits?.memory ?? null,
      },
    },
    probes: {
      liveness: probe(container.livenessProbe),
      readiness: probe(container.readinessProbe),
    },
  };
}

/**
 * Numeric, non-secret environment variables from a workload spec. The API's
 * database pool size lives here, and so do the other connection budgets that
 * a scaling comparison has to hold fixed. Values are only kept when numeric;
 * names and values that look like credentials are dropped outright.
 */
export function summarizeNumericEnv(container = {}) {
  const entries = {};
  for (const item of container.env ?? []) {
    if (!item || typeof item.name !== "string") continue;
    if (SECRET_KEY.test(item.name)) continue;
    if (!/pool|connection|conn|limit|timeout|^ANALYTICS_/i.test(item.name)) continue;
    if (/^ANALYTICS_(INGESTION|PURGE)_ENABLED$/.test(item.name) && ['true', 'false'].includes(item.value)) {
      entries[item.name] = item.value === 'true';
      continue;
    }
    const value = numberOrNull(item.value);
    if (value !== null) entries[item.name] = value;
  }
  return entries;
}

/** Resolve non-secret workload configuration, retaining gaps instead of inventing defaults. */
export function workloadConfiguration(raw, configMaps = {}) {
  const container = raw?.spec?.template?.spec?.containers?.[0] ?? {};
  const values = new Map();
  const unavailable = [];
  for (const source of container.envFrom ?? []) {
    if (source.secretRef) { values.clear(); unavailable.push('Secret envFrom values not read'); continue; }
    if (!source.configMapRef) continue;
    const name = source.configMapRef.name;
    const data = configMaps[name]?.data;
    if (!data) { unavailable.push(`ConfigMap ${name} unavailable`); continue; }
    for (const [key, value] of Object.entries(data)) values.set(`${source.prefix ?? ''}${key}`, value);
  }
  for (const entry of container.env ?? []) {
    values.delete(entry.name); // An unresolved explicit env must not inherit a lower-precedence value.
    if (entry.value !== undefined) values.set(entry.name, entry.value);
    else if (entry.valueFrom?.configMapKeyRef) {
      const { name, key } = entry.valueFrom.configMapKeyRef;
      const value = configMaps[name]?.data?.[key];
      if (value !== undefined) values.set(entry.name, value);
      else unavailable.push(`ConfigMap setting ${entry.name} unavailable`);
    } else if (entry.valueFrom?.secretKeyRef) unavailable.push(`Secret setting ${entry.name} not read`);
  }
  return {
    env: summarizeNumericEnv({ env: [...values].map(([name, value]) => ({ name, value })) }),
    configurationSource: 'workload spec and current ConfigMaps; Secret values and process environment are not read',
    configurationUnavailable: unavailable,
  };
}

/** Map one Deployment (raw `kubectl -o json`) to the observed API/worker shape. */
export function summarizeWorkload(raw, configMaps = {}) {
  const container = raw?.spec?.template?.spec?.containers?.[0] ?? {};
  const ready = raw?.status?.readyReplicas ?? null;
  return {
    status: "observed",
    replicas: raw?.spec?.replicas ?? null,
    readyReplicas: ready,
    ...summarizeContainer(container),
    ...workloadConfiguration(raw, configMaps),
  };
}

/** Map a StatefulSet (MySQL, Redis) to the same shape, including args. */
export function summarizeStatefulWorkload(raw) {
  const container = raw?.spec?.template?.spec?.containers?.[0] ?? {};
  return {
    ...summarizeWorkload(raw),
    args: Array.isArray(container.args) ? [...container.args] : null,
    command: Array.isArray(container.command) ? [...container.command] : null,
  };
}

/** First node is enough for this single-node lab; the shape stays general. */
export function summarizeNode(raw) {
  const node = raw?.items?.[0] ?? raw ?? null;
  if (!node) return { status: "unavailable", detail: "no nodes returned" };
  return {
    status: "observed",
    name: node.metadata?.name ?? null,
    kubeletVersion: node.status?.nodeInfo?.kubeletVersion ?? null,
    capacity: {
      cpu: node.status?.capacity?.cpu ?? null,
      memory: node.status?.capacity?.memory ?? null,
    },
    allocatable: {
      cpu: node.status?.allocatable?.cpu ?? null,
      memory: node.status?.allocatable?.memory ?? null,
    },
  };
}

const unavailable = (detail) => ({
  status: "unavailable",
  detail: detail ?? "not captured",
});

/**
 * Build the record.
 *
 * @param {object} input
 * @param {Date} [input.now]
 * @param {object} [input.declared]  intended factors (replicas/resources/image)
 * @param {object} [input.observed]  {api, worker, mysql, redis, node, generator}
 * @param {object} [input.sources]   {kubernetes, generator}: {status, detail}
 * @param {object} [input.telemetry] per-layer collector status
 */
export function buildEnvironmentRecord({
  now = new Date(),
  declared = {},
  observed = {},
  sources = {},
  telemetry = {},
} = {}) {
  const source = (value) => {
    if (!value || !SOURCE_STATUSES.includes(value.status)) {
      return unavailable("source was not reported");
    }
    return {
      status: value.status,
      detail:
        value.detail ?? (value.status === "observed" ? null : "not captured"),
    };
  };

  const normalizedSources = {
    kubernetes: source(sources.kubernetes),
    generator: source(sources.generator),
  };

  const layer = observed.api ?? null;
  const normalizedObserved = {
    api: layer ? { ...layer } : unavailable("api workload not observed"),
    worker: observed.worker
      ? { ...observed.worker }
      : unavailable("worker workload not observed"),
    mysql: observed.mysql
      ? { ...observed.mysql }
      : unavailable("mysql not observed"),
    redis: observed.redis
      ? { ...observed.redis }
      : unavailable("redis not observed"),
    node: observed.node
      ? { ...observed.node }
      : unavailable("node not observed"),
    generator: observed.generator
      ? { ...observed.generator }
      : unavailable("generator not observed"),
  };

  const telemetryStatus = {};
  for (const name of [
    "api",
    "worker",
    "mysql",
    "redis",
    "containers",
    "node",
    "pods",
    "generator",
  ]) {
    const value = telemetry[name];
    telemetryStatus[name] = TELEMETRY_STATUSES.includes(value)
      ? value
      : "unknown";
  }

  const observedCount = Object.values(normalizedSources).filter(
    (entry) => entry.status === "observed",
  ).length;
  const status =
    observedCount === Object.keys(normalizedSources).length &&
    Object.values(normalizedObserved).every((layer) => layer.status === 'observed')
      ? "complete"
      : observedCount === 0
        ? "unavailable"
        : "partial";

  const record = {
    schemaVersion: ENVIRONMENT_SCHEMA_VERSION,
    capturedAt: now.toISOString(),
    status,
    sources: normalizedSources,
    declared: isObject(declared) ? declared : {},
    observed: normalizedObserved,
    telemetry: telemetryStatus,
  };

  return {
    ...record,
    differences: environmentDifferences(record.declared, record.observed),
  };
}

/** Declared values the run promised versus what the cluster actually runs. */
export function environmentDifferences(declared = {}, observed = {}) {
  const api = observed.api ?? {};
  const pairs = [
    ["replicas", declared.replicas, api.replicas],
    ["resources.cpu", declared.resources?.cpu, api.resources?.limits?.cpu],
    [
      "resources.memory",
      declared.resources?.memory,
      api.resources?.limits?.memory,
    ],
    ["image", declared.image, api.image],
    ["worker.image", declared.worker?.image, observed.worker?.image],
    ["worker.replicas", declared.worker?.replicas, observed.worker?.replicas],
  ];

  return pairs
    .filter(([, want, got]) => want !== undefined && want !== null)
    .map(([field, declaredValue, observedValue]) => ({
      field,
      declared: declaredValue,
      observed: observedValue ?? null,
      matches: String(declaredValue) === String(observedValue),
    }));
}

/** Paths whose key looks like a credential; none may appear in the artifact. */
export function findSecretLikePaths(value, prefix = "") {
  if (!isObject(value)) return [];
  const found = [];
  for (const [key, child] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (SECRET_KEY.test(key)) found.push(path);
    found.push(...findSecretLikePaths(child, path));
  }
  return found;
}

/**
 * Validate a record before it is written or trusted. Returns `{ok, errors}`;
 * callers must not treat an invalid record as an observed environment.
 */
export function validateEnvironment(record) {
  const errors = [];
  if (!isObject(record))
    return { ok: false, errors: ["record must be an object"] };

  if (record.schemaVersion !== ENVIRONMENT_SCHEMA_VERSION) {
    errors.push(`schemaVersion must be ${ENVIRONMENT_SCHEMA_VERSION}`);
  }
  if (!RECORD_STATUSES.includes(record.status)) {
    errors.push(`status must be one of ${RECORD_STATUSES.join(", ")}`);
  }
  if (
    typeof record.capturedAt !== "string" ||
    Number.isNaN(Date.parse(record.capturedAt))
  ) {
    errors.push("capturedAt must be an ISO timestamp");
  }
  if (!isObject(record.sources)) {
    errors.push("sources must be an object");
  } else {
    for (const name of ["kubernetes", "generator"]) {
      const entry = record.sources[name];
      if (!isObject(entry) || !SOURCE_STATUSES.includes(entry.status)) {
        errors.push(`sources.${name}.status must be observed or unavailable`);
      } else if (entry.status === "unavailable" && !entry.detail) {
        errors.push(`sources.${name}.detail is required when unavailable`);
      }
    }
  }
  if (!isObject(record.observed)) {
    errors.push("observed must be an object");
  } else {
    for (const name of [
      "api",
      "worker",
      "mysql",
      "redis",
      "node",
      "generator",
    ]) {
      const entry = record.observed[name];
      if (!isObject(entry) || !SOURCE_STATUSES.includes(entry.status)) {
        errors.push(`observed.${name}.status must be observed or unavailable`);
      }
    }
  }
  if (!isObject(record.telemetry)) {
    errors.push("telemetry must be an object");
  } else {
    for (const [name, value] of Object.entries(record.telemetry)) {
      if (!TELEMETRY_STATUSES.includes(value)) {
        errors.push(
          `telemetry.${name} must be observed, unavailable or unknown`,
        );
      }
    }
  }
  if (record.differences !== undefined && !Array.isArray(record.differences)) {
    errors.push("differences must be an array when present");
  }

  const secrets = findSecretLikePaths(record);
  if (secrets.length > 0)
    errors.push(`secret-like fields are not allowed: ${secrets.join(", ")}`);

  return { ok: errors.length === 0, errors };
}
