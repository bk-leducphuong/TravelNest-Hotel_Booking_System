const { QueryTypes } = require('sequelize');

const sequelize = require('@config/database.config');
const { AnalyticsSearchLogs, AnalyticsHotelViewEvents } = require('@platform/database');

const DEFAULT_PURGE_BATCH = 5000;

/**
 * Analytics write repository.
 *
 * `INSERT IGNORE` keeps ingestion idempotent: the event id is the primary key,
 * so a retried/replayed event cannot duplicate a row. This is the same write
 * the Go consumer performed, minus the broker hop.
 */

async function insertSearchLog(row) {
  await AnalyticsSearchLogs.bulkCreate([row], { ignoreDuplicates: true });
}

async function insertHotelViewEvent(row) {
  await AnalyticsHotelViewEvents.bulkCreate([row], { ignoreDuplicates: true });
}

async function purgeSearchLogsBefore(before, batch = DEFAULT_PURGE_BATCH) {
  const deleted = await sequelize.query(
    'DELETE FROM analytics_search_logs WHERE search_time < :before LIMIT :batch',
    {
      replacements: { before, batch: Math.max(1, Number(batch) || DEFAULT_PURGE_BATCH) },
      type: QueryTypes.BULKDELETE,
    }
  );

  return Number(deleted) || 0;
}

async function purgeHotelViewEventsBefore(before, batch = DEFAULT_PURGE_BATCH) {
  const deleted = await sequelize.query(
    'DELETE FROM analytics_hotel_view_events WHERE viewed_at < :before LIMIT :batch',
    {
      replacements: { before, batch: Math.max(1, Number(batch) || DEFAULT_PURGE_BATCH) },
      type: QueryTypes.BULKDELETE,
    }
  );

  return Number(deleted) || 0;
}

module.exports = {
  insertHotelViewEvent,
  insertSearchLog,
  purgeHotelViewEventsBefore,
  purgeSearchLogsBefore,
};
