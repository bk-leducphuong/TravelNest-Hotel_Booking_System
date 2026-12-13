/**
 * `handleSummary` for every suite: one artifact contract, one console table.
 *
 * The normalization lives in `lib/analysis/summary.mjs` so Node can test it and compare
 * results with the exact code that wrote them.
 */

import { formatSummaryConsole, normalizeSummary } from '../../lib/analysis/summary.mjs';
import { ACCEPTANCE_POLICY_VERSION } from '../../lib/thresholds.mjs';
import { cfg } from './config.js';

/**
 * @param {object} [options]
 * @param {string[]} [options.endpoints] endpoint names to report, in order
 */
export function makeHandleSummary(options = {}) {
  return function handleSummary(data) {
    const runDurationMs = data?.state?.testRunDurationMs;
    const startedAt =
      typeof runDurationMs === 'number'
        ? new Date(Date.now() - runDurationMs).toISOString()
        : new Date().toISOString();

    const arrival = ['capacity', 'soak', 'spike', 'recovery'].includes(cfg.profile);

    const artifact = normalizeSummary(data, {
      runId: cfg.runId,
      suite: cfg.suite,
      profile: cfg.profile,
      target: cfg.target,
      dataset: cfg.dataset,
      minSamples: cfg.minSamples,
      startedAt,
      load: {
        rate: arrival ? cfg.rate : null,
        peakRate: cfg.profile === 'spike' ? cfg.peakRate : null,
        timeUnit: arrival ? cfg.timeUnit : null,
        duration: cfg.duration,
        ramping: cfg.profile === 'spike',
        vus:
          cfg.suite === 'read' && (cfg.profile === 'baseline' || cfg.profile === 'smoke')
            ? cfg.peakVus
            : null,
      },
      acceptancePolicyVersion: ACCEPTANCE_POLICY_VERSION,
      endpoints: options.endpoints,
      businessMetrics: options.businessMetrics === true,
    });

    return {
      stdout: formatSummaryConsole(artifact),
      [`${cfg.resultDir}/summary.json`]: JSON.stringify(artifact, null, 2),
    };
  };
}