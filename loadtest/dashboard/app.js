const DATA_URL = "./data/dashboard.json";
const Chart = window.Chart;

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

const state = {
  data: null,
  view: "overview",
  phase: "all",
  rendered: new Set(),
  charts: new Map(),
};

const COLORS = {
  A: "#1f6f8b",
  B: "#7b5ea7",
  C: "#0f8a5f",
  D: "#b06a1b",
};
const RESULT_COLORS = {
  pass: "#0f8a5f",
  fail: "#b83a2f",
  mixed: "#a86b0a",
};
const RESULT_STYLES = {
  pass: "circle",
  fail: "rectRot",
  mixed: "rectRot",
};

function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function fmtInt(value) {
  if (value === null || value === undefined || value === "") return "n/a";
  const number = Number(value);
  return Number.isFinite(number) ? number.toLocaleString("en-US") : esc(value);
}

function fmtRate(value) {
  if (value === null || value === undefined || value === "") return "n/a";
  const number = Number(value);
  if (!Number.isFinite(number)) return esc(value);
  return `${number.toLocaleString("en-US", { maximumFractionDigits: 2 })}/s`;
}

function fmtMs(value) {
  if (value === null || value === undefined || value === "") return "n/a";
  const number = Number(value);
  if (!Number.isFinite(number)) return esc(value);
  if (number >= 1000) return `${(number / 1000).toFixed(number >= 10000 ? 1 : 2)} s`;
  return `${number < 100 ? number.toFixed(1) : Math.round(number)} ms`;
}

function fmtPct(value, digits = 2) {
  if (value === null || value === undefined || value === "") return "n/a";
  const number = Number(value);
  if (!Number.isFinite(number)) return esc(value);
  return `${(number * 100).toFixed(digits)}%`;
}

function fmtSeconds(value) {
  if (value === null || value === undefined || value === "") return "n/a";
  const number = Number(value);
  if (!Number.isFinite(number)) return esc(value);
  return `${number.toFixed(number >= 100 ? 0 : 1)} s`;
}

function statusClass(status) {
  const value = String(status ?? "").toLowerCase();
  if (value.includes("pass") && value.includes("fail")) return "mixed";
  if (value.includes("incident")) return "fail";
  if (value.includes("mixed") || value.includes("inconclusive")) return "mixed";
  if (value.includes("fail")) return "fail";
  if (value.includes("pass") || value === "observed" || value === "ok") return "pass";
  return "muted";
}

function badge(status, { incident = false } = {}) {
  const text = status === null || status === undefined ? "n/a" : String(status);
  const split = text.toLowerCase().includes("pass") && text.toLowerCase().includes("fail");
  const cls = split ? "mixed" : incident ? "fail" : statusClass(text);
  return `<span class="badge badge-${cls}">${esc(text)}</span>`;
}

function sourceBadge(status) {
  if (status === "observed") return '<span class="source-observed">observed</span>';
  if (status === "unavailable") return '<span class="source-unavailable">unavailable</span>';
  return `<span class="muted">${esc(status ?? "n/a")}</span>`;
}

function reportHref(file) {
  if (!file) return "#";
  return `./report.html?path=${encodeURIComponent(file)}`;
}

function metric(label, value, note = "") {
  return `
    <div class="metric">
      <span class="metric-label">${esc(label)}</span>
      <span class="metric-value">${value}</span>
      ${note ? `<span class="metric-note">${esc(note)}</span>` : ""}
    </div>`;
}

function renderHero() {
  const { data } = state;
  const program = data.program;
  $("#title").textContent = program.title ?? "Load-test evidence";
  $("#summary").textContent = program.summary ?? "";
  $("#scope").textContent = program.scope ?? "";
  $("#hero-meta").innerHTML = [
    "Lab only",
    `Updated ${esc(program.updated ?? "n/a")}`,
    `${data.runs.length} run entries`,
    "P0–P10",
    "90/s provisional",
    "P10 clean mixed pass",
  ]
    .map((item) => `<span class="hero-chip">${esc(item)}</span>`)
    .join("");
  $("#overview-meta").textContent = `${data.runs.length} run entries · ${data.program.checklist.length} evidence checklist entries · limitations remain`;
  $("#footer-note").textContent =
    `Generated ${new Date(data.generatedAt).toLocaleString("en-GB")} from local run artifacts and curated VM reports. ` +
    "Raw runs are gitignored. VM rates do not establish production capacity.";
}

function renderLatestHighlights() {
  const highlights = state.data.program.highlights ?? [];
  $('#latest-highlights').innerHTML = highlights.map((item) => `
    <article class="panel ${item.view === 'correctness' ? 'panel-red' : 'panel-amber'}">
      <h3>${esc(item.title)}</h3><p>${esc(item.text)}</p>
      <a href="#${esc(item.view)}">${esc(item.linkText)}</a>
    </article>`).join('');
}

function renderLatestEvidence() {
  const latest = state.data.latest;
  if (!latest) return;
  const { vm, mixed } = latest;
  const post = latest.postFix;
  if (post) {
    $('#post-fix-title').textContent = 'Fresh candidate: cancellation and clean mixed workload pass';
    $('#post-fix-summary').textContent = post.conclusion;
    $('#post-fix-candidate').textContent = `${post.candidate} ${post.environment}`;
    $('#post-fix-context').textContent = `${post.hostContext} Source: ${post.sourceStatus === 'local' ? 'local artifacts' : 'curated snapshot; raw artifacts absent'}.`;
    $('#post-fix-report').href = reportHref(post.sourceReport);
    const refundRow = (label, row) => `<tr><td>${esc(label)}</td><td>${badge(row.requestVerdict)} HTTP / ${badge(row.verificationOk ? 'pass' : 'fail')} verification</td><td>${esc(row.cancelledBookings)}/${esc(row.expectedBookings)} cancelled; ${esc(row.refunds)} refunds; ${esc(row.providerEffects)} provider effects; ${esc(row.checks)} checks, ${esc(row.failedChecks)} failed; ${esc(row.dropped)} drops.</td></tr>`;
    $('#post-fix-stages tbody').innerHTML = `
      <tr><td>Mixed parent</td><td>${badge(post.parentOk === false ? 'fail' : post.parentOk === true ? 'pass' : 'unknown')}</td><td>${post.parentOk === true ? 'All three children exited 0; browsing met zero-drop and all latency thresholds.' : 'One or more children did not pass; business checks do not override the parent verdict.'}</td></tr>
      ${refundRow('Standalone eight-way cancellation', post.standalone)}
      ${refundRow('Mixed eight-way cancellation', post.refund)}
      <tr><td>Mixed hold expiry</td><td>${badge(post.hold.verdict)}</td><td>${esc(post.hold.released)}/${esc(post.hold.created)} released; ${esc(post.hold.unresolved)} unresolved; ${esc(post.hold.drainSeconds)} s drain.</td></tr>
      <tr><td>Mixed browsing · 15 min</td><td>${badge(post.browsing.verdict)}</td><td>${esc(post.browsing.rate)}/${esc(post.browsing.offeredRate)} requests/s; ${esc(post.browsing.dropped)} drops; ${esc(post.browsing.failureRate * 100)}% request failures; ${esc(post.browsing.checkRate * 100)}% checks. Latency thresholds: ${post.browsing.latencyThresholdsPass ? 'all pass' : 'not all pass'}.</td></tr>`;
    $('#post-fix-history tbody').innerHTML = (post.previousRuns ?? []).map((row) => `<tr><td>${esc(row.parentId)}</td><td>${badge(row.parentOk ? 'pass' : 'fail')}</td><td>${badge(row.browsingVerdict)}; ${esc(row.dropped)} drops; search p95 ${esc(row.searchP95Ms)} ms</td><td>Refund ${esc(row.refundVerdict)}; hold expiry ${esc(row.holdVerdict)}</td></tr>`).join('');
    $('#post-fix-latencies').textContent = post.browsing.endpoints.map((item) => `${item.name} p95 ${item.p95Ms} ms`).join(' · ');
  }

  const preciseLatency = (value) => value == null ? 'not supplied' : `${esc(value)} ms`;
  $('#latest-vm-caveat').textContent = vm.caveat;
  $('#latest-vm-environment').textContent = `${vm.environment} Source revision ${vm.sourceRevision}. ${vm.image}`;
  $('#latest-vm-provenance').textContent = `${vm.sourceNote} Batch prefix: ${vm.batchPrefix}*. ${vm.baseline}`;
  $('#latest-vm-diagnostics').textContent = vm.diagnosticsNote;
  $('#latest-vm-health').textContent = vm.healthNote;
  $('#latest-vm-table tbody').innerHTML = vm.rows.map((row) => `<tr>
    <td>${esc(row.label)}</td><td class="num">${fmtRate(row.rate)}</td>
    <td>${esc(row.executions)} × ${esc(row.duration)}</td><td>${badge(row.verdict)}</td>
    <td class="num">${fmtInt(row.dropped)}</td><td>${esc(row.latency)}</td><td>${esc(row.note)}</td>
  </tr>`).join('');
  $('#latest-vm-report').href = reportHref(latest.sourceReport);
  $('#latest-mixed-title').textContent = `Historical ${mixed.parentId} · ${mixed.duration} local mixed run`;
  $('#latest-mixed-badges').innerHTML = [
    badge(mixed.parentOk === false ? 'parent fail' : mixed.parentOk === true ? 'parent pass' : 'parent unknown'),
    badge(`refund HTTP: ${mixed.refund.requestVerdict}`),
    badge(mixed.followUp.ok ? 'post-retry reconciliation pass' : 'post-retry reconciliation fail'),
  ].join('');
  $('#latest-mixed-metrics').innerHTML = [
    metric('Mixed search p95', preciseLatency(mixed.browsing.p95Ms), `${fmtRate(mixed.browsing.rate)}; ${mixed.browsing.dropped} dropped`),
    metric('Control search p95', preciseLatency(mixed.control.p95Ms), `${mixed.duration}; ${mixed.control.dropped} dropped`),
    metric('Hold expiry', `${mixed.hold.released}/${mixed.hold.created}`, `drain ${fmtSeconds(mixed.hold.drainSeconds)}; ${mixed.hold.unresolved} unresolved`),
    metric('Original cancellation errors', `${mixed.refund.failedRequests}/${mixed.refund.attemptedCancellations}`, 'HTTP 500; original refund run failed'),
  ].join('');
  $('#latest-mixed-stages tbody').innerHTML = `
    <tr><td>Original mixed execution</td><td>${badge('fail')}</td><td>${esc(mixed.refund.failureReason)} Browsing and holds passed.</td></tr>
    <tr><td>Stored original refund verdict</td><td>${badge(mixed.refund.recordedCorrectnessVerdict)}</td><td>The original verdict file remains failed; the later verification artifact is shown separately.</td></tr>
    <tr><td>Follow-up after separate retry</td><td>${badge(mixed.followUp.ok ? 'pass · post-retry only' : 'fail')}</td><td>${esc(mixed.followUp.cancelledBookings)}/${esc(mixed.followUp.expectedBookings)} cancelled; ${esc(mixed.followUp.refunds)} refunds; ${esc(mixed.followUp.providerEffects)} matching provider effects; ${esc(mixed.followUp.checks)} checks, ${esc(mixed.followUp.failedChecks)} failed. ${esc(mixed.followUp.note)}</td></tr>
    <tr><td>Separate ${esc(mixed.standalone.runId)}</td><td>${badge(mixed.standalone.requestVerdict)}</td><td>${esc(mixed.standalone.cancelledBookings)}/${esc(mixed.standalone.expectedBookings)} cancelled; ${esc(mixed.standalone.refunds)} refunds; ${esc(mixed.standalone.failedChecks)} verification check failed. ${esc(mixed.standalone.note)}</td></tr>`;
  $('#latest-mixed-limitations').textContent = `${mixed.environment} ${mixed.limitations} Source: ${mixed.sourceStatus === 'local' ? 'local artifacts' : 'curated snapshot; raw local artifacts absent'}.`;
  $('#latest-mixed-fix').textContent = mixed.fixStatus;
  $('#latest-mixed-report').href = reportHref(latest.sourceReport);
  $('#latest-incident-text').textContent = `${mixed.refund.failureReason} ${mixed.followUp.note} ${mixed.fixStatus}`;
  $('#latest-incident-report').href = reportHref(latest.sourceReport);
}

function renderFacts() {
  $("#facts").innerHTML = state.data.program.facts
    .map(
      (fact) => `
      <article class="fact">
        <span class="fact-n">${esc(fact.n)}</span>
        <p>${esc(fact.text)}</p>
      </article>`,
    )
    .join("");
}

function renderClaims() {
  $("#can-say").innerHTML = state.data.program.canSay
    .map((item) => `<li>${esc(item)}</li>`)
    .join("");
  $("#cannot-say").innerHTML = state.data.program.cannotSay
    .map((item) => `<li>${esc(item)}</li>`)
    .join("");
}

function renderRuns() {
  const phases = [...new Set(state.data.runs.map((run) => run.phase))].sort();
  $("#run-filter").innerHTML = [
    '<option value="all">All phases</option>',
    ...phases.map((phase) => `<option value="${esc(phase)}">${esc(phase)}</option>`),
  ].join("");
  $("#run-filter").value = state.phase;
  const rows = state.data.runs.filter(
    (run) => state.phase === "all" || run.phase === state.phase,
  );
  $("#runs-table tbody").innerHTML = rows
    .map(
      (run) => `
      <tr>
        <td class="nowrap">${esc(run.phase)}</td>
        <td title="${esc(run.source)}"><strong>${esc(run.id)}</strong><br /><span class="muted">${esc(run.suite)}</span></td>
        <td>${esc(run.environment)}</td>
        <td>${esc(run.result)}</td>
        <td>${badge(run.verdict, { incident: run.incident })}</td>
      </tr>`,
    )
    .join("");
  if (rows.length === 0) {
    $("#runs-table tbody").innerHTML =
      '<tr><td colspan="5" class="muted">No runs for this filter.</td></tr>';
  }
}

function renderPhases() {
  $("#phases-table tbody").innerHTML = state.data.program.phases
    .map(
      (row) => `
      <tr>
        <td class="nowrap"><strong>${esc(row.phase)}</strong></td>
        <td>${esc(row.status)}</td>
        <td class="muted">${esc(row.residual)}</td>
      </tr>`,
    )
    .join("");
}

function renderChecklist() {
  $("#checklist-table tbody").innerHTML = state.data.program.checklist
    .map(
      (row) => `
      <tr>
        <td>${esc(row.item)}</td>
        <td><a href="${reportHref(row.report)}">${esc(row.evidence)}</a></td>
      </tr>`,
    )
    .join("");
}

function renderCapacity() {
  const { capacity } = state.data;
  $("#capacity-meta").textContent = `${state.data.latest?.vm.rows.length ?? 0} latest candidate groups · ${capacity.points.length} historical P2 points`;

  const axisTicks = [0, 40, 80, 120, 160, 200, 220];
  $("#capacity-lanes").innerHTML = capacity.configs
    .map((config) => {
      const points = capacity.points
        .filter((point) => point.config === config.id)
        .sort((a, b) => a.rate - b.rate);
      const dots = points
        .map((point) => {
          const left = Math.min(100, (point.rate / 220) * 100);
          const cls = point.result === "pass" ? "pass" : point.result === "mixed" ? "mixed" : "fail";
          const symbol = point.result === "pass" ? "●" : point.result === "mixed" ? "◆" : "✕";
          return `
            <span class="lane-label" style="left:${left}%">${esc(point.rate)}/s</span>
            <span class="lane-dot ${cls}" style="left:${left}%" title="${esc(config.label)} · ${esc(point.rate)}/s · ${esc(point.result)} · p95 ${fmtMs(point.p95Ms)}">${symbol}</span>`;
        })
        .join("");
      return `
        <div class="lane">
          <div class="lane-title">
            <strong>${esc(config.id)} · ${esc(config.label)}</strong>
            <span>${esc(config.result)}</span>
          </div>
          <div>
            <div class="lane-track">${dots}</div>
            <div class="lane-axis">${axisTicks.map((tick) => `<span style="left:${(tick / 220) * 100}%">${tick}</span>`).join("")}</div>
          </div>
          <div class="lane-note">${esc(config.limitingFactor)}</div>
        </div>`;
    })
    .join("");

  $("#capacity-note").textContent =
    "A confirmed pass is a lower bound when the next tested rate failed; the table shows the pass / mixed / fail interval, not a precise ceiling. Mixed means the three executions disagreed. D at 200/s is a short probe and is excluded from the confirmed fail column.";

  $("#capacity-table tbody").innerHTML = capacity.configs
    .map(
      (config) => `
      <tr>
        <td class="nowrap"><strong>${esc(config.id)}</strong><br /><span class="muted">${esc(config.label)}</span></td>
        <td class="num">${config.passRate ? `${esc(config.passRate)}/s` : "—"}</td>
        <td class="num">${config.mixedRate ? `${esc(config.mixedRate)}/s` : "—"}</td>
        <td class="num">${config.failRate ? `${esc(config.failRate)}/s` : "—"}</td>
        <td class="muted">${esc(config.limitingFactor)}</td>
      </tr>`,
    )
    .join("");

  $("#capacity-fix-text").innerHTML = capacity.mysqlFix
    ? `<strong>${esc(capacity.mysqlFix.label)}.</strong> ${esc(capacity.mysqlFix.result)} ${esc(capacity.mysqlFix.note)}`
    : "No fix comparison recorded.";

  $("#pool-table tbody").innerHTML = capacity.poolMatrix
    .map(
      (row) => `
      <tr>
        <td>${esc(row.cell)}</td>
        <td>${badge(row.result)}</td>
        <td class="num">${fmtRate(row.achieved)}</td>
        <td class="num">${esc(row.dropped)}</td>
        <td class="num">${fmtMs(row.p95Ms)}</td>
        <td class="muted">${esc(row.note)}</td>
      </tr>`,
    )
    .join("");
}

function baseChartOptions() {
  return {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    interaction: { mode: "nearest", intersect: true },
    plugins: {
      legend: {
        position: "bottom",
        labels: {
          usePointStyle: true,
          boxWidth: 8,
          padding: 14,
          font: { size: 11 },
        },
      },
      tooltip: {
        backgroundColor: "#12263a",
        titleFont: { size: 12, weight: "700" },
        bodyFont: { size: 11 },
        padding: 10,
        displayColors: false,
      },
    },
    scales: {
      x: {
        grid: { color: "#edf1f6" },
        ticks: { color: "#5d6b7a", font: { size: 10 } },
      },
      y: {
        grid: { color: "#edf1f6" },
        ticks: { color: "#5d6b7a", font: { size: 10 } },
      },
    },
  };
}

function chartFor(id, config) {
  if (!Chart) return null;
  if (state.charts.has(id)) state.charts.get(id).destroy();
  const canvas = document.getElementById(id);
  if (!canvas) return null;
  const chart = new Chart(canvas, config);
  state.charts.set(id, chart);
  return chart;
}

const collapsePlugin = {
  id: "collapseRegion",
  beforeDatasetsDraw(chart, _args, opts) {
    if (!opts?.from && opts?.from !== 0) return;
    const x1 = chart.scales.x.getPixelForValue(opts.from);
    const x2 = chart.scales.x.getPixelForValue(opts.to ?? chart.scales.x.max);
    const top = chart.chartArea.top;
    const bottom = chart.chartArea.bottom;
    const ctx = chart.ctx;
    ctx.save();
    ctx.fillStyle = "rgba(184, 58, 47, 0.07)";
    ctx.fillRect(x1, top, x2 - x1, bottom - top);
    ctx.restore();
  },
  afterDatasetsDraw(chart, _args, opts) {
    if (!opts?.from && opts?.from !== 0) return;
    const x = chart.scales.x.getPixelForValue(opts.from);
    const ctx = chart.ctx;
    ctx.save();
    ctx.strokeStyle = "#b83a2f";
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x, chart.chartArea.top);
    ctx.lineTo(x, chart.chartArea.bottom);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "#b83a2f";
    ctx.font = "600 10px Inter, system-ui, sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(opts.label ?? "collapse", x + 6, chart.chartArea.top + 12);
    ctx.restore();
  },
};

const thresholdPlugin = {
  id: "thresholdLine",
  afterDatasetsDraw(chart, _args, opts) {
    if (!opts?.value) return;
    const y = chart.scales.y.getPixelForValue(opts.value);
    const ctx = chart.ctx;
    ctx.save();
    ctx.strokeStyle = "#b83a2f";
    ctx.setLineDash([5, 5]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(chart.chartArea.left, y);
    ctx.lineTo(chart.chartArea.right, y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "#b83a2f";
    ctx.font = "600 10px Inter, system-ui, sans-serif";
    ctx.textAlign = "right";
    ctx.fillText(opts.label ?? `${opts.value} ms`, chart.chartArea.right - 6, y - 5);
    ctx.restore();
  },
};

if (Chart) {
  Chart.register(collapsePlugin, thresholdPlugin);
  Chart.defaults.font.family =
    'Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  Chart.defaults.font.size = 11;
  Chart.defaults.color = "#5d6b7a";
  Chart.defaults.borderColor = "#e3e9f1";
}

function renderCapacityCharts() {
  const { capacity } = state.data;
  const configs = capacity.configs;
  const points = capacity.points;

  const p95Datasets = configs.map((config) => {
    const data = points
      .filter((point) => point.config === config.id)
      .map((point) => ({ x: point.rate, y: point.p95Ms, ...point }));
    return {
      label: `${config.id} · ${config.label}`,
      data,
      borderColor: COLORS[config.id] ?? "#1f6f8b",
      backgroundColor: COLORS[config.id] ?? "#1f6f8b",
      pointBackgroundColor: (ctx) =>
        RESULT_COLORS[ctx.raw?.result] ?? "#1f6f8b",
      pointBorderColor: "#fff",
      pointBorderWidth: 1.5,
      pointRadius: (ctx) => (ctx.raw?.result === "mixed" ? 6 : 5),
      pointHoverRadius: 7,
      pointStyle: (ctx) => RESULT_STYLES[ctx.raw?.result] ?? "circle",
      borderWidth: 2,
      tension: 0,
      spanGaps: false,
    };
  });

  const mixedFailureData = points
    .filter((point) => Number.isFinite(point.mixedFailureP95))
    .map((point) => ({
      ...point,
      x: point.rate,
      y: point.mixedFailureP95,
      p95Ms: point.mixedFailureP95,
      result: "fail",
      note: `mixed: ${point.mixedPassCount} pass / ${point.mixedFailCount} fail; failure p95 ${fmtMs(point.mixedFailureP95)}`,
    }));
  if (mixedFailureData.length > 0) {
    p95Datasets.push({
      label: "mixed-run failure",
      data: mixedFailureData,
      borderColor: "transparent",
      backgroundColor: "#b83a2f",
      pointBackgroundColor: "#b83a2f",
      pointBorderColor: "#fff",
      pointBorderWidth: 1.5,
      pointRadius: 7,
      pointHoverRadius: 9,
      pointStyle: "rectRot",
      showLine: false,
    });
  }

  chartFor("capacity-p95", {
    type: "line",
    data: { datasets: p95Datasets },
    options: {
      ...baseChartOptions(),
      scales: {
        x: {
          type: "linear",
          min: 0,
          max: 220,
          title: { display: true, text: "offered rate (requests/s)", color: "#5d6b7a", font: { size: 10 } },
          ticks: { stepSize: 40, color: "#5d6b7a", font: { size: 10 } },
          grid: { color: "#edf1f6" },
        },
        y: {
          type: "logarithmic",
          min: 30,
          max: 25000,
          title: { display: true, text: "search p95 (ms, log)", color: "#5d6b7a", font: { size: 10 } },
          ticks: {
            color: "#5d6b7a",
            font: { size: 10 },
            callback: (value) =>
              [40, 60, 100, 200, 500, 1000, 2000, 5000, 10000, 20000].includes(Number(value))
                ? `${value}`
                : "",
          },
          grid: { color: "#edf1f6" },
        },
      },
      plugins: {
        ...baseChartOptions().plugins,
        thresholdLine: { value: 2000, label: "2 s search threshold" },
        tooltip: {
          ...baseChartOptions().plugins.tooltip,
          callbacks: {
            title: (items) => {
              const raw = items[0]?.raw;
              return raw ? `${raw.config} · ${raw.rate}/s · ${raw.result}` : "";
            },
            label: (item) => {
              const raw = item.raw;
              if (!raw) return "";
              return [
                `p95: ${fmtMs(raw.p95Ms)}${raw.p95Range ? ` (range ${fmtMs(raw.p95Range[0])}–${fmtMs(raw.p95Range[1])})` : ""}`,
                `achieved: ${fmtRate(raw.achieved)}`,
                `dropped: ${raw.droppedPct ?? 0}%  ·  failed: ${raw.failedPct ?? 0}%`,
                raw.note ? raw.note : "",
              ].filter(Boolean);
            },
          },
        },
      },
    },
  });

  const achievedDatasets = [
    {
      label: "ideal 1:1",
      data: [
        { x: 0, y: 0 },
        { x: 220, y: 220 },
      ],
      borderColor: "#b6c2cf",
      borderDash: [6, 5],
      borderWidth: 1.5,
      pointRadius: 0,
      tension: 0,
    },
    ...configs.map((config) => {
      const data = points
        .filter((point) => point.config === config.id)
        .map((point) => ({ x: point.rate, y: point.achieved, ...point }));
      return {
        label: `${config.id} · ${config.label}`,
        data,
        borderColor: COLORS[config.id] ?? "#1f6f8b",
        backgroundColor: COLORS[config.id] ?? "#1f6f8b",
        pointBackgroundColor: (ctx) => RESULT_COLORS[ctx.raw?.result] ?? "#1f6f8b",
        pointBorderColor: "#fff",
        pointBorderWidth: 1.5,
        pointRadius: 4,
        pointHoverRadius: 6,
        pointStyle: (ctx) => RESULT_STYLES[ctx.raw?.result] ?? "circle",
        borderWidth: 2,
        tension: 0,
        spanGaps: false,
      };
    }),
  ];

  chartFor("capacity-achieved", {
    type: "line",
    data: { datasets: achievedDatasets },
    options: {
      ...baseChartOptions(),
      scales: {
        x: {
          type: "linear",
          min: 0,
          max: 220,
          title: { display: true, text: "offered rate (requests/s)", color: "#5d6b7a", font: { size: 10 } },
          ticks: { stepSize: 40, color: "#5d6b7a", font: { size: 10 } },
          grid: { color: "#edf1f6" },
        },
        y: {
          min: 0,
          max: 220,
          title: { display: true, text: "achieved rate (requests/s)", color: "#5d6b7a", font: { size: 10 } },
          ticks: { stepSize: 40, color: "#5d6b7a", font: { size: 10 } },
          grid: { color: "#edf1f6" },
        },
      },
      plugins: {
        ...baseChartOptions().plugins,
        tooltip: {
          ...baseChartOptions().plugins.tooltip,
          callbacks: {
            title: (items) => {
              const raw = items[0]?.raw;
              return raw ? `${raw.config} · offered ${raw.rate}/s` : "";
            },
            label: (item) => {
              const raw = item.raw;
              if (!raw) return "";
              return [
                `achieved: ${fmtRate(raw.achieved)}`,
                `dropped: ${raw.droppedPct ?? 0}%`,
                raw.note ? raw.note : "",
              ].filter(Boolean);
            },
          },
        },
      },
    },
  });
}

function renderIncidents() {
  const { incident } = state.data;
  const primary = incident.primary;
  if (primary) {
    $("#incident-title").textContent = primary.title;
    $("#incident-summary").textContent = primary.summary;
    $("#incident-badges").innerHTML = [
      badge("curated from report", { incident: false }),
      badge("confirmation block"),
      badge("1 of 3 mixed"),
      ...(primary.runIds ?? []).map((id) => `<span class="badge badge-muted">${esc(id)}</span>`),
    ].join("");
    $("#incident-phases tbody").innerHTML = primary.phases
      .map(
        (phase) => `
        <tr>
          <td><strong>${esc(phase.label)}</strong></td>
          <td>${esc(phase.from)}–${esc(phase.to)} s</td>
          <td class="num">${esc(phase.p95)}</td>
          <td class="num">${esc(phase.mysqlThreads)}</td>
          <td class="num">${esc(phase.mysqlQps)}</td>
          <td class="num">${esc(phase.apiCpu)}</td>
          <td class="num">${esc(phase.poolWaiters)}</td>
        </tr>`,
      )
      .join("");
    $("#incident-cause").textContent = primary.cause;
    $("#incident-fix").textContent = primary.fix;
    $("#incident-signals").innerHTML = (primary.signals ?? [])
      .map((signal) => {
        const max = Math.max(Number(signal.healthyValue) || 0, Number(signal.collapseValue) || 0, 1);
        const healthyWidth = Math.max(0, Math.min(100, (Number(signal.healthyValue) / max) * 100));
        const collapseWidth = Math.max(0, Math.min(100, (Number(signal.collapseValue) / max) * 100));
        const collapseClass = signal.higherIsWorse === false ? "collapse better" : "collapse";
        return `
          <div class="signal">
            <div class="signal-head">
              <span class="signal-name">${esc(signal.label)}</span>
              <span class="signal-values">${esc(signal.healthy)} → ${esc(signal.collapse)}</span>
            </div>
            <div class="signal-bars" title="healthy: ${esc(signal.healthy)} ${esc(signal.unit)}; collapse: ${esc(signal.collapse)} ${esc(signal.unit)}">
              <div class="signal-bar-row"><span class="signal-bar healthy" style="width:${healthyWidth}%"></span><span class="signal-bar-label">healthy</span></div>
              <div class="signal-bar-row"><span class="signal-bar ${collapseClass}" style="width:${collapseWidth}%"></span><span class="signal-bar-label">collapse</span></div>
            </div>
          </div>`;
      })
      .join("");
    $("#incident-badges").insertAdjacentHTML(
      "beforeend",
      `<span class="badge badge-incident">incident</span>`,
    );

    const timeline = primary.timeline ?? [];
    chartFor("incident-timeline", {
      type: "line",
      data: {
        datasets: [
          {
            label: "failed execution · search p95",
            data: timeline.map((point) => ({ x: point.t, y: point.p95Ms })),
            borderColor: "#b83a2f",
            backgroundColor: "#b83a2f",
            pointBackgroundColor: (ctx) => (ctx.raw?.x >= 240 ? "#b83a2f" : "#0f8a5f"),
            pointBorderColor: "#fff",
            pointBorderWidth: 1.5,
            pointRadius: 4,
            pointHoverRadius: 6,
            borderWidth: 2,
            tension: 0,
            fill: false,
          },
          {
            label: "passing execution · 43 ms",
            data: [
              { x: 0, y: 43 },
              { x: 540, y: 43 },
            ],
            borderColor: "#0f8a5f",
            borderDash: [6, 5],
            borderWidth: 1.5,
            pointRadius: 0,
            tension: 0,
          },
        ],
      },
      options: {
        ...baseChartOptions(),
        scales: {
          x: {
            type: "linear",
            min: 0,
            max: 540,
            title: { display: true, text: "elapsed time (s)", color: "#5d6b7a", font: { size: 10 } },
            ticks: { stepSize: 60, color: "#5d6b7a", font: { size: 10 } },
            grid: { color: "#edf1f6" },
          },
          y: {
            min: 0,
            max: 11000,
            title: { display: true, text: "search p95 (ms)", color: "#5d6b7a", font: { size: 10 } },
            ticks: {
              color: "#5d6b7a",
              font: { size: 10 },
              callback: (value) => (Number(value) >= 1000 ? `${Number(value) / 1000}s` : value),
            },
            grid: { color: "#edf1f6" },
          },
        },
        plugins: {
          ...baseChartOptions().plugins,
          collapseRegion: { from: 240, to: 540, label: "collapse at minute 4" },
          tooltip: {
            ...baseChartOptions().plugins.tooltip,
            callbacks: {
              title: (items) => `t = ${items[0]?.raw?.x ?? 0}s`,
              label: (item) => `p95: ${fmtMs(item.raw?.y)}`,
            },
          },
        },
      },
    });
  }

  const vm = incident.vm;
  if (vm) {
    $("#vm-note").textContent = vm.note;
    $("#vm-badges").innerHTML = [
      badge("evidence pass"),
      badge("performance fail"),
      badge("incident"),
      badge("curated aggregate"),
    ].join("");
    $("#vm-metrics").innerHTML = [
      metric("Achieved", fmtRate(vm.achievedRate), `offered ${vm.offeredRate}/s`),
      metric("Dropped", fmtInt(vm.droppedIterations), "iterations"),
      metric("Search p95", fmtMs(vm.searchP95Ms), `failed ${fmtPct(vm.failureRate)}`),
      metric("API pool waiters", fmtInt(vm.api?.poolWaitingMax), `acquisition p95 ${fmtMs(vm.api?.poolAcquisitionP95Ms)}`),
      metric("MySQL slow queries", fmtInt(vm.mysql?.slowQueries), `threads running ${vm.mysql?.threadsRunningMax}; restarts ${vm.mysql?.restarts}`),
      metric("Worker failed queue", fmtInt(vm.worker?.queuesMax?.failed), `${fmtInt(vm.worker?.jobOutcomes?.completed)} completed`),
      metric("Generator CPU", `${vm.generator?.cpuPercentMax ?? "n/a"}%`, `load1 ${vm.generator?.load1Max ?? "n/a"}`),
      metric("Sources observed", `${Object.values(vm.sources ?? {}).filter((s) => s === "observed").length}/8`, "node unavailable"),
    ].join("");
    $("#vm-sources").innerHTML = Object.entries(vm.sources ?? {})
      .map(
        ([name, status]) => `
        <div class="source-chip">
          <span>${esc(name)}</span>
          ${sourceBadge(status)}
        </div>`,
      )
      .join("");
    $("#vm-points").innerHTML = [
      `API: ${fmtInt(vm.api?.poolWaitingMax)} pool waiters, ${fmtMs(vm.api?.poolAcquisitionP95Ms)} acquisition p95, ${fmtInt(vm.api?.poolAcquisitionErrors)} acquisition errors.`,
      `MySQL: ${fmtInt(vm.mysql?.slowQueries)} slow queries, ${fmtInt(vm.mysql?.threadsRunningMax)} threads running, ${fmtInt(vm.mysql?.restarts)} restarts.`,
      `Worker: ${fmtInt(vm.worker?.queuesMax?.failed)} failed queue jobs; ${fmtInt(vm.worker?.jobOutcomes?.completed)} completed.`,
      `Generator: ${vm.generator?.cpuPercentMax}% CPU, load1 ${vm.generator?.load1Max}.`,
      `Node: unavailable — recorded as missing, not zero.`,
    ]
      .map((item) => `<li>${esc(item)}</li>`)
      .join("");
  }

  const recovery = incident.recovery?.rows ?? [];
  $("#recovery-table tbody").innerHTML = recovery
    .map(
      (row) => `
      <tr>
        <td><strong>${esc(row.experiment)}</strong><br /><span class="muted">${esc(row.runId)}</span></td>
        <td>${esc(row.shape)}</td>
        <td>${esc(row.fault)}</td>
        <td>${esc(row.impact)}</td>
        <td>${esc(row.recovery)}</td>
        <td>${badge(row.verdict, { incident: row.experiment === "API interruption" })}</td>
      </tr>`,
    )
    .join("");
}

function renderCorrectness() {
  const { correctness } = state.data;
  const holds = correctness.holds;
  $("#hold-callout").innerHTML = holds.scanLimitEffect
    ? `Scan limit <strong>${holds.scanLimitEffect.tunedLimit}</strong> vs <strong>${holds.scanLimitEffect.baselineLimit}</strong>: ${fmtSeconds(holds.scanLimitEffect.baselineSeconds)} → <strong>${fmtSeconds(holds.scanLimitEffect.tunedSeconds)}</strong>`
    : "";
  $("#holds-table tbody").innerHTML = holds.cohorts
    .map(
      (cohort) => `
      <tr>
        <td><strong>${esc(cohort.runId)}</strong></td>
        <td class="num">${fmtInt(cohort.offered)}</td>
        <td class="num">${fmtInt(cohort.released)}</td>
        <td class="num">${fmtInt(cohort.unresolved)}</td>
        <td class="num">${fmtMs(cohort.p95Ms)}</td>
        <td class="num">${fmtSeconds(cohort.drainSeconds)}</td>
        <td>${cohort.verified === true ? '<span class="badge badge-pass">verified</span>' : badge(cohort.verified === false ? "fail" : "missing")}</td>
      </tr>`,
    )
    .join("");

  const holdLabels = holds.cohorts.map((cohort) =>
    cohort.scanLimit === 250 ? "1,000 · limit 250" : cohort.label,
  );
  chartFor("holds-drain", {
    type: "bar",
    data: {
      labels: holdLabels,
      datasets: [
        {
          label: "drain (seconds)",
          data: holds.cohorts.map((cohort) => cohort.drainSeconds),
          backgroundColor: holds.cohorts.map((cohort) =>
            cohort.scanLimit === 250 ? "#1f6f8b" : "#0f8a5f",
          ),
          borderRadius: 5,
          maxBarThickness: 56,
        },
      ],
    },
    options: {
      ...baseChartOptions(),
      plugins: {
        ...baseChartOptions().plugins,
        legend: { display: false },
        tooltip: {
          ...baseChartOptions().plugins.tooltip,
          callbacks: {
            title: (items) => items[0]?.label ?? "",
            label: (item) => {
              const cohort = holds.cohorts[item.dataIndex];
              return [
                `drain: ${fmtSeconds(cohort.drainSeconds)}`,
                `released: ${fmtInt(cohort.released)}/${fmtInt(cohort.offered)}`,
                `p95 due→release: ${fmtMs(cohort.p95Ms)}`,
              ];
            },
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: { color: "#5d6b7a", font: { size: 10 } },
        },
        y: {
          beginAtZero: true,
          title: { display: true, text: "drain (s)", color: "#5d6b7a", font: { size: 10 } },
          ticks: { color: "#5d6b7a", font: { size: 10 } },
          grid: { color: "#edf1f6" },
        },
      },
    },
  });

  const payouts = correctness.payouts;
  $("#payout-scope").textContent = `${payouts.scope}. ${payouts.note ?? ""}`;
  $("#payout-summary").innerHTML =
    `<strong>${payouts.passed}/${payouts.caseCount}</strong> cases · ` +
    `<strong>${payouts.paidPayouts}</strong> paid payouts · ` +
    `<strong>${payouts.transferEffects}</strong> transfers · ` +
    `${payouts.failedChecks ?? 0} failed checks`;
  $("#payouts-table tbody").innerHTML = payouts.cases
    .map(
      (entry) => `
      <tr>
        <td><strong>${esc(entry.case)}</strong></td>
        <td>${badge(entry.ok ? "pass" : "fail")}</td>
        <td>${esc(entry.line)}</td>
        <td class="num">${entry.failedChecks ? `${entry.failedChecks} failed` : `${entry.checks} passed`}</td>
      </tr>`,
    )
    .join("");

  const mixed = correctness.mixed;
  $("#mixed-badges").innerHTML = [
    badge(mixed.parentOk ? "parent pass" : "parent fail"),
    ...(mixed.children ?? []).map((child) => badge(`${child.name}: ${child.ok ? "pass" : "fail"}`)),
  ].join("");
  $("#mixed-metrics").innerHTML = [
    metric("Browsing", fmtRate(mixed.browsing?.rate), `p95 ${fmtMs(mixed.browsing?.p95Ms)}`),
    metric("Control", fmtRate(mixed.control?.rate), `p95 ${fmtMs(mixed.control?.p95Ms)}`),
    metric("Holds", `${mixed.hold?.released ?? "?"}/${mixed.hold?.created ?? "?"}`, `p95 ${fmtMs(mixed.hold?.p95Ms)}`),
    metric("Refunds", `${mixed.refund?.summary?.refunds ?? "?"}/${mixed.refund?.summary?.expectedBookings ?? "?"}`, `${mixed.refund?.failedChecks ?? 0} failed checks`),
  ].join("");
  $("#mixed-children").innerHTML = (mixed.children ?? [])
    .map(
      (child) => `
      <div class="child-card">
        <h4>${esc(child.name)}</h4>
        <p>exit ${esc(child.exitCode)} · ${child.ok ? "verified" : "failed"}</p>
      </div>`,
    )
    .join("");

  const refund = mixed.refund;
  const standalone = mixed.standaloneRefund;
  $("#refund-box").innerHTML = refund
    ? `<p><strong>${esc(refund.summary?.cancelledBookings ?? "?")}/${esc(refund.summary?.expectedBookings ?? "?")}</strong> bookings cancelled; <strong>${esc(refund.summary?.refunds ?? "?")}</strong> refunds; <strong>${esc(refund.summary?.providerEffects ?? "?")}</strong> provider effects; <strong>${esc(refund.failedChecks)}</strong> failed checks.</p>
       <p class="muted">Historical P7 standalone check (earlier retry fix): ${standalone ? `${standalone.summary?.cancelledBookings}/${standalone.summary?.expectedBookings} cancelled, ${standalone.summary?.refunds} refunds, ${standalone.ok ? "verified" : "failed"}` : "not found"}.</p>`
    : '<p class="muted">No refund verification artifact found.</p>';

  const stripe = correctness.stripe;
  $("#stripe-table tbody").innerHTML = (stripe.checks ?? [])
    .map(
      (check) => `
      <tr>
        <td>${esc(check.id)}</td>
        <td>${badge(check.ok ? "pass" : "fail")}</td>
      </tr>`,
    )
    .join("");
  if (!stripe.checks?.length) {
    $("#stripe-table tbody").innerHTML =
      '<tr><td colspan="2" class="muted">No Stripe test-mode artifact found.</td></tr>';
  }

  const local = correctness.telemetry.local?.sources ?? {};
  const vm = correctness.telemetry.vm?.sources ?? {};
  const names = [...new Set([...Object.keys(local), ...Object.keys(vm)])];
  $("#telemetry-table tbody").innerHTML = names
    .map(
      (name) => `
      <tr>
        <td>${esc(name)}</td>
        <td>${sourceBadge(local[name] ?? "missing")}</td>
        <td>${sourceBadge(vm[name] ?? "missing")}</td>
      </tr>`,
    )
    .join("");
}

function renderReportLinks() {
  $("#report-links").innerHTML = (state.data.program.reports ?? [])
    .map((report) => `<a href="${reportHref(report.path)}">${esc(report.name)}</a>`)
    .join("");
}

function renderOverview() {
  renderLatestHighlights();
  renderFacts();
  renderClaims();
  renderRuns();
  renderPhases();
  renderChecklist();
}

function renderView(view) {
  if (view === "overview") renderOverview();
  if (view === "capacity") {
    renderCapacity();
    renderCapacityCharts();
  }
  if (view === "incidents") {
    renderIncidents();
  }
  if (view === "correctness") renderCorrectness();
  state.rendered.add(view);
}

function setView(view, { updateHash = true } = {}) {
  if (!["overview", "capacity", "incidents", "correctness"].includes(view)) {
    view = "overview";
  }
  state.view = view;
  $$(".view").forEach((section) => section.classList.remove("is-active"));
  $(`#view-${view}`)?.classList.add("is-active");
  $$(".tab").forEach((tab) => {
    tab.classList.toggle("is-active", tab.dataset.view === view);
    if (tab.dataset.view === view) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");
  });
  renderView(view);
  if (updateHash) {
    history.replaceState(null, "", `#${view}`);
  }
}

function renderAllCharts() {
  renderCapacityCharts();
  renderIncidents();
  renderCorrectness();
}

function preparePrint() {
  $$("details").forEach((detail) => {
    if (!("wasOpen" in detail.dataset))
      detail.dataset.wasOpen = String(detail.open);
    detail.open = true;
  });
  document.body.classList.add("printing");
  $$(".view").forEach((section) => section.classList.add("is-active"));
}

function restorePrint() {
  document.body.classList.remove("printing");
  $$("details[data-was-open]").forEach((detail) => {
    detail.open = detail.dataset.wasOpen === "true";
    delete detail.dataset.wasOpen;
  });
  setView(state.view, { updateHash: false });
}

function setupEvents() {
  $$(".tab").forEach((tab) => {
    tab.addEventListener("click", () => setView(tab.dataset.view));
  });
  $("#run-filter").addEventListener("change", (event) => {
    state.phase = event.target.value;
    renderRuns();
  });
  $("#print-button").addEventListener("click", async () => {
    preparePrint();
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
    renderAllCharts();
    window.print();
    restorePrint();
  });
  window.addEventListener("beforeprint", () => {
    preparePrint();
    renderAllCharts();
  });
  window.addEventListener("afterprint", restorePrint);
  window.addEventListener("hashchange", () => {
    const view = location.hash.replace("#", "") || "overview";
    if (view !== state.view) setView(view, { updateHash: false });
  });
}

async function load() {
  try {
    const response = await fetch(DATA_URL);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    state.data = await response.json();
    renderHero();
    renderLatestEvidence();
    renderReportLinks();
    setupEvents();
    const view = location.hash.replace("#", "") || "overview";
    setView(view, { updateHash: false });
  } catch (error) {
    $("#summary").innerHTML =
      `<span class="error">Could not load <code>${esc(DATA_URL)}</code>: ${esc(error.message)}. ` +
      "Serve the dashboard over HTTP (`make loadtest-dashboard`) instead of opening the file directly.</span>";
  }
}

load();
