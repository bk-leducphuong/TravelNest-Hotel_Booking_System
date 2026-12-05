const logger = require('@config/logger.config');

const {
  purgeHotelViewEventsBefore,
  purgeSearchLogsBefore,
} = require('../infrastructure/analytics-ingestion.repository');

const DAY_MS = 24 * 60 * 60 * 1000;

const DEFAULT_SEARCH_RETENTION_DAYS = 730;
const DEFAULT_VIEW_RETENTION_DAYS = 90;
const DEFAULT_BATCH_SIZE = 5000;

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * Delete one table's expired rows in batches until it is caught up.
 * Bounded deletion keeps a large purge from holding one long transaction.
 */
async function purgeTable(purgeBefore, cutoff, batchSize) {
  let total = 0;

  for (;;) {
    const deleted = await purgeBefore(cutoff, batchSize);
    total += deleted;
    if (deleted < batchSize) break;
  }

  return total;
}

async function purgeAnalytics({ now = new Date() } = {}) {
  const searchRetentionDays = parsePositiveInt(
    process.env.ANALYTICS_SEARCH_RETENTION_DAYS,
    DEFAULT_SEARCH_RETENTION_DAYS
  );
  const viewRetentionDays = parsePositiveInt(
    process.env.ANALYTICS_VIEW_RETENTION_DAYS,
    DEFAULT_VIEW_RETENTION_DAYS
  );
  const batchSize = parsePositiveInt(process.env.ANALYTICS_PURGE_BATCH_SIZE, DEFAULT_BATCH_SIZE);

  const searchCutoff = new Date(now.getTime() - searchRetentionDays * DAY_MS);
  const viewCutoff = new Date(now.getTime() - viewRetentionDays * DAY_MS);

  const searchLogs = await purgeTable(purgeSearchLogsBefore, searchCutoff, batchSize);
  const hotelViews = await purgeTable(purgeHotelViewEventsBefore, viewCutoff, batchSize);

  if (searchLogs > 0 || hotelViews > 0) {
    logger.info(
      { searchLogs, hotelViews, searchRetentionDays, viewRetentionDays },
      'Analytics retention purge complete'
    );
  }

  return { searchLogs, hotelViews };
}

module.exports = {
  DEFAULT_SEARCH_RETENTION_DAYS,
  DEFAULT_VIEW_RETENTION_DAYS,
  purgeAnalytics,
};
