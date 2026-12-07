import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  evaluateTrafficSpread,
  normalizeObservedDeployment,
  unobservedDeployment,
} from "../lib/deployment.mjs";
import { buildManifest } from "../lib/manifest.mjs";

const SCRIPTS = path.resolve(import.meta.dirname, "..", "scripts");
const TRAFFIC_SCRIPT = path.join(SCRIPTS, "check-traffic-spread.mjs");
const OBSERVE_SCRIPT = path.join(SCRIPTS, "observe-deployment.mjs");

function deployment({
  replicas = 2,
  ready = 2,
  cpu = "1",
  memory = "1Gi",
  image = "docker.io/leducphuong/travelnest-api:sha-2351096",
} = {}) {
  return {
    metadata: {
      name: "api",
      namespace: "travelnest",
      annotations: { "deployment.kubernetes.io/revision": "42" },
    },
    spec: {
      replicas,
      strategy: { type: "RollingUpdate" },
      template: {
        spec: {
          containers: [
            {
              name: "api",
              image,
              resources: {
                requests: { cpu: "250m", memory: "512Mi" },
                limits: { cpu, memory },
              },
            },
          ],
        },
      },
    },
    status: {
      readyReplicas: ready,
      availableReplicas: ready,
      updatedReplicas: ready,
    },
  };
}

const node = {
  metadata: { name: "travelnest-test" },
  status: {
    capacity: { cpu: "4", memory: "7915012Ki" },
    allocatable: { cpu: "4", memory: "7915012Ki" },
  },
};

test("an observed deployment keeps replicas, limits, image and revision", () => {
  const observed = normalizeObservedDeployment({
    deployment: deployment(),
    node,
  });

  assert.equal(observed.verified, true);
  assert.equal(observed.replicas, 2);
  assert.equal(observed.desiredReplicas, 2);
  assert.deepEqual(observed.resources.limits, { cpu: "1", memory: "1Gi" });
  assert.deepEqual(observed.resources.requests, {
    cpu: "250m",
    memory: "512Mi",
  });
  assert.equal(
    observed.image,
    "docker.io/leducphuong/travelnest-api:sha-2351096",
  );
  assert.equal(observed.revision, "sha-2351096");
  assert.equal(observed.deploymentRevision, "42");
  assert.equal(observed.strategy, "RollingUpdate");
  assert.equal(observed.node.name, "travelnest-test");
  assert.equal(observed.node.allocatable.cpu, "4");
});

test("the image tag is the fallback revision when the annotation is absent", () => {
  const raw = deployment({ image: "example/api:sha-abc123" });
  delete raw.metadata.annotations;
  const observed = normalizeObservedDeployment({ deployment: raw });
  assert.equal(observed.revision, "sha-abc123");
});

test("an unobserved target stays unverified instead of guessing", () => {
  const observed = unobservedDeployment("no cluster here");
  assert.equal(observed.verified, false);
  assert.equal(observed.replicas, null);
  assert.equal(observed.note, "no cluster here");
});

test("a verified deployment keeps its image and observation time in the manifest", () => {
  const config = {
    runId: "run-x",
    suite: { name: "read" },
    profile: "capacity",
    target: {
      name: "prod",
      baseUrl: "https://api.trestay.com",
      productionSecrets: true,
    },
    workload: {
      dataset: "fixed",
      mix: { "search-hotels": 100 },
      mixVersion: 1,
      cities: ["Hanoi"],
      windows: [{ checkIn: "2026-12-11", checkOut: "2026-12-13" }],
      hotelLimit: 20,
    },
    load: {
      vus: null,
      rate: 20,
      timeUnit: "1s",
      duration: "10m",
      holdDuration: null,
      preAllocatedVUs: 40,
      maxVUs: 80,
    },
    payment: { enabled: false, testModeOnly: true },
    k6: { image: "grafana/k6:2.4.0" },
    generator: { name: "local" },
    paths: { runDir: "/tmp/run-x" },
    secrets: {
      productionFallback: true,
      bypassToken: true,
      authToken: false,
      stripeKey: false,
    },
  };

  const manifest = buildManifest({
    config,
    deployment: {
      verified: true,
      replicas: 2,
      resources: { cpu: "1", memory: "1Gi" },
      revision: "sha-2351096",
      image: "docker.io/leducphuong/travelnest-api:sha-2351096",
      observedAt: "2026-12-08T10:00:00.000Z",
    },
  });

  assert.equal(manifest.deployment.verified, true);
  assert.equal(manifest.deployment.replicas, 2);
  assert.equal(
    manifest.deployment.image,
    "docker.io/leducphuong/travelnest-api:sha-2351096",
  );
  assert.equal(manifest.deployment.observedAt, "2026-12-08T10:00:00.000Z");
});

test("traffic spread passes when every replica served requests", () => {
  const result = evaluateTrafficSpread(
    [
      { pod: "api-a", requests: 1200 },
      { pod: "api-b", requests: 1180 },
    ],
    { expectedReplicas: 2 },
  );

  assert.equal(result.ok, true);
  assert.equal(result.totalRequests, 2380);
  assert.deepEqual(result.reasons, []);
});

test("a replica that served nothing fails the spread check", () => {
  const result = evaluateTrafficSpread(
    [
      { pod: "api-a", requests: 2400 },
      { pod: "api-b", requests: 0 },
    ],
    { expectedReplicas: 2 },
  );

  assert.equal(result.ok, false);
  assert.match(result.reasons.join(" "), /api-b/);
});

test("fewer reporting pods than observed replicas is a failure", () => {
  const result = evaluateTrafficSpread([{ pod: "api-a", requests: 500 }], {
    expectedReplicas: 2,
  });
  assert.equal(result.ok, false);
  assert.match(result.reasons.join(" "), /2 ready replica/);
});

test("an empty result is inconclusive, not a pass", () => {
  const result = evaluateTrafficSpread([], { expectedReplicas: 1 });
  assert.equal(result.ok, false);
  assert.match(result.reasons.join(" "), /no pod reported requests/);
});

test("the traffic-spread CLI writes the artifact and fails a silent replica", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "tn-traffic-"));
  const bin = path.join(dir, "bin");
  execFileSync("mkdir", ["-p", bin]);
  const gcx = path.join(bin, "gcx");
  const manifest = {
    runId: "run-traffic",
    startedAt: "2026-12-08T10:00:00.000Z",
    finishedAt: "2026-12-08T10:02:00.000Z",
    deployment: { verified: true, replicas: 2 },
  };
  writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest));

  writeFileSync(
    gcx,
    [
      "#!/usr/bin/env bash",
      "cat <<'JSON'",
      JSON.stringify({
        status: "success",
        data: {
          result: [
            { metric: { pod: "api-a" }, value: [1, "1200"] },
            { metric: { pod: "api-b" }, value: [1, "0"] },
          ],
        },
      }),
      "JSON",
    ].join("\n"),
  );
  chmodSync(gcx, 0o755);

  let status = 0;
  try {
    execFileSync(process.execPath, [TRAFFIC_SCRIPT, "--run-dir", dir], {
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
      stdio: "pipe",
    });
  } catch (error) {
    status = error.status;
  }
  assert.equal(status, 1);
  const record = JSON.parse(
    readFileSync(path.join(dir, "traffic-spread.json"), "utf8"),
  );
  assert.equal(record.ok, false);
  assert.equal(record.totalRequests, 1200);
  assert.match(record.reasons.join(" "), /api-b/);
});

test("the deployment observer emits the DEPLOYMENT_JSON contract from a file", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "tn-deploy-"));
  const file = path.join(dir, "deployment.json");
  writeFileSync(file, JSON.stringify(deployment({ replicas: 2, ready: 2 })));
  const output = execFileSync(
    process.execPath,
    [OBSERVE_SCRIPT, "--target", "prod", "--deployment-json", file, "--json"],
    { encoding: "utf8" },
  );
  const observed = JSON.parse(output);
  assert.equal(observed.verified, true);
  assert.equal(observed.replicas, 2);
  assert.equal(observed.revision, "sha-2351096");
});
