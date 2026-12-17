#!/usr/bin/env node
/**
 * Build the read-only dashboard dataset from sanitized run artifacts.
 *
 *   node loadtest/dashboard/build-dashboard.mjs
 *   node loadtest/dashboard/build-dashboard.mjs --results loadtest/results
 *
 * Local run directories are read when present. The P2 capacity confirmations
 * and the P1 VM aggregate are curated from the committed reports because those
 * raw runs live on the lab host; the dashboard labels them as curated and keeps
 * the run IDs. No secrets, guest data, journal contents or absolute paths are
 * written.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..');
const DEFAULT_RESULTS = path.join(REPO_ROOT, 'loadtest', 'results');
const DEFAULT_OUT = path.join(HERE, 'data', 'dashboard.json');

function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function exists(file) {
  try {
    fs.accessSync(file);
    return true;
  } catch {
    return false;
  }
}

/** First file with this basename under `root` (depth-first, breadth-small). */
function findFile(root, name) {
  if (!exists(root)) return null;
  const entries = fs.readdirSync(root, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isFile() && entry.name === name) return path.join(root, entry.name);
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const found = findFile(path.join(root, entry.name), name);
    if (found) return found;
  }
  return null;
}

function runPath(resultsRoot, ...parts) {
  return path.join(resultsRoot, ...parts);
}

function has(obj, key) {
  return obj !== null && typeof obj === 'object' && key in obj;
}

function endpointP95(summary, name = 'search-hotels') {
  const endpoint = (summary?.endpoints ?? []).find((entry) => entry.name === name);
  return endpoint?.latencyMs?.p95 ?? null;
}

function checkStats(verification) {
  const checks = Array.isArray(verification?.checks) ? verification.checks : [];
  return {
    checks: checks.length,
    failedChecks: checks.filter((check) => check.ok === false).length,
    ok: verification?.ok ?? null,
  };
}

function holdResult(resultsRoot, definition) {
  const dir = runPath(resultsRoot, definition.runId);
  const summary = readJson(path.join(dir, 'summary.json'));
  const verification = readJson(path.join(dir, 'verification.json'));
  const stats = checkStats(verification);
  return {
    runId: definition.runId,
    label: definition.label,
    scanLimit: definition.scanLimit,
    offered: summary?.offered?.planned ?? null,
    released: summary?.achieved?.released ?? null,
    unresolved: summary?.achieved?.unresolved ?? null,
    p95Ms: summary?.latencyMs?.p95 ?? null,
    drainSeconds: summary?.drainSeconds ?? null,
    verdict: summary?.verdict?.status ?? (summary ? 'unknown' : 'missing'),
    verified: verification?.ok ?? null,
    checks: stats.checks,
    failedChecks: stats.failedChecks,
    source: `loadtest/results/${definition.runId}`,
    status: summary ? 'observed' : 'missing',
  };
}

function buildHolds(resultsRoot) {
  const definitions = [
    { runId: 'p4-burst-100', label: 'Burst 100', scanLimit: 100 },
    { runId: 'p4-burst-500', label: 'Burst 500', scanLimit: 100 },
    { runId: 'p4-burst-1000', label: 'Burst 1,000', scanLimit: 100 },
    {
      runId: 'p4-burst-1000-limit250',
      label: 'Burst 1,000 · scan limit 250',
      scanLimit: 250,
    },
  ];
  const cohorts = definitions.map((definition) => holdResult(resultsRoot, definition));
  const baseline = cohorts.find((entry) => entry.runId === 'p4-burst-1000');
  const tuned = cohorts.find((entry) => entry.runId === 'p4-burst-1000-limit250');
  return {
    cohorts,
    scanLimitEffect:
      baseline?.drainSeconds != null && tuned?.drainSeconds != null
        ? {
            baselineSeconds: baseline.drainSeconds,
            tunedSeconds: tuned.drainSeconds,
            savedSeconds: baseline.drainSeconds - tuned.drainSeconds,
            baselineLimit: 100,
            tunedLimit: 250,
          }
        : null,
  };
}

function buildRestart(resultsRoot) {
  const dir = runPath(resultsRoot, 'p4-restart-500');
  const summary = readJson(path.join(dir, 'summary.json'));
  const verification = readJson(path.join(dir, 'verification.json'));
  const faults = readJson(path.join(dir, 'faults.json'));
  const fault = faults?.faults?.[0] ?? null;
  const durationSeconds =
    fault?.startedAt && fault?.endedAt
      ? (Date.parse(fault.endedAt) - Date.parse(fault.startedAt)) / 1000
      : null;
  const stats = checkStats(verification);
  return {
    runId: 'p4-restart-500',
    offered: summary?.offered?.planned ?? null,
    released: summary?.achieved?.released ?? null,
    unresolved: summary?.achieved?.unresolved ?? null,
    p95Ms: summary?.latencyMs?.p95 ?? null,
    drainSeconds: summary?.drainSeconds ?? null,
    verdict: summary?.verdict?.status ?? 'missing',
    verified: verification?.ok ?? null,
    failedChecks: stats.failedChecks,
    fault: fault
      ? {
          action: fault.action,
          target: fault.target,
          outcome: fault.outcome,
          detail: fault.detail,
          durationSeconds,
        }
      : null,
    source: 'loadtest/results/p4-restart-500',
  };
}

function buildCompeting(resultsRoot) {
  const dir = runPath(resultsRoot, 'p4-competing-500');
  const summary = readJson(path.join(dir, 'summary.json'));
  const verification = readJson(path.join(dir, 'verification.json'));
  const stats = checkStats(verification);
  return {
    runId: 'p4-competing-500',
    offered: summary?.offered?.planned ?? null,
    released: summary?.achieved?.released ?? null,
    unresolved: summary?.achieved?.unresolved ?? null,
    p95Ms: summary?.latencyMs?.p95 ?? null,
    drainSeconds: summary?.drainSeconds ?? null,
    verdict: summary?.verdict?.status ?? 'missing',
    verified: verification?.ok ?? null,
    failedChecks: stats.failedChecks,
    workers: 2,
    triggeredScans: 3,
    source: 'loadtest/results/p4-competing-500',
  };
}

function buildMixedHolds(resultsRoot) {
  const parent = readJson(runPath(resultsRoot, 'p4-mixed-500', 'mixed.json'));
  const browsingFile = findFile(runPath(resultsRoot, 'p4-mixed-500', 'browsing'), 'summary.json');
  const browsing = readJson(browsingFile);
  const hold = readJson(runPath(resultsRoot, 'p4-mixed-500', 'hold-expiry', 'summary.json'));
  const control = readJson(runPath(resultsRoot, 'p4-mixed-control', 'summary.json'));
  return {
    parentId: parent?.parentId ?? 'p4-mixed-500',
    parentOk: parent?.ok ?? null,
    browsing: browsing
      ? {
          rate: browsing.achieved?.requestsPerSecond ?? null,
          dropped: browsing.achieved?.droppedIterations ?? null,
          failureRate: browsing.achieved?.failureRate ?? null,
          p95Ms: endpointP95(browsing),
          verdict: browsing.verdict?.status ?? null,
        }
      : null,
    hold: hold
      ? {
          created: hold.achieved?.created ?? null,
          released: hold.achieved?.released ?? null,
          unresolved: hold.achieved?.unresolved ?? null,
          p95Ms: hold.latencyMs?.p95 ?? null,
          drainSeconds: hold.drainSeconds ?? null,
          verdict: hold.verdict?.status ?? null,
        }
      : null,
    control: control
      ? {
          rate: control.achieved?.requestsPerSecond ?? null,
          dropped: control.achieved?.droppedIterations ?? null,
          failureRate: control.achieved?.failureRate ?? null,
          p95Ms: endpointP95(control),
        }
      : null,
    source: 'loadtest/results/p4-mixed-500',
  };
}

function paidCount(detail) {
  if (!detail) return 0;
  if (detail.processing) return Number(detail.processing.settled ?? 0);
  if (Array.isArray(detail.attempts)) {
    return detail.attempts.filter((entry) => entry.status === 'paid').length;
  }
  if (detail.recovered === 'paid') return 1;
  if (Array.isArray(detail.statuses)) return 1;
  if (detail.case === 'restart-after-claim' && detail.phase2?.verification?.ok) return 1;
  if (Number.isFinite(detail.paid)) return detail.paid;
  return 0;
}

function caseSummaryLine(detail) {
  if (!detail) return 'case artifact missing';
  switch (detail.case) {
    case 'batch':
      return `${detail.processing?.settled ?? 0}/${detail.processing?.attempted ?? 0} settled; ${detail.offered?.bookings ?? '?'} bookings across ${detail.offered?.hotels ?? '?'} hotels`;
    case 'overlap-generation':
      return `${detail.processing?.settled ?? 0}/${detail.processing?.attempted ?? 0} settled; one allocation per booking`;
    case 'same-payout-race':
      return `${paidCount(detail)} winner of ${detail.attempts?.length ?? 0} concurrent attempts`;
    case 'lost-response':
      return `${detail.afterFailure ?? '?'} after lost response → ${detail.recovered ?? '?'}`;
    case 'restart-after-claim':
      return 'claimed → fresh process → stale selection + resume';
    case 'duplicate-event':
      return `${(detail.statuses ?? []).join(', ')}; one ledger group`;
    case 'contention':
      return `${detail.processing?.settled ?? 0}/${detail.processing?.attempted ?? 0} settled; extra claim blocked (${detail.overAllocation ?? 'n/a'})`;
    case 'refund-race':
      return `${detail.processing?.settled ?? 0}/${detail.processing?.attempted ?? 0} paid; ${detail.processing?.failed ?? 0} blocked by reserve`;
    default:
      return detail.ok ? 'passed' : 'failed';
  }
}

function buildPayouts(resultsRoot) {
  const dir = runPath(resultsRoot, 'p6-cases');
  const parent = readJson(path.join(dir, 'summary.json'));
  const verification = readJson(path.join(dir, 'verification.json'));
  const cases = (parent?.cases ?? []).map((entry) => {
    const detail = readJson(path.join(dir, 'cases', entry.case, 'case.json'));
    const checks = Array.isArray(detail?.checks) ? detail.checks : [];
    return {
      case: entry.case,
      ok: entry.ok,
      line: caseSummaryLine(detail),
      paid: paidCount(detail),
      checks: checks.length,
      failedChecks: checks.filter((check) => check.ok === false).length,
      processing: detail?.processing ?? null,
      metrics: detail?.metrics ?? null,
      afterFailure: detail?.afterFailure ?? null,
      recovered: detail?.recovered ?? null,
      statuses: detail?.statuses ?? null,
      overAllocation: detail?.overAllocation ?? null,
    };
  });
  const paidPayouts = cases.reduce((sum, entry) => sum + (entry.paid ?? 0), 0);
  return {
    runId: 'p6-cases',
    ok: parent?.ok ?? null,
    caseCount: cases.length,
    passed: cases.filter((entry) => entry.ok).length,
    failedChecks: verification?.failedChecks?.length ?? null,
    unresolved: verification?.unresolved?.length ?? null,
    paidPayouts,
    transferEffects: paidPayouts,
    cases,
    scope: parent?.scope ?? 'component benchmark',
    source: 'loadtest/results/p6-cases',
    note: '9 paid payouts map to 9 transfer effects; the provider journal is on the lab host.',
  };
}

function buildMixedFinancial(resultsRoot) {
  const dir = runPath(resultsRoot, 'p7-mixed-financial5');
  const parent = readJson(path.join(dir, 'mixed.json'));
  const browsing = readJson(findFile(path.join(dir, 'browsing'), 'summary.json'));
  const hold = readJson(path.join(dir, 'hold-expiry', 'summary.json'));
  const refundVerification = readJson(findFile(path.join(dir, 'refund'), 'verification.json'));
  const control = readJson(runPath(resultsRoot, 'p7-mixed-control', 'summary.json'));
  const standalone = readJson(findFile(runPath(resultsRoot, 'p7-refund-8vus'), 'verification.json'));
  return {
    parentId: parent?.parentId ?? 'p7-mixed-financial5',
    parentOk: parent?.ok ?? null,
    windows: { from: parent?.startedAt ?? null, to: parent?.finishedAt ?? null },
    children: (parent?.children ?? []).map((child) => ({
      name: child.name,
      ok: child.ok,
      exitCode: child.exitCode,
    })),
    browsing: browsing
      ? {
          rate: browsing.achieved?.requestsPerSecond ?? null,
          dropped: browsing.achieved?.droppedIterations ?? null,
          failureRate: browsing.achieved?.failureRate ?? null,
          p95Ms: endpointP95(browsing),
          durationSeconds: browsing.achieved?.runDurationSeconds ?? null,
        }
      : null,
    control: control
      ? {
          rate: control.achieved?.requestsPerSecond ?? null,
          dropped: control.achieved?.droppedIterations ?? null,
          failureRate: control.achieved?.failureRate ?? null,
          p95Ms: endpointP95(control),
        }
      : null,
    hold: hold
      ? {
          created: hold.achieved?.created ?? null,
          released: hold.achieved?.released ?? null,
          unresolved: hold.achieved?.unresolved ?? null,
          p95Ms: hold.latencyMs?.p95 ?? null,
          drainSeconds: hold.drainSeconds ?? null,
          verdict: hold.verdict?.status ?? null,
        }
      : null,
    refund: refundVerification
      ? {
          ok: refundVerification.ok ?? null,
          summary: refundVerification.summary ?? null,
          failedChecks: (refundVerification.checks ?? []).filter((check) => check.ok === false).length,
        }
      : null,
    standaloneRefund: standalone
      ? {
          runId: 'p7-refund-8vus',
          ok: standalone.ok ?? null,
          summary: standalone.summary ?? null,
        }
      : null,
    source: 'loadtest/results/p7-mixed-financial5',
  };
}

/** Read compact P10 aggregates; retain the parent verdict independently of business checks. */
function buildPostFix(definition, resultsRoot) {
  if (!definition) return null;
  const dir = runPath(resultsRoot, definition.parentId);
  const parent = readJson(path.join(dir, 'mixed.json'));
  const browse = readJson(findFile(path.join(dir, 'browsing'), 'summary.json'));
  const hold = readJson(path.join(dir, 'hold-expiry', 'summary.json'));
  const refund = (folder, fallback) => {
    const summary = readJson(findFile(folder, 'summary.json'));
    const verification = readJson(findFile(folder, 'verification.json'));
    return { ...fallback, ...(summary ? {
      requestVerdict: summary.verdict?.status ?? 'unknown',
      failureRate: summary.achieved?.failureRate ?? null,
      dropped: summary.achieved?.droppedIterations ?? null,
    } : {}), ...(verification ? {
      verificationOk: verification.ok ?? null,
      checks: checkStats(verification).checks, failedChecks: checkStats(verification).failedChecks,
      ...Object.fromEntries(['cancelledBookings', 'expectedBookings', 'refunds', 'providerEffects']
        .map((key) => [key, verification.summary?.[key] ?? null])),
    } : {}) };
  };
  return { ...definition,
    sourceStatus: parent ? 'local' : 'curated',
    parentOk: parent ? parent.ok ?? null : definition.parentOk,
    standalone: refund(runPath(resultsRoot, definition.standaloneId), definition.standalone),
    refund: refund(path.join(dir, 'refund'), definition.refund),
    hold: hold ? { verdict: hold.verdict?.status ?? 'unknown',
      created: hold.achieved?.created, released: hold.achieved?.released,
      unresolved: hold.achieved?.unresolved, drainSeconds: hold.drainSeconds } : definition.hold,
    browsing: browse ? {
      verdict: browse.verdict?.status ?? 'unknown', rate: browse.achieved?.requestsPerSecond,
      requests: browse.achieved?.requests, offeredRate: browse.offered?.ratePerSecond, dropped: browse.achieved?.droppedIterations,
      failureRate: browse.achieved?.failureRate, checkRate: browse.achieved?.checkRate,
      latencyThresholdsPass: (browse.thresholds ?? []).some((item) => item.metric.startsWith('http_req_duration')) &&
        (browse.thresholds ?? []).filter((item) => item.metric.startsWith('http_req_duration')).every((item) => item.ok === true),
      endpoints: (browse.endpoints ?? []).map((item) => ({ name: item.name, p95Ms: item.latencyMs?.p95 })),
    } : definition.browsing,
  };
}

/** Preserve the first-attempt verdict independently of a post-retry verification file. */
function buildLatestRerun(curated, resultsRoot) {
  if (!curated?.vm || !curated?.mixed) return null;
  const definition = curated.mixed;
  const dir = runPath(resultsRoot, definition.parentId);
  const parent = readJson(path.join(dir, 'mixed.json'));
  const browsing = readJson(findFile(path.join(dir, 'browsing'), 'summary.json'));
  const control = readJson(runPath(resultsRoot, definition.controlId, 'summary.json'));
  const hold = readJson(path.join(dir, 'hold-expiry', 'summary.json'));
  const refundDir = path.join(dir, 'refund');
  const request = readJson(findFile(refundDir, 'summary.json'));
  const recordedVerdict = readJson(findFile(refundDir, 'verdict.json'));
  const followUp = readJson(findFile(refundDir, 'verification.json'));
  const standaloneDir = runPath(resultsRoot, definition.standalone.runId);
  const standaloneRequest = readJson(path.join(standaloneDir, 'summary.json'));
  const standaloneVerification = readJson(path.join(standaloneDir, 'verification.json'));
  const browse = (summary, fallback) => summary ? {
    rate: summary.achieved?.requestsPerSecond ?? null,
    p95Ms: endpointP95(summary),
    dropped: summary.achieved?.droppedIterations ?? null,
    verdict: summary.verdict?.status ?? 'unknown',
  } : fallback;
  return {
    ...curated,
    postFix: buildPostFix(curated.postFix, resultsRoot),
    mixed: {
      ...definition,
      sourceStatus: parent ? 'local' : 'curated',
      parentOk: parent ? parent.ok ?? null : definition.parentOk,
      children: parent ? (parent.children ?? []).map(({ name, ok, exitCode }) => ({ name, ok, exitCode })) : [
        { name: 'browsing', ok: true }, { name: 'hold-expiry', ok: true }, { name: 'refund', ok: false },
      ],
      browsing: browse(browsing, definition.browsing),
      control: browse(control, definition.control),
      hold: hold ? {
        created: hold.achieved?.created ?? null, released: hold.achieved?.released ?? null,
        unresolved: hold.achieved?.unresolved ?? null, drainSeconds: hold.drainSeconds ?? null,
        verdict: hold.verdict?.status ?? 'unknown',
      } : definition.hold,
      refund: {
        ...definition.refund,
        requestVerdict: request?.verdict?.status ?? definition.refund.requestVerdict,
        recordedCorrectnessVerdict: recordedVerdict?.dimensions?.correctness?.status ?? definition.refund.recordedCorrectnessVerdict,
      },
      followUp: followUp ? {
        ...definition.followUp, ...checkStats(followUp),
        cancelledBookings: followUp.summary?.cancelledBookings ?? null,
        expectedBookings: followUp.summary?.expectedBookings ?? null,
        refunds: followUp.summary?.refunds ?? null, providerEffects: followUp.summary?.providerEffects ?? null,
      } : definition.followUp,
      standalone: {
        ...definition.standalone,
        requestVerdict: standaloneRequest?.verdict?.status ?? definition.standalone.requestVerdict,
        ...(standaloneVerification ? {
          verificationOk: standaloneVerification.ok ?? null,
          cancelledBookings: standaloneVerification.summary?.cancelledBookings ?? null,
          expectedBookings: standaloneVerification.summary?.expectedBookings ?? null,
          refunds: standaloneVerification.summary?.refunds ?? null,
          providerEffects: standaloneVerification.summary?.providerEffects ?? null,
          failedChecks: checkStats(standaloneVerification).failedChecks,
        } : {}),
      },
    },
  };
}

function latestRunIndex(latest) {
  if (!latest) return [];
  const vmRows = latest.vm.rows.map((row) => ({
    id: `Candidate · ${row.label}`, phase: 'P9', suite: `${row.executions} execution(s) × ${row.duration}`,
    environment: 'VM candidate b15afc18 · curated aggregate',
    result: `${row.rate}/s; ${row.dropped} dropped each; ${row.latency}`,
    verdict: row.verdict, incident: row.verdict === 'fail', source: latest.sourceReport,
  }));
  const post = latest.postFix;
  const postRows = post ? [
    { id: post.parentId, phase: 'P10', suite: '15-minute post-fix mixed workload',
      environment: 'local image containers', result: `${post.browsing.dropped} browsing drops; refund and holds pass`,
      verdict: post.parentOk === false ? 'fail' : post.parentOk === true ? 'pass' : 'unknown', incident: post.parentOk === false, source: post.sourceReport },
    { id: post.standaloneId, phase: 'P10', suite: 'standalone eight-way cancellation',
      environment: 'local image containers', result: `${post.standalone.cancelledBookings}/8 cancelled; ${post.standalone.checks} verification checks`,
      verdict: post.standalone.requestVerdict, incident: false, source: post.sourceReport },
  ] : [];
  const previousRows = (post?.previousRuns ?? []).map((row) => ({
    id: row.parentId, phase: 'P10', suite: 'earlier loaded-host mixed execution',
    environment: 'local image containers', result: `${row.dropped} browsing drops; refund ${row.refundVerdict}; holds ${row.holdVerdict}`,
    verdict: row.parentOk ? 'pass' : 'fail', incident: !row.parentOk, source: post.sourceReport,
  }));
  return [...postRows, ...previousRows, ...vmRows, {
    id: latest.mixed.parentId, phase: 'P9', suite: '15-minute mixed browsing + holds + refunds',
    environment: 'local isolated', result: 'Browsing/holds pass; refund HTTP fail; post-retry reconciliation shown separately',
    verdict: latest.mixed.parentOk === false ? 'fail' : latest.mixed.parentOk === true ? 'pass' : 'missing',
    incident: latest.mixed.parentOk === false, source: latest.sourceReport,
  }, {
    id: 'P9 post-retry reconciliation', phase: 'P9', suite: 'follow-up verification, not a fresh mixed run',
    environment: 'local isolated', result: `${latest.mixed.followUp.cancelledBookings}/${latest.mixed.followUp.expectedBookings} cancelled; original mixed failure retained`,
    verdict: latest.mixed.followUp.ok === true ? 'pass (post-retry only)' : 'fail',
    incident: false, source: latest.sourceReport,
  }, {
    id: latest.mixed.standalone.runId, phase: 'P9', suite: 'separate refund reproduction',
    environment: 'local isolated', result: `${latest.mixed.standalone.cancelledBookings}/${latest.mixed.standalone.expectedBookings} cancelled; not the successful follow-up`,
    verdict: latest.mixed.standalone.requestVerdict, incident: true, source: latest.sourceReport,
  }];
}

function buildStripe(resultsRoot) {
  const summary = readJson(runPath(resultsRoot, 'stripe-test-mode-20261211', 'summary.json'));
  if (!summary) return { runId: 'stripe-test-mode-20261211', status: 'missing' };
  return {
    runId: 'stripe-test-mode-20261211',
    mode: summary.mode,
    ok: summary.ok,
    observed: summary.observed ?? null,
    checks: (summary.checks ?? []).map((check) => ({
      id: check.id,
      ok: check.ok,
      message: check.message,
    })),
    failedChecks: (summary.checks ?? []).filter((check) => !check.ok).length,
    source: 'loadtest/results/stripe-test-mode-20261211',
  };
}

function buildTelemetry(resultsRoot, curatedP1Vm) {
  const localDir = runPath(resultsRoot, 'p1-local-telemetry');
  const localSummary = readJson(path.join(localDir, 'telemetry', 'summary.json'));
  const localVerdict = readJson(path.join(localDir, 'verdict.json'));
  const localSources = Object.fromEntries(
    Object.entries(localSummary?.sources ?? {}).map(([name, value]) => [
      name,
      value.status,
    ]),
  );
  return {
    local: {
      runId: 'p1-local-telemetry',
      sources: localSources,
      observed: Object.values(localSources).filter((status) => status === 'observed').length,
      unavailable: Object.entries(localSources)
        .filter(([, status]) => status !== 'observed')
        .map(([name]) => name),
      verdicts: localVerdict?.dimensions ?? null,
      source: 'loadtest/results/p1-local-telemetry',
    },
    vm: curatedP1Vm,
    sourceStatuses: curatedP1Vm?.sources ?? {},
  };
}

function buildCapacity(curatedP2) {
  const configLabels = Object.fromEntries(
    (curatedP2?.configs ?? []).map((config) => [config.id, config.label]),
  );
  const points = (curatedP2?.points ?? []).map((point) => ({
    ...point,
    configLabel: configLabels[point.config] ?? point.config,
  }));
  return {
    sourceReport: curatedP2?.sourceReport ?? null,
    environment: curatedP2?.environment ?? null,
    note: curatedP2?.note ?? null,
    configs: curatedP2?.configs ?? [],
    points,
    poolMatrix: curatedP2?.poolMatrix ?? [],
    mysqlFix: curatedP2?.mysqlFix ?? null,
    incident: curatedP2?.incident ?? null,
  };
}

function buildRecovery(curatedRecovery) {
  return {
    note: curatedRecovery?.note ?? null,
    rows: curatedRecovery?.rows ?? [],
  };
}

function buildRunIndex({
  holds,
  restart,
  competing,
  mixed,
  payouts,
  mixedFinancial,
  stripe,
  telemetry,
  capacity,
  recovery,
}) {
  const runs = [];
  for (const cohort of holds.cohorts) {
    runs.push({
      id: cohort.runId,
      phase: 'P4',
      suite: 'hold expiry',
      environment: 'local isolated',
      result: `${cohort.released ?? '?'}/${cohort.offered ?? '?'} released`,
      verdict: cohort.verdict,
      incident: false,
      source: cohort.source,
    });
  }
  runs.push({
    id: restart.runId,
    phase: 'P4',
    suite: 'worker restart',
    environment: 'local isolated',
    result: `${restart.released ?? '?'}/${restart.offered ?? '?'} released`,
    verdict: restart.verdict,
    incident: false,
    source: restart.source,
  });
  runs.push({
    id: competing.runId,
    phase: 'P4',
    suite: 'competing scans',
    environment: 'local isolated',
    result: `${competing.released ?? '?'}/${competing.offered ?? '?'} released`,
    verdict: competing.verdict,
    incident: false,
    source: competing.source,
  });
  runs.push({
    id: mixed.parentId,
    phase: 'P4',
    suite: 'mixed browsing + holds',
    environment: 'local isolated',
    result: `${mixed.hold?.released ?? '?'}/${mixed.hold?.created ?? '?'} holds; browsing ${mixed.browsing?.p95Ms ?? '?'} ms p95`,
    verdict: mixed.parentOk ? 'pass' : 'fail',
    incident: false,
    source: mixed.source,
  });
  runs.push({
    id: payouts.runId,
    phase: 'P6',
    suite: 'payout cases',
    environment: 'isolated component',
    result: `${payouts.passed ?? '?'}/${payouts.caseCount ?? '?'} cases`,
    verdict: payouts.ok ? 'pass' : 'fail',
    incident: false,
    source: payouts.source,
  });
  runs.push({
    id: mixedFinancial.parentId,
    phase: 'P7',
    suite: 'mixed browsing + holds + refunds',
    environment: 'local isolated',
    result: `browsing ${mixedFinancial.browsing?.p95Ms ?? '?'} ms p95; ${mixedFinancial.hold?.released ?? '?'} holds; ${mixedFinancial.refund?.summary?.refunds ?? '?'} refunds`,
    verdict: mixedFinancial.parentOk ? 'pass' : 'fail',
    incident: false,
    source: mixedFinancial.source,
  });
  if (mixedFinancial.standaloneRefund) {
    runs.push({
      id: 'p7-refund-8vus',
      phase: 'P7',
      suite: '8-way cancellation',
      environment: 'local isolated',
      result: `${mixedFinancial.standaloneRefund.summary?.cancelledBookings ?? '?'}/${mixedFinancial.standaloneRefund.summary?.expectedBookings ?? '?'} cancelled`,
      verdict: mixedFinancial.standaloneRefund.ok ? 'pass' : 'fail',
      incident: false,
      source: 'loadtest/results/p7-refund-8vus',
    });
  }
  runs.push({
    id: stripe.runId,
    phase: 'P3',
    suite: 'Stripe test mode',
    environment: 'real Stripe test API',
    result: `${stripe.checks?.length ?? '?'} checks`,
    verdict: stripe.ok ? 'pass' : 'fail',
    incident: false,
    source: stripe.source,
  });
  runs.push({
    id: telemetry.local.runId,
    phase: 'P1',
    suite: 'telemetry pipeline',
    environment: 'local isolated',
    result: `${telemetry.local.observed} sources observed`,
    verdict: telemetry.local.verdicts?.evidence?.status ?? 'unknown',
    incident: false,
    source: telemetry.local.source,
  });
  runs.push({
    id: telemetry.vm.runId,
    phase: 'P1',
    suite: 'VM telemetry',
    environment: 'VM D 4×1 CPU',
    result: `${telemetry.vm.achievedRate}/s, ${telemetry.vm.droppedIterations} dropped`,
    verdict: 'evidence pass / performance fail',
    incident: true,
    source: 'lab host: p1-vm-telemetry-20261211',
  });
  for (const config of capacity.configs) {
    runs.push({
      id: `P2-${config.id}`,
      phase: 'P2',
      suite: `capacity ${config.label}`,
      environment: 'VM capacity',
      result: config.result,
      verdict:
        config.mixedRate != null ? 'pass / mixed / fail' : 'pass / fail',
      incident: false,
      source: capacity.sourceReport,
    });
  }
  for (const row of recovery.rows) {
    runs.push({
      id: row.runId,
      phase: 'P7',
      suite: row.experiment,
      environment: 'local or VM lab',
      result: row.recovery,
      verdict: row.verdict,
      incident: row.experiment === 'API interruption',
      source: row.report,
    });
  }
  const unique = [];
  const seen = new Set();
  for (const run of runs) {
    if (seen.has(run.id)) continue;
    seen.add(run.id);
    unique.push(run);
  }
  return unique.sort((a, b) => a.phase.localeCompare(b.phase) || a.id.localeCompare(b.id));
}

export function buildDashboard({
  resultsRoot = DEFAULT_RESULTS,
  curatedRoot = path.join(HERE, 'data', 'curated'),
} = {}) {
  const program = readJson(path.join(curatedRoot, 'program.json')) ?? {};
  const curatedP2 = readJson(path.join(curatedRoot, 'p2.json')) ?? {};
  const curatedP1Vm = readJson(path.join(curatedRoot, 'p1-vm.json')) ?? null;
  const curatedRecovery = readJson(path.join(curatedRoot, 'recovery.json')) ?? {};
  const latest = buildLatestRerun(readJson(path.join(curatedRoot, 'latest-rerun.json')), resultsRoot);

  const holds = buildHolds(resultsRoot);
  const restart = buildRestart(resultsRoot);
  const competing = buildCompeting(resultsRoot);
  const mixed = buildMixedHolds(resultsRoot);
  const payouts = buildPayouts(resultsRoot);
  const mixedFinancial = buildMixedFinancial(resultsRoot);
  const stripe = buildStripe(resultsRoot);
  const telemetry = buildTelemetry(resultsRoot, curatedP1Vm);
  const capacity = buildCapacity(curatedP2);
  const recovery = buildRecovery(curatedRecovery);

  const sources = [
    ...(latest ? [
      { name: 'Latest VM candidate rerun', status: 'curated', path: latest.sourceReport },
      { name: 'Latest P9 mixed run', status: latest.mixed.sourceStatus, path: latest.mixed.source },
    ] : []),
    { name: 'P4 hold runs', status: holds.cohorts.some((entry) => entry.status === 'observed') ? 'local' : 'missing', path: 'loadtest/results/p4-*' },
    { name: 'P6 payout cases', status: payouts.ok == null ? 'missing' : 'local', path: 'loadtest/results/p6-cases' },
    { name: 'P7 mixed run', status: mixedFinancial.parentOk == null ? 'missing' : 'local', path: 'loadtest/results/p7-mixed-financial5' },
    { name: 'P3 Stripe test mode', status: stripe.status === 'missing' ? 'missing' : 'local', path: 'loadtest/results/stripe-test-mode-20261211' },
    { name: 'P1 local telemetry', status: telemetry.local.observed > 0 ? 'local' : 'missing', path: 'loadtest/results/p1-local-telemetry' },
    { name: 'P1 VM telemetry', status: 'curated', path: curatedP1Vm?.sourceReport ?? 'loadtest/reports/2026-12-11-p1-vm-telemetry.md' },
    { name: 'P2 capacity', status: 'curated', path: curatedP2.sourceReport ?? 'loadtest/reports/2026-12-08-p2-vm-discovery.md' },
  ];

  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    program: {
      ...program,
      reports: program.reports ?? [],
    },
    capacity,
    latest,
    correctness: {
      holds,
      restart,
      competing,
      mixedHolds: mixed,
      payouts,
      mixed: mixedFinancial,
      stripe,
      telemetry,
    },
    incident: {
      primary: capacity.incident,
      vm: curatedP1Vm,
      recovery,
    },
    runs: [...latestRunIndex(latest), ...buildRunIndex({
      holds,
      restart,
      competing,
      mixed,
      payouts,
      mixedFinancial,
      stripe,
      telemetry,
      capacity,
      recovery,
    })],
    meta: {
      sources,
      caveats: [
        'Raw run artifacts are gitignored; a fresh clone shows curated capacity/VM data until the local runs are present.',
        'P6 is a component benchmark, not admin HTTP or scheduler latency.',
        'P3 is real Stripe test mode, not a Stripe benchmark and not a real Connect transfer.',
        'The P1 VM run is evidence pass / performance fail; it is not a capacity result.',
        'VM results do not establish production capacity; the separate production baseline is linked as its own evidence.',
        'VM 90/s endurance remains provisional (1/3 zero-drop). P10 clean mixed checks pass; earlier P10 dropped-iteration runs and historical P9 refund failure remain visible.',
      ],
    },
  };
}

export function validateDashboard(data) {
  const errors = [];
  if (data?.schemaVersion !== 1) errors.push('schemaVersion must be 1');
  if (!Array.isArray(data?.program?.facts) || data.program.facts.length === 0) {
    errors.push('program.facts is empty');
  }
  if (!Array.isArray(data?.runs)) errors.push('runs must be an array');
  if (!Array.isArray(data?.capacity?.configs)) errors.push('capacity.configs must be an array');
  if (!Array.isArray(data?.correctness?.payouts?.cases)) errors.push('payout cases missing');
  if (data?.latest?.postFix?.parentOk === true &&
      (data.latest.postFix.browsing?.dropped > 0 || data.latest.postFix.browsing?.verdict !== 'pass' ||
       data.latest.postFix.refund?.requestVerdict !== 'pass' || data.latest.postFix.refund?.verificationOk !== true ||
       data.latest.postFix.hold?.verdict !== 'pass')) {
    errors.push('P10 mixed parent cannot pass with failed or inconclusive children');
  }
  if (data?.latest) {
    if (!Array.isArray(data.latest.vm?.rows)) errors.push('latest VM rows missing');
    if (!data.latest.vm?.caveat) errors.push('latest VM operating-rate caveat missing');
    if (data.latest.mixed?.parentOk === true && data.latest.mixed?.refund?.requestVerdict === 'fail') {
      errors.push('latest mixed parent cannot pass while refund requests failed');
    }
  }
  return { ok: errors.length === 0, errors };
}

function main() {
  const args = process.argv.slice(2);
  const resultsIndex = args.indexOf('--results');
  const outIndex = args.indexOf('--out');
  const resultsRoot = resultsIndex === -1 ? DEFAULT_RESULTS : path.resolve(args[resultsIndex + 1]);
  const outFile = outIndex === -1 ? DEFAULT_OUT : path.resolve(args[outIndex + 1]);
  const data = buildDashboard({ resultsRoot });
  const validation = validateDashboard(data);
  if (!validation.ok) {
    process.stderr.write(`dashboard: invalid dataset\n${validation.errors.join('\n')}\n`);
    process.exit(1);
  }
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, `${JSON.stringify(data, null, 2)}\n`);
  process.stdout.write(
    `dashboard: ${data.runs.length} runs, ${data.capacity.points.length} capacity points, ` +
      `${data.correctness.payouts.cases.length} payout cases -> ${path.relative(REPO_ROOT, outFile)}\n`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
