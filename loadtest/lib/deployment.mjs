/**
 * Observed deployment state and traffic spread.
 *
 * Pure helpers. `scripts/observe-deployment.mjs` fetches the Kubernetes objects
 * and passes them here; `scripts/check-traffic-spread.mjs` passes the Prometheus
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
  observedAt = new Date().toISOString(),
  source = "kubectl",
}) {
  const container = pickContainer(deployment);
  const status = deployment?.status ?? {};
  const image = container?.image ?? null;
  const tag =
    image && image.includes(":")
      ? image.slice(image.lastIndexOf(":") + 1)
      : null;
  // Prefer the immutable application tag (CI promotes `sha-<commit>`): scaling
  // comparisons must hold the application revision constant, and the k8s
  // Deployment revision number means nothing across variants.
  const applicationSha = tag && /^sha-[0-9a-f]{7,40}$/i.test(tag) ? tag : null;

  return {
    schemaVersion: DEPLOYMENT_SCHEMA_VERSION,
    verified: true,
    observedAt,
    source,
    name: deployment?.metadata?.name ?? null,
    namespace: deployment?.metadata?.namespace ?? null,
    image,
    revision:
      applicationSha ??
      deployment?.metadata?.annotations?.[
        "deployment.kubernetes.io/revision"
      ] ??
      tag,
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
