import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  emptyFaults,
  finishFault,
  pendingFaults,
  startFault,
  validateFaults,
} from "../lib/telemetry/faults.mjs";

const SCRIPT = path.resolve(
  import.meta.dirname,
  "..",
  "scripts",
  "telemetry/record-fault.mjs",
);

test("a fault records its target, intended impact and start/end", () => {
  const started = startFault(emptyFaults("run-1"), {
    action: "restart one api replica",
    target: "deployment/api",
    expectedImpact: "one replica unavailable",
    requestedAt: new Date("2026-12-06T10:00:00.000Z"),
  });
  assert.equal(started.faults.length, 1);
  assert.equal(started.faults[0].startedAt, "2026-12-06T10:00:00.000Z");
  assert.equal(started.faults[0].outcome, "pending");
  assert.equal(pendingFaults(started).length, 1);

  const finished = finishFault(started, {
    id: started.faults[0].id,
    endedAt: new Date("2026-12-06T10:00:30.000Z"),
    outcome: "observed",
  });
  assert.equal(finished.faults[0].endedAt, "2026-12-06T10:00:30.000Z");
  assert.equal(finished.faults[0].outcome, "observed");
  assert.equal(pendingFaults(finished).length, 0);
  assert.equal(validateFaults(finished).ok, true);
});

test("an end before the start is rejected", () => {
  const started = startFault(emptyFaults("run-1"), {
    action: "worker restart",
    requestedAt: new Date("2026-12-06T10:00:00.000Z"),
  });
  const finished = finishFault(started, {
    id: started.faults[0].id,
    endedAt: new Date("2026-12-06T09:59:00.000Z"),
  });
  const validation = validateFaults(finished);
  assert.equal(validation.ok, false);
  assert.match(validation.errors.join(" "), /before startedAt/);
});

test("the CLI starts and closes a fault in one artifact", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "tn-fault-"));
  execFileSync(process.execPath, [
    SCRIPT,
    "--run-dir",
    dir,
    "--action",
    "provider disruption",
    "--target",
    "provider-sim",
    "--expected-impact",
    "refund backoff",
  ]);
  const started = JSON.parse(
    readFileSync(path.join(dir, "faults.json"), "utf8"),
  );
  assert.equal(started.faults.length, 1);
  assert.equal(started.faults[0].action, "provider disruption");

  execFileSync(process.execPath, [
    SCRIPT,
    "--run-dir",
    dir,
    "--id",
    started.faults[0].id,
    "--outcome",
    "observed",
    "--detail",
    "provider recovered after 20s",
  ]);
  const finished = JSON.parse(
    readFileSync(path.join(dir, "faults.json"), "utf8"),
  );
  assert.equal(finished.faults[0].outcome, "observed");
  assert.equal(finished.faults[0].detail, "provider recovered after 20s");
});
