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
  const result = validateDashboard({
    schemaVersion: 2,
    program: { facts: [] },
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.includes("schemaVersion")));
  assert.ok(result.errors.some((error) => error.includes("facts")));
});

test("evidence server serves cited reports and refuses private or malformed paths", async () => {
  const { createDashboardServer } = await import("../dashboard/serve.mjs");
  const server = createDashboardServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const origin = `http://127.0.0.1:${server.address().port}`;
    const data = JSON.parse(
      readFileSync(path.join(DASHBOARD_DIR, "data/dashboard.json"), "utf8"),
    );
    const citations = [
      ...data.program.reports.map((r) => r.path),
      ...data.program.checklist.map((r) => r.report),
    ];
    for (const file of new Set(citations)) {
      const response = await fetch(`${origin}/evidence/${file}`);
      assert.equal(response.status, 200, file);
      assert.match(await response.text(), /\S/, file);
    }
    for (const file of [
      "server/.env.development",
      "loadtest/results/private.md",
      "loadtest/reports/../results/private.md",
    ]) {
      assert.equal(
        (await fetch(`${origin}/evidence/${file}`)).status,
        403,
        file,
      );
    }
    assert.equal((await fetch(`${origin}/%ZZ`)).status, 400);
    assert.equal((await fetch(`${origin}/report.html`)).status, 200);
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

test("report references resolve within published documentation only", async () => {
  const { evidenceLink } = await import("../dashboard/evidence.mjs");
  const report = "loadtest/reports/2026-12-11-program-completion.md";
  assert.equal(
    evidenceLink("../../RESULTS.md", report),
    "./report.html?path=RESULTS.md",
  );
  assert.equal(
    evidenceLink(
      "./2026-12-10-p7-endurance-soak.md#endurance-conclusion",
      report,
    ),
    "./report.html?path=loadtest%2Freports%2F2026-12-10-p7-endurance-soak.md#endurance-conclusion",
  );
  assert.equal(evidenceLink("../../server/.env.development", report), null);
  assert.equal(evidenceLink("javascript:alert(1)", report), null);
  assert.equal(evidenceLink("https://example.com/RESULTS.md", report), null);
});

test('mixed failures plot at their offered rates and lane ticks share the point scale', async () => {
  const { runInNewContext } = await import('node:vm');
  const charts = new Map();
  const elements = new Map();
  class ChartCapture {
    static defaults = { font: {} };
    static register() {}
    constructor(canvas, config) { charts.set(canvas.id, config); }
  }
  const source = readFileSync(path.join(DASHBOARD_DIR, 'app.js'), 'utf8');
  const dashboard = JSON.parse(readFileSync(path.join(DASHBOARD_DIR, 'data/dashboard.json'), 'utf8'));
  const document = {
    getElementById: (id) => ({ id }),
    querySelector: (selector) => {
      if (!elements.has(selector)) elements.set(selector, {});
      return elements.get(selector);
    },
  };
  runInNewContext(source.replace(/\nload\(\);\s*$/, '') + '\nstate.data = dashboard; renderCapacity(); renderCapacityCharts();', {
    window: { Chart: ChartCapture }, document, dashboard,
  });
  const chart = charts.get('capacity-p95');
  const failures = chart.data.datasets.find((series) => series.label === 'mixed-run failure').data;
  assert.equal(failures.length, 2);
  for (const point of failures) {
    assert.equal(point.x, point.rate);
    assert.equal(point.y, point.mixedFailureP95);
    const tooltip = chart.options.plugins.tooltip.callbacks.label({ raw: point });
    assert.match(tooltip[0], new RegExp(point.y >= 1000 ? 's' : 'ms'));
    assert.equal(point.p95Ms, point.y);
  }
  const lanes = elements.get('#capacity-lanes').innerHTML;
  assert.ok(lanes.includes(`left:${(200 / 220) * 100}%">200</span>`));
  assert.ok(lanes.includes('left:100%">220</span>'));
});
