import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  MANIFEST_SCHEMA_VERSION,
  buildManifest,
  finalizeManifest,
  statusForOutcome,
} from "../lib/manifest.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..");
const RUN_RECORD = path.join(
  REPO_ROOT,
  "loadtest",
  "scripts",
  "run/run-record.mjs",
);

function config(runDir = "/tmp/run-x") {
  return {
    runId: "run-x",
    suite: { name: "read" },
    profile: "capacity",
    target: {
      name: "local",
      baseUrl: "http://api.travelnest.local:8080",
      keycloakUrl: null,
      productionSecrets: false,
      network: null,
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
    k6: { image: "grafana/k6:0.54.0" },
    generator: { name: "local" },
    paths: { runDir },
    secrets: {
      productionFallback: false,
      bypassToken: false,
      authToken: false,
      stripeKey: false,
    },
  };
}

test("a new manifest carries the schema version and a null environment artifact", () => {
  const manifest = buildManifest({ config: config() });
  assert.equal(manifest.schemaVersion, MANIFEST_SCHEMA_VERSION);
  assert.equal(manifest.artifacts.environment, null);
  assert.equal(manifest.artifacts.verdict, null);
  assert.equal(manifest.artifacts.verification, null);
  assert.equal(manifest.deployment.verified, false);
});

test("finalizeManifest keeps artifacts untouched and records the outcome", () => {
  const manifest = buildManifest({ config: config() });
  manifest.artifacts.environment = "environment.json";
  const finished = finalizeManifest(manifest, {
    status: "completed",
    exitCode: 0,
  });
  assert.equal(finished.status, "completed");
  assert.equal(finished.artifacts.environment, "environment.json");
  assert.equal(statusForOutcome({ exitCode: 99 }), "failed");
  assert.equal(
    statusForOutcome({ exitCode: 130, interrupted: true }),
    "interrupted",
  );
});

test("run-record finish links environment.json when the capture exists", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "tn-manifest-"));
  const runDir = path.join(dir, "run");
  const manifest = buildManifest({ config: config(runDir) });

  execFileSync(
    process.execPath,
    [RUN_RECORD, "begin", "--run-dir", runDir, "--config", "-"],
    {
      input: JSON.stringify({
        config: { ...config(runDir), paths: { runDir } },
      }),
      encoding: "utf8",
    },
  );
  writeFileSync(path.join(runDir, "environment.json"), '{"schemaVersion":1}\n');
  execFileSync(process.execPath, [
    RUN_RECORD,
    "finish",
    "--run-dir",
    runDir,
    "--status",
    "completed",
    "--exit-code",
    "0",
  ]);

  const finished = JSON.parse(
    readFileSync(path.join(runDir, "manifest.json"), "utf8"),
  );
  assert.equal(finished.artifacts.environment, "environment.json");
  assert.equal(finished.status, "completed");

  // An older manifest without the field still finalizes: artifacts merge, they
  // do not have to match the current schema exactly.
  delete manifest.artifacts.environment;
  const legacy = finalizeManifest(manifest, { status: "failed", exitCode: 99 });
  assert.equal(legacy.artifacts.environment, undefined);
  assert.equal(legacy.status, "failed");
});
