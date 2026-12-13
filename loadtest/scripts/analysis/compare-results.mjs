#!/usr/bin/env node
/**
 * Compare one or more load-test runs.
 *
 *   node scripts/analysis/compare-results.mjs results/run-a results/run-b
 *   node scripts/analysis/compare-results.mjs --json results/run-a results/run-b
 *   node scripts/analysis/compare-results.mjs --override results/local-cold results/staging-warm
 *   node scripts/analysis/compare-results.mjs --matrix results/capacity-5 results/capacity-10 ...
 *
 * A run directory must contain `manifest.json` and `summary.json`. Runs that
 * differ in suite, profile, workload mix, dataset, target or generator are
 * refused (exit 1) unless `--override` is passed; the override and every
 * difference are printed so the report cannot quietly drop the caveat.
 *
 * `--matrix` sorts the runs by offered rate and reports the highest passing rate
 * and the lowest failing rate, which is the capacity boundary.
 *
 * Exit codes: 0 comparable/reported, 1 not comparable, 2 usage error.
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { capacityBoundary, compareRuns, describeRun, toMarkdown } from '../../lib/analysis/compare.mjs';

function usage(message) {
  if (message) process.stderr.write(`compare-results: ${message}\n`);
  process.stderr.write(
    'usage: compare-results.mjs [--json|--markdown] [--matrix] [--override] <run-dir>...\n'
  );
  process.exitCode = 2;
  return 2;
}

function loadRun(input) {
  const resolved = path.resolve(input);
  const runDir = resolved.endsWith('.json') ? path.dirname(resolved) : resolved;
  const manifestPath = path.join(runDir, 'manifest.json');
  const summaryPath = path.join(runDir, 'summary.json');

  if (!existsSync(manifestPath)) throw new Error(`missing ${manifestPath}`);
  if (!existsSync(summaryPath)) throw new Error(`missing ${summaryPath}`);

  return {
    runDir,
    manifest: JSON.parse(readFileSync(manifestPath, 'utf8')),
    summary: JSON.parse(readFileSync(summaryPath, 'utf8')),
    environment: existsSync(path.join(runDir, 'environment.json'))
      ? JSON.parse(readFileSync(path.join(runDir, 'environment.json'), 'utf8')) : null,
  };
}

function matrixMarkdown(boundary) {
  const lines = [];
  lines.push('| rate | requests | throughput | dropped | failed | verdict |');
  lines.push('| --- | --- | --- | --- | --- | --- |');
  for (const run of boundary.runs) {
    lines.push(
      `| ${run.offeredRate ?? '-'}/s | ${run.requests} | ${run.throughputRps ?? '-'}/s | ` +
        `${run.droppedIterations} | ` +
        `${run.failureRate === null ? '-' : `${(run.failureRate * 100).toFixed(2)}%`} | ${run.verdict} |`
    );
  }
  lines.push('');
  const inconclusive = boundary.runs.filter((run) => run.verdict === 'inconclusive').length;
  if (boundary.lastPassing) {
    lines.push(`Highest passing rate: ${boundary.lastPassing.offeredRate}/s (${boundary.lastPassing.runId})`);
  } else if (inconclusive > 0) {
    lines.push(
      `No passing rate: ${inconclusive} run(s) were inconclusive (too few samples or dropped ` +
        'iterations). Fix the cause and rerun; do not read this as a capacity boundary.'
    );
  } else {
    lines.push('No passing rate: the lowest rate already failed.');
  }

  if (boundary.firstFailing) {
    lines.push(`First failing rate: ${boundary.firstFailing.offeredRate}/s (${boundary.firstFailing.runId})`);
  } else if (boundary.lowerBoundOnly && boundary.lastPassing) {
    lines.push('No failing rate was reached: this is a LOWER BOUND on capacity, not a maximum.');
  }
  return `${lines.join('\n')}\n`;
}

function main(argv) {
  const flags = new Set();
  const inputs = [];
  for (const arg of argv) {
    if (arg === '--json' || arg === '--markdown' || arg === '--matrix' || arg === '--override') {
      flags.add(arg);
    } else if (arg.startsWith('--')) {
      return usage(`unknown option: ${arg}`);
    } else {
      inputs.push(arg);
    }
  }
  if (inputs.length === 0) return usage('no run directories given');

  let entries;
  try {
    entries = inputs.map(loadRun);
  } catch (error) {
    return usage(error.message);
  }

  if (flags.has('--matrix')) {
    const boundary = capacityBoundary(entries);
    if (flags.has('--json')) {
      process.stdout.write(
        JSON.stringify(
          {
            lowerBoundOnly: boundary.lowerBoundOnly,
            lastPassing: boundary.lastPassing,
            firstFailing: boundary.firstFailing,
            runs: boundary.runs,
          },
          null,
          2
        )
      );
    } else {
      process.stdout.write(matrixMarkdown(boundary));
    }
    return 0;
  }

  const report = compareRuns(entries, { override: flags.has('--override') });

  if (flags.has('--json')) {
    process.stdout.write(JSON.stringify(report, null, 2));
  } else {
    process.stdout.write(toMarkdown(report));
  }

  if (!report.ok) {
    process.stderr.write('\nrefusing to compare: the runs differ in a way that changes the result\n');
    for (const blocker of report.blockers) process.stderr.write(`  - ${blocker.message}\n`);
    process.stderr.write('pass --override only if the report will carry the caveat\n');
    return 1;
  }

  // Single-run reports are informational; they are never a comparison.
  if (entries.length === 1 && flags.has('--json')) {
    process.stderr.write(`single run: ${describeRun(entries[0]).verdict}\n`);
  }
  return 0;
}

process.exitCode = main(process.argv.slice(2));
