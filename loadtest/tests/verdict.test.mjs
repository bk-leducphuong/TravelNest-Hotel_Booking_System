import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  buildEnvironmentRecord,
  validateEnvironment,
} from "../lib/telemetry/environment.mjs";
import {
  buildVerdict,
  correctnessFromVerification,
  environmentFromRecord,
  evidenceFromEnvironment,
  evidenceFromSignals,
  performanceFromSummary,
} from "../lib/analysis/verdict.mjs";

const SCRIPT = path.resolve(
  import.meta.dirname,
  "..",
  "scripts",
  "analysis/run-verdict.mjs",
);

const summary = (status, reasons = []) => ({ verdict: { status, reasons } });

function environment({
  status = "complete",
  telemetry = { api: "observed", mysql: "observed" },
} = {}) {
  const observed = {
    api: { status: "observed", replicas: 1 },
    worker: { status: "observed", replicas: 1 },
    mysql: { status: "observed", replicas: 1 },
    redis: { status: "observed", replicas: 1 },
    node: { status: "observed", name: "n1" },
    generator: { status: "observed", name: "k6" },
  };
  return buildEnvironmentRecord({
    observed,
    sources: {
      kubernetes: {
        status: status === "complete" ? "observed" : "unavailable",
        detail: status === "complete" ? null : "kubectl missing",
      },
      generator: { status: "observed" },
    },
    telemetry,
  });
}

test("performance mirrors the normalized summary verdict and keeps its reasons", () => {
  assert.equal(performanceFromSummary(summary("pass")).status, "pass");
  assert.equal(performanceFromSummary(summary("fail")).status, "fail");
  assert.equal(
    performanceFromSummary(
      summary("inconclusive", [{ code: "dropped-iterations", message: "x" }]),
    ).reasons[0],
    "x",
  );
  assert.equal(performanceFromSummary(null).status, "inconclusive");
});

test("correctness is inconclusive when a write suite lacks verification", () => {
  assert.equal(correctnessFromVerification(null).status, "not-applicable");
  assert.equal(
    correctnessFromVerification(null, { required: true }).status,
    "inconclusive",
  );
  assert.equal(
    correctnessFromVerification({ ok: true, checks: [] }).status,
    "pass",
  );

  const failed = correctnessFromVerification({
    ok: false,
    checks: [
      {
        id: "inventory-reconciles",
        ok: false,
        message: "held + booked > total",
      },
      { id: "no-double-release", ok: true },
    ],
  });
  assert.equal(failed.status, "fail");
  assert.match(failed.reasons[0], /inventory-reconciles/);
});

test("environment fails on declared/observed mismatch and is inconclusive when unverified", () => {
  assert.equal(
    environmentFromRecord(null, validateEnvironment).status,
    "inconclusive",
  );

  const clean = environment();
  assert.equal(
    environmentFromRecord(clean, validateEnvironment).status,
    "pass",
  );

  const partial = environment({ status: "partial" });
  assert.equal(
    environmentFromRecord(partial, validateEnvironment).status,
    "inconclusive",
  );
  assert.match(
    environmentFromRecord(partial, validateEnvironment).reasons[0],
    /partial/,
  );

  const mismatch = buildEnvironmentRecord({
    declared: { replicas: 2 },
    observed: { api: { status: "observed", replicas: 1 } },
    sources: {
      kubernetes: { status: "observed" },
      generator: { status: "observed" },
    },
  });
  const verdict = environmentFromRecord(mismatch, validateEnvironment);
  assert.equal(verdict.status, "fail");
  assert.match(verdict.reasons[0], /replicas/);

  const invalid = { ...clean, status: "green" };
  assert.equal(
    environmentFromRecord(invalid, validateEnvironment).status,
    "inconclusive",
  );
});

test("evidence names the missing telemetry layers instead of assuming zero usage", () => {
  assert.equal(evidenceFromEnvironment(null).status, "inconclusive");
  const missingMysql = environment({
    telemetry: { api: "observed", mysql: "unavailable" },
  });
  const verdict = evidenceFromEnvironment(missingMysql);
  assert.equal(verdict.status, "inconclusive");
  assert.match(verdict.reasons[0], /mysql/);
  assert.equal(evidenceFromEnvironment(environment()).status, "pass");
});

test("evidence combines the API status with the telemetry summary", () => {
  const env = environment({ telemetry: { api: "observed" } });
  const observed = {
    sources: { mysql: { status: "observed" }, worker: { status: "observed" } },
  };
  assert.equal(
    evidenceFromSignals({ environment: env, telemetry: observed }).status,
    "pass",
  );

  const missingMysql = {
    sources: { mysql: { status: "unavailable", detail: "boom" } },
  };
  const verdict = evidenceFromSignals({
    environment: env,
    telemetry: missingMysql,
  });
  assert.equal(verdict.status, "inconclusive");
  assert.match(verdict.reasons[0], /mysql/);

  assert.equal(evidenceFromSignals({}).status, "inconclusive");
});

test("overall precedence is fail > inconclusive > pass, with caveats on unexplained passes", () => {
  const perfPass = { status: "pass" };

  const correctnessFail = buildVerdict({
    dimensions: {
      performance: perfPass,
      correctness: { status: "fail", reasons: ["inventory oversold"] },
      environment: { status: "pass" },
      evidence: { status: "pass" },
    },
  });
  assert.equal(correctnessFail.overall.status, "fail");
  assert.match(correctnessFail.overall.reasons[0], /correctness/);

  const unresolved = buildVerdict({
    dimensions: {
      performance: perfPass,
      correctness: {
        status: "inconclusive",
        reasons: ["verification missing"],
      },
      environment: { status: "pass" },
      evidence: { status: "pass" },
    },
  });
  assert.equal(unresolved.overall.status, "inconclusive");

  const unexplained = buildVerdict({
    dimensions: {
      performance: perfPass,
      correctness: { status: "not-applicable" },
      environment: { status: "pass" },
      evidence: {
        status: "inconclusive",
        reasons: ["telemetry not observed: mysql"],
      },
    },
  });
  assert.equal(unexplained.overall.status, "pass");
  assert.match(unexplained.caveats.join(" "), /unverified/);
  assert.match(unexplained.caveats.join(" "), /no correctness verification/);

  const invalid = buildVerdict({
    dimensions: {
      performance: perfPass,
      correctness: { status: "pass" },
      environment: { status: "fail", reasons: ["declared replicas=2"] },
      evidence: { status: "pass" },
    },
  });
  assert.equal(invalid.overall.status, "fail");
});

function runDirWith(files) {
  const dir = mkdtempSync(path.join(tmpdir(), "tn-verdict-"));
  for (const [name, value] of Object.entries(files)) {
    writeFileSync(path.join(dir, name), `${JSON.stringify(value, null, 2)}\n`);
  }
  return dir;
}

test("CLI writes verdict.json and keeps correctness not-applicable for a read run", () => {
  const dir = runDirWith({
    "manifest.json": { runId: "read-1", suite: "read" },
    "summary.json": summary("pass"),
    "environment.json": environment(),
  });

  execFileSync(process.execPath, [SCRIPT, "--run-dir", dir], {
    encoding: "utf8",
  });
  const verdict = JSON.parse(
    readFileSync(path.join(dir, "verdict.json"), "utf8"),
  );

  assert.equal(verdict.runId, "read-1");
  assert.equal(verdict.overall.status, "pass");
  assert.equal(verdict.dimensions.correctness.status, "not-applicable");
  assert.equal(verdict.dimensions.evidence.status, "pass");
  const manifest = JSON.parse(
    readFileSync(path.join(dir, "manifest.json"), "utf8"),
  );
  assert.equal(manifest.artifacts.verdict, "verdict.json");
});

test("CLI marks a write run without verification inconclusive", () => {
  const dir = runDirWith({
    "manifest.json": { runId: "contention-1", suite: "contention" },
    "summary.json": summary("pass"),
    "environment.json": environment(),
  });

  execFileSync(process.execPath, [SCRIPT, "--run-dir", dir], {
    encoding: "utf8",
  });
  const verdict = JSON.parse(
    readFileSync(path.join(dir, "verdict.json"), "utf8"),
  );
  assert.equal(verdict.dimensions.correctness.status, "inconclusive");
  assert.equal(verdict.overall.status, "inconclusive");
});

test("CLI still produces a verdict when diagnostic artifacts are missing", () => {
  const dir = runDirWith({ "manifest.json": { runId: "bare", suite: "read" } });
  execFileSync(process.execPath, [SCRIPT, "--run-dir", dir], {
    encoding: "utf8",
  });

  const verdict = JSON.parse(
    readFileSync(path.join(dir, "verdict.json"), "utf8"),
  );
  assert.equal(verdict.dimensions.performance.status, "inconclusive");
  assert.equal(verdict.dimensions.environment.status, "inconclusive");
  assert.equal(verdict.overall.status, "inconclusive");
});
