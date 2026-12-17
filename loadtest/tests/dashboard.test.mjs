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

test('latest VM evidence preserves the provisional 90/s conclusion and failed 120/s soak', () => {
  const data = buildDashboard({ resultsRoot: path.join(DASHBOARD_DIR, 'does-not-exist') });
  const { vm } = data.latest;
  assert.equal(vm.sourceStatus, 'curated');
  assert.equal(vm.operatingStatus, 'provisional');
  assert.match(vm.caveat, /1 of 3/);
  assert.match(vm.caveat, /610 and 91/);
  const soaks = vm.rows.filter((row) => row.rate === 90 && row.duration === '2 h');
  assert.deepEqual(soaks.map((row) => [row.verdict, row.dropped]), [['pass', 0], ['inconclusive', 610], ['inconclusive', 91]]);
  assert.deepEqual(vm.rows.filter((row) => row.id.startsWith('diagnostic-')).map((row) => row.executions), [2, 2, 3]);
  assert.equal(vm.rows.find((row) => row.id === 'soak-120').verdict, 'fail');
  assert.equal(vm.rows.find((row) => row.id === 'soak-120').dropped, 6403);
});

test('curated clone fallback retains the original mixed failure and separate post-retry pass', () => {
  const data = buildDashboard({ resultsRoot: path.join(DASHBOARD_DIR, 'does-not-exist') });
  const mixed = data.latest.mixed;
  assert.equal(mixed.sourceStatus, 'curated');
  assert.equal(mixed.parentOk, false);
  assert.equal(mixed.refund.requestVerdict, 'fail');
  assert.equal(mixed.refund.failedRequests, 4);
  assert.equal(mixed.followUp.ok, true);
  assert.equal(mixed.followUp.cancelledBookings, 8);
  assert.equal(mixed.followUp.checks, 111);
  assert.equal(mixed.standalone.requestVerdict, 'fail');
  assert.equal(mixed.standalone.cancelledBookings, 4);
  assert.match(mixed.fixStatus, /clean p10-mixed-15m-c now pass/);
  assert.equal(data.runs.find((run) => run.id === mixed.parentId).verdict, 'fail');
  assert.equal(data.correctness.mixed.parentId, 'p7-mixed-financial5');
});

test('a successful later verification artifact cannot turn failed refund requests into a pass', async (t) => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const root = mkdtempSync(path.join(tmpdir(), 'tn-dashboard-p9-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const parent = path.join(root, 'p9-mixed-15m-b');
  const refund = path.join(parent, 'refund', 'first-attempt');
  mkdirSync(refund, { recursive: true });
  writeFileSync(path.join(parent, 'mixed.json'), JSON.stringify({ ok: false, children: [{ name: 'refund', ok: false, exitCode: 99 }] }));
  writeFileSync(path.join(refund, 'summary.json'), JSON.stringify({ verdict: { status: 'fail' } }));
  writeFileSync(path.join(refund, 'verification.json'), JSON.stringify({ ok: true, checks: [{ id: 'follow-up', ok: true }], summary: { expectedBookings: 8, cancelledBookings: 8, refunds: 8, providerEffects: 8 } }));
  const data = buildDashboard({ resultsRoot: root });
  assert.equal(data.latest.mixed.sourceStatus, 'local');
  assert.equal(data.latest.mixed.parentOk, false);
  assert.equal(data.latest.mixed.refund.requestVerdict, 'fail');
  assert.equal(data.latest.mixed.followUp.ok, true);
  assert.equal(data.latest.mixed.followUp.checks, 1);
  assert.equal(data.runs.find((run) => run.id === 'p9-mixed-15m-b').verdict, 'fail');
  assert.equal(validateDashboard(data).ok, true);
  data.latest.mixed.parentOk = true;
  assert.equal(validateDashboard(data).ok, false);
});

test('latest UI renders the caveat and both refund stages without rewriting historical results', async () => {
  const { runInNewContext } = await import('node:vm');
  const elements = new Map();
  const dashboard = JSON.parse(readFileSync(path.join(DASHBOARD_DIR, 'data/dashboard.json'), 'utf8'));
  const document = { querySelector: (selector) => {
    if (!elements.has(selector)) elements.set(selector, {});
    return elements.get(selector);
  } };
  const source = readFileSync(path.join(DASHBOARD_DIR, 'app.js'), 'utf8').replace(/\nload\(\);\s*$/, '');
  runInNewContext(source + '\nstate.data = dashboard; renderLatestHighlights(); renderLatestEvidence();', { window: {}, document, dashboard });
  assert.match(elements.get('#latest-vm-caveat').textContent, /provisional/);
  assert.match(elements.get('#latest-vm-table tbody').innerHTML, /610/);
  assert.match(elements.get('#latest-vm-table tbody').innerHTML, /inconclusive/);
  assert.match(elements.get('#latest-mixed-badges').innerHTML, /parent fail/);
  assert.match(elements.get('#latest-mixed-metrics').innerHTML, /109\.5 ms/);
  assert.match(elements.get('#latest-mixed-metrics').innerHTML, /43\.4 ms/);
  assert.match(elements.get('#latest-mixed-stages tbody').innerHTML, /4\/8 concurrent cancellations/);
  assert.match(elements.get('#latest-mixed-stages tbody').innerHTML, /post-retry only/);
  assert.match(elements.get('#latest-mixed-fix').textContent, /now pass/);
  assert.match(elements.get('#post-fix-stages tbody').innerHTML, /0 drops/);
  assert.match(elements.get('#post-fix-history tbody').innerHTML, /22 drops/);
  assert.match(elements.get('#post-fix-history tbody').innerHTML, /45 drops/);
  assert.match(elements.get('#post-fix-history tbody').innerHTML, /inconclusive/);
  assert.match(elements.get('#post-fix-stages tbody').innerHTML, /111 checks, 0 failed/);
  assert.match(elements.get('#post-fix-context').textContent, /supporting host contention/);
  assert.equal(dashboard.correctness.mixed.parentOk, true);
  assert.equal(dashboard.incident.vm.sources.node, 'unavailable');
});


test('P10 fallback preserves the clean pass and earlier failed parents', () => {
  const data = buildDashboard({ resultsRoot: path.join(DASHBOARD_DIR, 'does-not-exist') });
  const post = data.latest.postFix;
  assert.equal(post.sourceStatus, 'curated');
  assert.equal(post.parentOk, true);
  for (const row of [post.standalone, post.refund]) {
    assert.equal(row.requestVerdict, 'pass');
    assert.equal(row.verificationOk, true);
    assert.equal(row.cancelledBookings, 8);
    assert.equal(row.checks, 111);
    assert.equal(row.failedChecks, 0);
  }
  assert.equal(post.hold.drainSeconds, 33);
  assert.equal(post.browsing.dropped, 0);
  assert.equal(post.browsing.verdict, 'pass');
  assert.equal(post.browsing.latencyThresholdsPass, true);
  assert.equal(data.runs.find((row) => row.id === post.parentId).verdict, 'pass');
  assert.deepEqual(post.previousRuns.map((row) => [row.parentOk, row.dropped]), [[false, 22], [false, 45]]);
  post.browsing.dropped = 1;
  assert.equal(validateDashboard(data).ok, false);
});

test('P10 local artifact verdicts override curated defaults without exposing raw identities', async (t) => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const root = mkdtempSync(path.join(tmpdir(), 'tn-dashboard-p10-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const parent = path.join(root, 'p10-mixed-15m-c');
  mkdirSync(path.join(parent, 'browsing'), { recursive: true });
  mkdirSync(path.join(parent, 'refund'), { recursive: true });
  writeFileSync(path.join(parent, 'mixed.json'), JSON.stringify({ ok: false, secretIdentity: 'private-sentinel' }));
  writeFileSync(path.join(parent, 'browsing', 'summary.json'), JSON.stringify({
    verdict: { status: 'inconclusive' }, achieved: { droppedIterations: 7 },
    thresholds: [{ metric: 'http_req_duration{name:search-hotels}', ok: true }],
    endpoints: [{ name: 'search-hotels', latencyMs: { p95: 100 } }],
  }));
  writeFileSync(path.join(parent, 'refund', 'verification.json'), JSON.stringify({
    ok: false, checks: [{ ok: false, id: 'private-sentinel' }], summary: { cancelledBookings: 7 },
  }));
  const post = buildDashboard({ resultsRoot: root }).latest.postFix;
  assert.equal(post.sourceStatus, 'local');
  assert.equal(post.parentOk, false);
  assert.equal(post.browsing.dropped, 7);
  assert.equal(post.refund.verificationOk, false);
  assert.equal(post.refund.cancelledBookings, 7);
  assert.equal(post.refund.failedChecks, 1);
  assert.equal(JSON.stringify(post).includes('private-sentinel'), false);
});
