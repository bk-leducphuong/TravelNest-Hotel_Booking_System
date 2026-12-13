import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  buildEnvironmentRecord,
  environmentDifferences,
  findSecretLikePaths,
  summarizeWorkload,
  validateEnvironment,
} from "../lib/telemetry/environment.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..");
const CAPTURE = path.join(
  REPO_ROOT,
  "loadtest",
  "scripts",
  "telemetry/capture-environment.mjs",
);

function deployment({
  replicas = 1,
  ready = 1,
  image = "registry/travelnest-api@sha256:abc",
  cpu = "1",
  memory = "1Gi",
  env = [],
} = {}) {
  return {
    spec: {
      replicas,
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
              livenessProbe: {
                timeoutSeconds: 1,
                periodSeconds: 10,
                failureThreshold: 3,
              },
              readinessProbe: {
                timeoutSeconds: 5,
                periodSeconds: 10,
                failureThreshold: 3,
              },
              env,
            },
          ],
        },
      },
    },
    status: { readyReplicas: ready },
  };
}

test("summarizeWorkload keeps numeric pool settings and drops credential env", () => {
  const summary = summarizeWorkload(
    deployment({
      env: [
        { name: "DB_POOL_MAX", value: "10" },
        { name: "DB_PASSWORD", value: "hunter2" },
        { name: "REQUEST_TIMEOUT_MS", value: "15000" },
        { name: "PUBLIC_URL", value: "http://x" },
      ],
    }),
  );

  assert.equal(summary.status, "observed");
  assert.equal(summary.replicas, 1);
  assert.deepEqual(summary.env, { DB_POOL_MAX: 10, REQUEST_TIMEOUT_MS: 15000 });
  assert.equal(summary.resources.limits.cpu, "1");
  assert.equal(summary.probes.liveness.timeoutSeconds, 1);
});

test("buildEnvironmentRecord is complete only when every source is observed", () => {
  const observed = {
    api: { status: "observed", replicas: 1 },
    worker: { status: "observed", replicas: 1 },
    mysql: { status: "observed", replicas: 1 },
    redis: { status: "observed", replicas: 1 },
    node: { status: "observed", name: "n1" },
    generator: { status: "observed", name: "k6-host" },
  };

  const complete = buildEnvironmentRecord({
    observed,
    sources: {
      kubernetes: { status: "observed" },
      generator: { status: "observed" },
    },
  });
  assert.equal(complete.status, "complete");

  const partial = buildEnvironmentRecord({
    observed,
    sources: {
      kubernetes: { status: "observed" },
      generator: { status: "unavailable", detail: "no generator facts" },
    },
  });
  assert.equal(partial.status, "partial");

  const none = buildEnvironmentRecord({
    observed: {},
    sources: {
      kubernetes: { status: "unavailable", detail: "kubectl missing" },
      generator: { status: "unavailable", detail: "no generator facts" },
    },
  });
  assert.equal(none.status, "unavailable");
  assert.equal(none.observed.api.status, "unavailable");
  assert.equal(none.observed.api.detail, "api workload not observed");
});

test("missing telemetry is unknown, never zero or observed", () => {
  const record = buildEnvironmentRecord({ telemetry: { api: "observed" } });
  assert.equal(record.telemetry.api, "observed");
  assert.equal(record.telemetry.mysql, "unknown");
  assert.equal(record.telemetry.generator, "unknown");
});

test("environmentDifferences compares declared factors with observed limits", () => {
  const differences = environmentDifferences(
    { replicas: 2, resources: { cpu: "1", memory: "2Gi" }, image: "img:1" },
    {
      api: {
        replicas: 2,
        image: "img:1",
        resources: { limits: { cpu: "1", memory: "1Gi" } },
      },
    },
  );

  const byField = Object.fromEntries(
    differences.map((entry) => [entry.field, entry]),
  );
  assert.equal(byField.replicas.matches, true);
  assert.equal(byField["resources.cpu"].matches, true);
  assert.equal(byField["resources.memory"].matches, false);
  assert.equal(byField["resources.memory"].observed, "1Gi");
  assert.equal(byField.image.matches, true);
});

test("validateEnvironment rejects missing detail, bad statuses and secrets", () => {
  const base = buildEnvironmentRecord({
    observed: { api: { status: "observed", replicas: 1 } },
    sources: {
      kubernetes: { status: "observed" },
      generator: { status: "unavailable", detail: "not supplied" },
    },
  });
  assert.equal(validateEnvironment(base).ok, true);

  const noDetail = structuredClone(base);
  noDetail.sources.generator.detail = null;
  assert.equal(validateEnvironment(noDetail).ok, false);

  const badStatus = structuredClone(base);
  badStatus.status = "green";
  assert.equal(validateEnvironment(badStatus).ok, false);

  const withSecret = structuredClone(base);
  withSecret.observed.api = {
    status: "observed",
    stripeSecretKey: "sk_test_x",
  };
  const validation = validateEnvironment(withSecret);
  assert.equal(validation.ok, false);
  assert.match(validation.errors.join(" "), /stripeSecretKey/);

  assert.deepEqual(
    findSecretLikePaths({ nested: { dbPassword: "x" }, ok: 1 }),
    ["nested.dbPassword"],
  );
});

function fakeKubectl(dir) {
  const file = path.join(dir, "kubectl");
  const fixtures = {
    "deployment api": deployment({ replicas: 2, ready: 2 }),
    "deployment worker": deployment({
      replicas: 1,
      ready: 1,
      image: "registry/worker:1",
    }),
    "statefulset mysql": {
      spec: {
        replicas: 1,
        template: {
          spec: {
            containers: [
              {
                image: "mysql:8.0",
                args: ["--max-allowed-packet=256M"],
                resources: { limits: { cpu: "1", memory: "3Gi" } },
                livenessProbe: {
                  timeoutSeconds: 1,
                  periodSeconds: 10,
                  failureThreshold: 3,
                },
              },
            ],
          },
        },
      },
      status: { readyReplicas: 1 },
    },
    "statefulset redis": {
      spec: {
        replicas: 1,
        template: { spec: { containers: [{ image: "redis:7" }] } },
      },
      status: { readyReplicas: 1 },
    },
  };

  writeFileSync(
    file,
    `#!/usr/bin/env bash
args="$*"
case "$args" in
${Object.entries(fixtures)
  .map(
    ([match, body]) =>
      `  *"get ${match}"*) cat <<'JSON'\n${JSON.stringify(body)}\nJSON\n    ;;`,
  )
  .join("\n")}
  *"get nodes"*) echo '{"items":[{"metadata":{"name":"node-1"},"status":{"nodeInfo":{"kubeletVersion":"v1.36.5+k3s1"},"capacity":{"cpu":"12","memory":"16Gi"},"allocatable":{"cpu":"12","memory":"16Gi"}}}]}' ;;
  *) echo "unexpected: $args" >&2; exit 1 ;;
esac
`,
  );
  chmodSync(file, 0o755);
  return file;
}

test("capture CLI records the cluster shape and the declared/observed match", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "tn-env-"));
  const kubectl = fakeKubectl(dir);
  const out = path.join(dir, "environment.json");

  execFileSync(
    process.execPath,
    [
      CAPTURE,
      "--out",
      out,
      "--kubectl",
      kubectl,
      "--namespace",
      "travelnest",
      "--declared",
      JSON.stringify({ replicas: 2, resources: { cpu: "1", memory: "1Gi" } }),
      "--generator",
      JSON.stringify({ name: "host-k6", cpuset: "12-19" }),
      "--telemetry",
      JSON.stringify({ api: "observed", mysql: "observed" }),
    ],
    { encoding: "utf8" },
  );

  const record = JSON.parse(readFileSync(out, "utf8"));
  assert.equal(record.status, "complete");
  assert.equal(record.observed.api.replicas, 2);
  assert.equal(record.observed.mysql.image, "mysql:8.0");
  assert.equal(record.observed.mysql.probes.liveness.timeoutSeconds, 1);
  assert.equal(record.observed.node.kubeletVersion, "v1.36.5+k3s1");
  assert.equal(record.telemetry.api, "observed");
  assert.equal(record.telemetry.redis, "unknown");
  assert.ok(record.differences.every((entry) => entry.matches));
  assert.equal(validateEnvironment(record).ok, true);
});

test("capture CLI degrades to unavailable instead of failing the run", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "tn-env-"));
  const out = path.join(dir, "environment.json");

  execFileSync(
    process.execPath,
    [CAPTURE, "--out", out, "--kubectl", path.join(dir, "missing-kubectl")],
    { encoding: "utf8" },
  );

  const record = JSON.parse(readFileSync(out, "utf8"));
  assert.equal(record.status, "unavailable");
  assert.equal(record.sources.kubernetes.status, "unavailable");
  assert.ok(record.sources.kubernetes.detail);
  assert.equal(record.observed.api.status, "unavailable");
  assert.equal(validateEnvironment(record).ok, true);
});

test('ConfigMap analytics knobs are captured without secrets and explicit env takes precedence', () => {
  const raw = deployment({ env: [
    { name: 'ANALYTICS_PURGE_BATCH_SIZE', value: '500' },
    { name: 'ANALYTICS_INGESTION_FLUSH_MS', valueFrom: { configMapKeyRef: { name: 'settings', key: 'FLUSH_MS' } } },
    { name: 'DB_PASSWORD', valueFrom: { secretKeyRef: { name: 'private', key: 'password' } } },
    { name: 'DB_POOL_MAX', valueFrom: { configMapKeyRef: { name: 'missing', key: 'pool' } } },
  ] });
  raw.spec.template.spec.containers[0].envFrom = [{ configMapRef: { name: 'settings' } }];
  const result = summarizeWorkload(raw, { settings: { data: {
    ANALYTICS_PURGE_BATCH_SIZE: '1000', ANALYTICS_PURGE_ENABLED: 'false',
    DB_POOL_MAX: '20', FLUSH_MS: '1000', DB_PASSWORD: 'never-publish',
  } } });
  assert.equal(result.env.ANALYTICS_PURGE_BATCH_SIZE, 500);
  assert.equal(result.env.ANALYTICS_PURGE_ENABLED, false);
  assert.equal(result.env.ANALYTICS_INGESTION_FLUSH_MS, 1000);
  assert.equal(result.env.DB_POOL_MAX, undefined);
  assert.ok(result.configurationUnavailable.length > 0);
  assert.ok(!JSON.stringify(result).includes('never-publish'));
});

test('missing numeric configuration is not recorded as zero', () => {
  const result = summarizeWorkload(deployment({ env: [
    { name: 'DB_POOL_MAX', valueFrom: { secretKeyRef: { name: 'settings', key: 'pool' } } },
    { name: 'ANALYTICS_PURGE_MAX_BATCHES', value: '' },
  ] }));
  assert.deepEqual(result.env, {});
});

test('a missing cluster layer leaves environment capture partial', () => {
  const record = buildEnvironmentRecord({
    observed: { api: { status: 'observed' }, generator: { status: 'observed' } },
    sources: { kubernetes: { status: 'observed' }, generator: { status: 'observed' } },
  });
  assert.equal(record.status, 'partial');
});
