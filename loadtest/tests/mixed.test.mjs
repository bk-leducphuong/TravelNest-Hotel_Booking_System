import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import test from "node:test";

const SCRIPT = path.resolve(
  import.meta.dirname,
  "..",
  "scripts",
  "run/run-mixed.mjs",
);

test("the mixed runner plans declared child workloads and starts nothing on dry-run", () => {
  const output = execFileSync(
    process.execPath,
    [
      SCRIPT,
      "--target",
      "local",
      "--browsing-rate",
      "20",
      "--browsing-duration",
      "5m",
      "--hold-expiry-fixture",
      "fixture.json",
      "--count",
      "50",
      "--refund-fixture",
      "financial.json",
      "--dry-run",
    ],
    { encoding: "utf8" },
  );

  assert.match(output, /mixed plan/);
  assert.match(output, /browsing: .*run\.sh/);
  assert.match(output, /hold-expiry: .*run-hold-expiry\.mjs/);
  assert.match(output, /refund: .*run-refund\.sh/);
  assert.match(output, /nothing was started/);
});

test("the mixed runner refuses an implicit target", () => {
  assert.throws(() =>
    execFileSync(process.execPath, [SCRIPT, "--dry-run"], {
      encoding: "utf8",
      stdio: "pipe",
    }),
  );
});
