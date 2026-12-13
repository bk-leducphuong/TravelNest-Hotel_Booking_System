/**
 * Observed deployment state and traffic spread.
 *
 * Pure helpers. `scripts/telemetry/observe-deployment.mjs` fetches the Kubernetes objects
 * and passes them here; `scripts/telemetry/check-traffic-spread.mjs` passes the Prometheus
 * result. Keeping the parsing here makes both testable without a cluster.
 */

export const DEPLOYMENT_SCHEMA_VERSION = 1;

function pickContainer(deployment) {
  const containers = deployment?.spec?.template?.spec?.containers ?? [];
  return (
    containers.find((container) => container.name === "api") ??
    containers[0] ??
    null
  );
}

function quantity(value) {
  return value === undefined || value === null ? null : String(value);
}

/**
 * Normalize a Deployment + Node object into the manifest's `deployment` block.
 * Unknown fields stay null; nothing is inferred from checked-in manifests.
 */
export function normalizeObservedDeployment({
  deployment,
  node = null,
  pods = null,
  observedAt = new Date().toISOString(),
  source = "kubectl",
}) {
  const container = pickContainer(deployment);
  const status = deployment?.status ?? {};
  const image = container?.image ?? null;
  // A registry port, digest or rollout counter is not an application commit.
  const tag = image && !image.includes('@') && image.split('/').at(-1).includes(':')
    ? image.split('/').at(-1).split(':').at(-1) : null;
  const applicationSha = tag && /^sha-[0-9a-f]{7,40}$/i.test(tag) ? tag : null;
  const runtime = observedPodImages(deployment, pods);

  return {
    schemaVersion: DEPLOYMENT_SCHEMA_VERSION,
    verified: true,
    observedAt,
    source,
    name: deployment?.metadata?.name ?? null,
    namespace: deployment?.metadata?.namespace ?? null,
    image,
    revision: applicationSha,
    revisionSource: applicationSha ? 'image-tag' : null,
    podImages: runtime.podImages,
    rolloutReady: runtime.ready,
    rolloutIssues: runtime.issues,
    deploymentRevision:
      deployment?.metadata?.annotations?.[
        "deployment.kubernetes.io/revision"
      ] ?? null,
    replicas: Number.isInteger(status.readyReplicas) ? status.readyReplicas : 0,
    desiredReplicas: Number.isInteger(deployment?.spec?.replicas)
      ? deployment.spec.replicas
      : null,
    readyReplicas: Number.isInteger(status.readyReplicas)
      ? status.readyReplicas
      : 0,
    availableReplicas: Number.isInteger(status.availableReplicas)
      ? status.availableReplicas
      : 0,
    updatedReplicas: Number.isInteger(status.updatedReplicas)
      ? status.updatedReplicas
      : 0,
    resources: {
      requests: {
        cpu: quantity(container?.resources?.requests?.cpu),
        memory: quantity(container?.resources?.requests?.memory),
      },
      limits: {
        cpu: quantity(container?.resources?.limits?.cpu),
        memory: quantity(container?.resources?.limits?.memory),
      },
    },
    strategy: deployment?.spec?.strategy?.type ?? null,
    node: node
      ? {
          name: node.metadata?.name ?? null,
          capacity: {
            cpu: quantity(node.status?.capacity?.cpu),
            memory: quantity(node.status?.capacity?.memory),
          },
          allocatable: {
            cpu: quantity(node.status?.allocatable?.cpu),
            memory: quantity(node.status?.allocatable?.memory),
          },
        }
      : null,
    note: null,
  };
}

/** Check running containers, not just a ready-replica counter during a rollout. */
export function observedPodImages(deployment, pods) {
  const expected = pickContainer(deployment);
  const desired = deployment?.spec?.replicas;
  const issues = [];
  const items = pods?.items ?? [];
  if (!pods) issues.push('running pod identities were not captured');
  if (!Number.isInteger(desired) || desired < 1) issues.push('deployment has no positive replica count');
  for (const field of ['readyReplicas', 'availableReplicas', 'updatedReplicas']) {
    if (deployment?.status?.[field] !== desired) issues.push(`${field} differs from desired replicas`);
  }
  if (deployment?.metadata?.generation == null ||
      deployment?.status?.observedGeneration < deployment.metadata.generation ||
      deployment?.status?.observedGeneration == null) issues.push('deployment generation is not observed');
  if (items.length !== desired) issues.push('pod count differs from desired replicas');
  const podImages = items.map((pod) => {
    const container = pod.spec?.containers?.find((entry) => entry.name === expected?.name);
    const status = pod.status?.containerStatuses?.find((entry) => entry.name === expected?.name);
    const ready = !pod.metadata?.deletionTimestamp && status?.ready === true &&
      Boolean(status.state?.running) && pod.status?.conditions?.some((condition) => condition.type === 'Ready' && condition.status === 'True');
    if (!ready) issues.push(`pod ${pod.metadata?.name} is not ready or is terminating`);
    if (container?.image !== expected?.image) issues.push(`pod ${pod.metadata?.name} runs a different image`);
    if (!status?.imageID) issues.push(`pod ${pod.metadata?.name} has no resolved image ID`);
    for (const field of ['cpu', 'memory']) {
      if (container?.resources?.limits?.[field] !== expected?.resources?.limits?.[field]) {
        issues.push(`pod ${pod.metadata?.name} has different ${field} limits`);
      }
    }
    return {
      pod: pod.metadata?.name ?? null,
      node: pod.spec?.nodeName ?? null,
      image: container?.image ?? null,
      imageID: status?.imageID ?? null,
      ready: Boolean(ready),
      restartCount: status?.restartCount ?? null,
    };
  });
  const identities = new Set(podImages.map((pod) => pod.imageID).filter(Boolean));
  if (identities.size > 1) issues.push('pods resolve to different image identities');
  return { podImages, ready: issues.length === 0, issues };
}

/** Kubernetes label selector, including expressions; empty selectors are refused. */
export function deploymentSelector(deployment) {
  const selector = deployment?.spec?.selector;
  const parts = Object.entries(selector?.matchLabels ?? {}).map(([key, value]) => `${key}=${value}`);
  for (const expression of selector?.matchExpressions ?? []) {
    const { key, operator, values = [] } = expression;
    if (operator === 'In') parts.push(`${key} in (${values.join(',')})`);
    else if (operator === 'NotIn') parts.push(`${key} notin (${values.join(',')})`);
    else if (operator === 'Exists') parts.push(key);
    else if (operator === 'DoesNotExist') parts.push(`!${key}`);
    else throw new Error('unsupported deployment selector');
  }
  if (!parts.length) throw new Error('deployment has no pod selector');
  return parts.join(',');
}

/** An unverified placeholder, for targets where there is no observed cluster. */
export function unobservedDeployment(note) {
  return {
    schemaVersion: DEPLOYMENT_SCHEMA_VERSION,
    verified: false,
    observedAt: new Date().toISOString(),
    replicas: null,
    resources: null,
    revision: null,
    note,
  };
}

/**
 * Evaluate per-pod request counts for the run window.
 *
 * @param {Array<{pod:string, requests:number}>} pods
 * @param {{expectedReplicas?: number|null, minPerPod?: number}} options
 */
export function evaluateTrafficSpread(
  pods,
  { expectedReplicas = null, minPerPod = 1 } = {},
) {
  const normalized = (pods ?? [])
    .map((entry) => ({
      pod: entry.pod,
      requests: Math.round(Number(entry.requests) || 0),
    }))
    .sort((a, b) => b.requests - a.requests);

  const silent = normalized.filter((entry) => entry.requests < minPerPod);
  const reasons = [];

  if (normalized.length === 0) {
    reasons.push("no pod reported requests in the run window");
  }
  if (silent.length > 0) {
    reasons.push(
      `${silent.length} pod(s) served fewer than ${minPerPod} request(s): ${silent
        .map((entry) => entry.pod)
        .join(", ")}`,
    );
  }
  if (expectedReplicas !== null && normalized.length < expectedReplicas) {
    reasons.push(
      `${normalized.length} pod(s) reported traffic, but the deployment observed ${expectedReplicas} ready replica(s)`,
    );
  }

  return {
    ok: reasons.length === 0,
    expectedReplicas,
    minPerPod,
    pods: normalized,
    totalRequests: normalized.reduce(
      (total, entry) => total + entry.requests,
      0,
    ),
    reasons,
  };
}
