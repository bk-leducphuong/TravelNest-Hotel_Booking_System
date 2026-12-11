import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  buildDashboard,
  validateDashboard,
} from "../dashboard/build-dashboard.mjs";

const DASHBOARD_DIR = path.resolve(import.meta.dirname, "..", "dashboard");

test("the builder renders the curated dataset without local run artifacts", () => {
  const data = buildDashboard({
    resultsRoot: path.join(DASHBOARD_DIR, "does-not-exist"),
  });
  const validation = validateDashboard(data);

  assert.equal(validation.ok, true);
  assert.equal(data.program.facts.length, 8);
  assert.equal(data.capacity.configs.length, 4);
  assert.equal(data.capacity.points.length, 15);
  assert.equal(data.incident.primary.timeline.length, 10);
  assert.equal(data.incident.vm.runId, "p1-vm-telemetry-20261211");
  assert.equal(data.correctness.payouts.cases.length, 0);
  assert.ok(
    data.meta.sources.some(
      (source) => source.name === "P2 capacity" && source.status === "curated",
    ),
  );
});

test("the committed dashboard dataset is valid and keeps the evidence statuses", () => {
  const file = path.join(DASHBOARD_DIR, "data", "dashboard.json");
  const data = JSON.parse(readFileSync(file, "utf8"));
  const validation = validateDashboard(data);

  assert.equal(validation.ok, true);
  assert.equal(data.correctness.payouts.paidPayouts, 9);
  assert.equal(data.correctness.payouts.transferEffects, 9);
  assert.equal(data.correctness.mixed.parentOk, true);
  assert.equal(data.incident.vm.verdicts.evidence, "pass");
  assert.equal(data.incident.vm.verdicts.performance, "fail");
  assert.equal(data.incident.vm.sources.node, "unavailable");
  assert.equal(data.correctness.telemetry.vm.sources.node, "unavailable");
});

test("the builder rejects a dataset with no schema or facts", () => {
  const result = validateDashboard({ schemaVersion: 2, program: { facts: [] } });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.includes("schemaVersion")));
  assert.ok(result.errors.some((error) => error.includes("facts")));
});
