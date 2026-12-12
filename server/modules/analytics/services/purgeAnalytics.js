const { setTimeout: pause } = require('node:timers/promises');

const logger = require('@platform/logging');

const {
  purgeHotelViewEventsBefore,
  purgeSearchLogsBefore,
} = require('../repositories/analytics-ingestion.repository');

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_SEARCH_RETENTION_DAYS = 730;
const DEFAULT_VIEW_RETENTION_DAYS = 90;

function integer(value, fallback, min = 1) {
  if (value === undefined || value === '') return fallback;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min ? parsed : fallback;
}

/** Limit both query size and total work; leave remaining expired rows for the next run. */
async function purgeTable(
  purgeBefore,
  cutoff,
  { batchSize, maxBatches, maxDurationMs, batchDelayMs, clock = Date.now, sleep = pause }
) {
  const started = clock();
  let deleted = 0;
  let batches = 0;
  while (batches < maxBatches && clock() - started < maxDurationMs) {
    const count = await purgeBefore(cutoff, batchSize);
    deleted += count;
    batches += 1;
    if (count < batchSize) return { deleted, batches, moreMayRemain: false };
    if (batches < maxBatches && batchDelayMs > 0) await sleep(batchDelayMs);
  }
  // A full last batch does not prove there are leftovers; report uncertainty.
  return { deleted, batches, moreMayRemain: true };
}

async function purgeAnalytics({ now = new Date() } = {}) {
  if (process.env.ANALYTICS_PURGE_ENABLED === 'false') {
    logger.info('Analytics retention disabled by diagnostic configuration');
    return { searchLogs: 0, hotelViews: 0, skipped: true };
  }
  const searchRetentionDays = integer(
    process.env.ANALYTICS_SEARCH_RETENTION_DAYS,
    DEFAULT_SEARCH_RETENTION_DAYS
  );
  const viewRetentionDays = integer(
    process.env.ANALYTICS_VIEW_RETENTION_DAYS,
    DEFAULT_VIEW_RETENTION_DAYS
  );
  const policy = {
    batchSize: integer(process.env.ANALYTICS_PURGE_BATCH_SIZE, 1000),
    maxBatches: integer(process.env.ANALYTICS_PURGE_MAX_BATCHES, 200),
    maxDurationMs: integer(process.env.ANALYTICS_PURGE_MAX_DURATION_MS, 30000),
    batchDelayMs: integer(process.env.ANALYTICS_PURGE_BATCH_DELAY_MS, 50, 0),
  };
  const searchCutoff = new Date(now.getTime() - searchRetentionDays * DAY_MS);
  const viewCutoff = new Date(now.getTime() - viewRetentionDays * DAY_MS);
  const search = await purgeTable(purgeSearchLogsBefore, searchCutoff, policy);
  const views = await purgeTable(purgeHotelViewEventsBefore, viewCutoff, policy);
  const result = {
    searchLogs: search.deleted,
    hotelViews: views.deleted,
    retention: { search, views },
  };
  if (search.deleted || views.deleted || search.moreMayRemain || views.moreMayRemain) {
    logger.info(
      { ...result, policy, searchRetentionDays, viewRetentionDays },
      'Analytics retention purge bounded pass'
    );
  }
  return result;
}

module.exports = {
  DEFAULT_SEARCH_RETENTION_DAYS,
  DEFAULT_VIEW_RETENTION_DAYS,
  purgeAnalytics,
  purgeTable,
};
