import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const SCRIPT = path.resolve(
  import.meta.dirname,
  "..",
  "scripts",
  "telemetry/attach-telemetry.mjs",
);

test("attach copies collector files, summarizes the run window and links the artifact", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "tn-attach-"));
  const runDir = path.join(dir, "run");
  const manifest = {
    runId: "r1",
    startedAt: "2026-12-06T10:00:00.000Z",
    finishedAt: "2026-12-06T10:05:00.000Z",
    artifacts: { telemetry: null },
  };
  mkdirSync(runDir, { recursive: true });
  writeFileSync(path.join(runDir, "manifest.json"), JSON.stringify(manifest));
  const file = path.join(dir, "telemetry.jsonl");
  writeFileSync(
    file,
    [
      {
        ts: "2026-12-06T10:01:00.000Z",
        source: "mysql",
        body: "Uptime\t10\nThreads_running\t2",
      },
      {
        ts: "2026-12-06T10:02:00.000Z",
        source: "redis",
        body: "used_memory:1024\nconnected_clients:3",
      },
      {
        ts: "2026-12-06T09:59:00.000Z",
        source: "redis",
        body: "used_memory:999999",
      },
    ]
      .map((line) => JSON.stringify(line))
      .join("\n"),
  );

  execFileSync(process.execPath, [SCRIPT, "--run-dir", runDir, file], {
    encoding: "utf8",
  });

  const summaryPath = path.join(runDir, "telemetry", "summary.json");
  assert.equal(existsSync(summaryPath), true);
  const summary = JSON.parse(readFileSync(summaryPath, "utf8"));
  assert.equal(summary.sources.mysql.status, "observed");
  assert.equal(summary.sources.redis.status, "observed");
  // The 09:59 sample is outside the manifest window.
  assert.equal(summary.sources.redis.usedMemoryMaxMb < 1, true);
  assert.deepEqual(summary.missing, [
    "api",
    "worker",
    "containers",
    "node",
    "pods",
    "generator",
  ]);

  const patched = JSON.parse(
    readFileSync(path.join(runDir, "manifest.json"), "utf8"),
  );
  assert.equal(patched.artifacts.telemetry, "telemetry/");
});

test("attach fails on invalid JSONL instead of writing a partial summary", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "tn-attach-"));
  const runDir = path.join(dir, "run");
  mkdirSync(runDir, { recursive: true });
  writeFileSync(
    path.join(runDir, "manifest.json"),
    JSON.stringify({ runId: "r2", startedAt: null, finishedAt: null }),
  );
  const file = path.join(dir, "bad.jsonl");
  writeFileSync(file, '{"source":"mysql"}\nnot json\n');

  assert.throws(() =>
    execFileSync(process.execPath, [SCRIPT, "--run-dir", runDir, file], {
      encoding: "utf8",
    }),
  );
});
