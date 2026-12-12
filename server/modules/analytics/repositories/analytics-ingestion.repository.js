const { QueryTypes } = require('sequelize');

const sequelize = require('@platform/database/connection');
const { AnalyticsSearchLogs, AnalyticsHotelViewEvents } = require('@platform/database');

const DEFAULT_PURGE_BATCH = 5000;

/**
 * Analytics write repository.
 *
 * `INSERT IGNORE` keeps ingestion idempotent: the event id is the primary key,
 * so a retried/replayed event cannot duplicate a row. This is the same write
 * the Go consumer performed, minus the broker hop.
 */

async function insertSearchLogs(rows) {
  const batch = Array.isArray(rows) ? rows : [];
  if (batch.length === 0) return 0;
  await AnalyticsSearchLogs.bulkCreate(batch, { ignoreDuplicates: true });
  return batch.length;
}

async function insertHotelViewEvents(rows) {
  const batch = Array.isArray(rows) ? rows : [];
  if (batch.length === 0) return 0;
  await AnalyticsHotelViewEvents.bulkCreate(batch, { ignoreDuplicates: true });
  return batch.length;
}

async function insertSearchLog(row) {
  return insertSearchLogs([row]);
}

async function insertHotelViewEvent(row) {
  return insertHotelViewEvents([row]);
}

async function purgeSearchLogsBefore(before, batch = DEFAULT_PURGE_BATCH) {
  const deleted = await sequelize.query(
    'DELETE FROM analytics_search_logs WHERE search_time < :before ORDER BY search_time, search_id LIMIT :batch',
    {
      replacements: { before, batch: Math.max(1, Number(batch) || DEFAULT_PURGE_BATCH) },
      type: QueryTypes.BULKDELETE,
    }
  );

  return Number(deleted) || 0;
}

async function purgeHotelViewEventsBefore(before, batch = DEFAULT_PURGE_BATCH) {
  const deleted = await sequelize.query(
    'DELETE FROM analytics_hotel_view_events WHERE viewed_at < :before ORDER BY viewed_at, event_id LIMIT :batch',
    {
      replacements: { before, batch: Math.max(1, Number(batch) || DEFAULT_PURGE_BATCH) },
      type: QueryTypes.BULKDELETE,
    }
  );

  return Number(deleted) || 0;
}

module.exports = {
  insertHotelViewEvent,
  insertHotelViewEvents,
  insertSearchLog,
  insertSearchLogs,
  purgeHotelViewEventsBefore,
  purgeSearchLogsBefore,
};
