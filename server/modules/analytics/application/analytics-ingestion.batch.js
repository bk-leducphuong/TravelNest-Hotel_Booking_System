const {
  insertHotelViewEvents,
  insertSearchLogs,
} = require('../infrastructure/analytics-ingestion.repository');

/**
 * Apply one ingestion batch in the worker.
 *
 * `bulkCreate(..., { ignoreDuplicates: true })` keeps retries idempotent: the
 * event id is the primary key, so replaying a batch cannot duplicate rows.
 *
 * @param {{searchLogs?: object[], viewEvents?: object[]}} batch
 * @returns {Promise<{searchLogs: number, viewEvents: number}>}
 */
async function processIngestionBatch(batch = {}) {
  const searchLogs = Array.isArray(batch.searchLogs) ? batch.searchLogs : [];
  const viewEvents = Array.isArray(batch.viewEvents) ? batch.viewEvents : [];

  if (searchLogs.length > 0) await insertSearchLogs(searchLogs);
  if (viewEvents.length > 0) await insertHotelViewEvents(viewEvents);

  return { searchLogs: searchLogs.length, viewEvents: viewEvents.length };
}

module.exports = { processIngestionBatch };
