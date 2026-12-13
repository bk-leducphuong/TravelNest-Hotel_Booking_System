/**
 * `manifest.json` — written before k6 starts, updated when it finishes (or is
 * interrupted), so a partial run still carries enough context to be explained.
 *
 * Contract (see the implementation plan, "Artifact contract"): identity,
 * timestamps, commit and dirty flag, suite/profile/target, sanitized URLs,
 * image, load shape, workload mix and dataset identifier, cache policy,
 * generator details, and deployment state **only when observed**. Unknown
 * deployment fields stay `null`; the checked-in manifest is never used as a
 * substitute for observed state.
 *
 * Pure: the CLI (`scripts/run/run-record.mjs`) gathers git and generator facts and
 * passes them in, which keeps this testable without a repository or a cloud.
 */

import { createHash } from "node:crypto";

export const MANIFEST_SCHEMA_VERSION = 1;

/** Strip anything that could carry a credential out of a recorded URL. */
export function sanitizeUrl(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    url.username = "";
    url.password = "";
    url.search = "";
    url.hash = "";
    return url.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
}

/** Stable short identifier for the dataset a run used. */
export function datasetId(workload) {
  const material = JSON.stringify({
    dataset: workload.dataset,
    cities: workload.cities,
    windows: workload.windows,
    hotelLimit: workload.hotelLimit,
  });
  return createHash("sha256").update(material).digest("hex").slice(0, 12);
}

export function buildManifest({
  config,
  now = new Date(),
  git = { sha: null, branch: null, dirty: null },
  generator = {},
  deployment = {},
  cachePolicy = "unknown",
}) {
  const timestamp = now.toISOString();

  return {
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    runId: config.runId,
    status: "running",
    createdAt: timestamp,
    startedAt: timestamp,
    finishedAt: null,
    exitCode: null,
    note: null,
    commit: {
      sha: git.sha ?? null,
      branch: git.branch ?? null,
      dirty: typeof git.dirty === "boolean" ? git.dirty : null,
    },
    suite: config.suite.name,
    profile: config.profile,
    variant: config.variant ?? null,
    provider: {
      mode: config.provider?.mode ?? "not-recorded",
      simulatorVersion: config.provider?.simulatorVersion ?? null,
    },
    target: {
      name: config.target.name,
      baseUrl: sanitizeUrl(config.target.baseUrl),
      keycloakUrl: sanitizeUrl(config.target.keycloakUrl),
      productionSecrets: config.target.productionSecrets,
      network: config.target.network ?? null,
    },
    workload: {
      dataset: config.workload.dataset,
      datasetId: datasetId(config.workload),
      mix: config.workload.mix,
      mixVersion: config.workload.mixVersion,
      cities: config.workload.cities,
      windows: config.workload.windows,
      hotelLimit: config.workload.hotelLimit,
      cachePolicy,
    },
    load: {
      vus: config.load.vus,
      rate: config.load.rate,
      timeUnit: config.load.timeUnit,
      duration: config.load.duration,
      holdDuration: config.load.holdDuration,
      preAllocatedVUs: config.load.preAllocatedVUs,
      maxVUs: config.load.maxVUs,
    },
    payment: {
      enabled: config.payment.enabled,
      testModeOnly: config.payment.testModeOnly,
    },
    k6: { image: config.k6.image },
    generator: {
      name: generator.name ?? config.generator.name,
      cpuset: generator.cpuset ?? null,
      runtime: generator.runtime ?? null,
      location: generator.location ?? null,
      serverType: generator.serverType ?? null,
      cpu: generator.cpu ?? null,
      memory: generator.memory ?? null,
      note: generator.note ?? null,
    },
    deployment: {
      verified: deployment.verified === true,
      replicas: deployment.replicas ?? null,
      resources: deployment.resources ?? null,
      revision: deployment.revision ?? null,
      image: deployment.image ?? null,
      revisionSource: deployment.revisionSource ?? null,
      deploymentRevision: deployment.deploymentRevision ?? null,
      podImages: deployment.podImages ?? null,
      rolloutReady: deployment.rolloutReady ?? null,
      worker: deployment.worker ?? null,
      observedAt: deployment.observedAt ?? null,
      note:
        deployment.note ?? (deployment.verified === true ? null :
        "not observed by this run; do not read checked-in manifests as observed deployment state"),
    },
    artifacts: {
      resultDir: config.paths.runDir,
      summary: "summary.json",
      console: "console.log",
      verification: null,
      // Written by `scripts/telemetry/capture-environment.mjs` when the run opts in.
      environment: null,
      // Written by `scripts/analysis/run-verdict.mjs` after k6 finishes.
      verdict: null,
      // Collector files attached by `scripts/telemetry/attach-telemetry.mjs`.
      telemetry: null,
      // Derived steady-state/recovery/repeat evidence.
      analysis: null,
      // Per-replica traffic evidence from Grafana.
      trafficSpread: null,
      // Explicit lab faults recorded by `scripts/telemetry/record-fault.mjs`.
      faults: null,
    },
    // Booleans only. Values live in the environment, never in an artifact.
    secrets: {
      productionFallback: config.secrets.productionFallback,
      bypassToken: config.secrets.bypassToken,
      authToken: config.secrets.authToken,
      stripeKey: config.secrets.stripeKey,
    },
  };
}

export const FINAL_STATUSES = ["completed", "failed", "aborted", "interrupted"];

/**
 * Merge a completion record into a manifest. Only the fields a finished run can
 * know are touched; everything else keeps its begin-time value.
 */
export function finalizeManifest(
  manifest,
  { status, exitCode = null, finishedAt = new Date(), note = null },
) {
  if (!FINAL_STATUSES.includes(status)) {
    throw new Error(`finalizeManifest: unknown status "${status}"`);
  }
  return {
    ...manifest,
    status,
    exitCode: Number.isInteger(exitCode) ? exitCode : null,
    finishedAt: finishedAt.toISOString(),
    note: note ?? manifest.note ?? null,
  };
}

/** Map a process outcome to a manifest status without guessing. */
export function statusForOutcome({ exitCode, interrupted = false }) {
  if (interrupted) return "interrupted";
  if (exitCode === 0) return "completed";
  if (exitCode === 2) return "aborted";
  return "failed";
}
