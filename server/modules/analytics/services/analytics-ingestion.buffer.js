const logger = require('@platform/logging');

const { enqueueIngestionBatch } = require('../jobs/analytics-ingestion.queue');

function positiveInteger(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

const BATCH_SIZE = positiveInteger(process.env.ANALYTICS_INGESTION_BATCH_SIZE, 100);
const FLUSH_MS = positiveInteger(process.env.ANALYTICS_INGESTION_FLUSH_MS, 1000);

let pending = { searchLogs: [], viewEvents: [] };
let timer = null;
let flushing = Promise.resolve();

function pendingCount() {
  return pending.searchLogs.length + pending.viewEvents.length;
}

function takeBatch() {
  const batch = pending;
  pending = { searchLogs: [], viewEvents: [] };
  return batch;
}

function clearTimer() {
  if (!timer) return;
  clearTimeout(timer);
  timer = null;
}

function scheduleFlush() {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    flushIngestionBuffer();
  }, FLUSH_MS);
  // Never keep the API process alive just to flush telemetry.
  timer.unref?.();
}

/**
 * Flush the pending rows through the ingestion queue.
 *
 * Best-effort by design: analytics must never fail a search response, so an
 * enqueue failure is logged and the batch is dropped. Flushes are chained so
 * two overlapping timers cannot enqueue out of order.
 *
 * @returns {Promise<void>} resolves when the current batch is enqueued
 */
function flushIngestionBuffer() {
  clearTimer();
  const batch = takeBatch();
  if (!batch.searchLogs.length && !batch.viewEvents.length) return flushing;

  flushing = flushing
    .then(() => enqueueIngestionBatch(batch))
    .catch((error) =>
      logger.error(
        {
          error: error.message,
          searchLogs: batch.searchLogs.length,
          viewEvents: batch.viewEvents.length,
        },
        'Failed to enqueue analytics ingestion batch'
      )
    );

  return flushing;
}

function push(kind, row) {
  // Diagnostic ablation only; enabled by default in normal operation.
  if (!row || process.env.ANALYTICS_INGESTION_ENABLED === 'false') return;
  pending[kind].push(row);
  if (pendingCount() >= BATCH_SIZE) flushIngestionBuffer();
  else scheduleFlush();
}

function bufferSearchLog(row) {
  push('searchLogs', row);
}

function bufferHotelViewEvent(row) {
  push('viewEvents', row);
}

/** Flush whatever is pending, for tests and graceful shutdown. */
async function stopIngestionBuffer() {
  await flushIngestionBuffer();
}

module.exports = {
  BATCH_SIZE,
  FLUSH_MS,
  bufferHotelViewEvent,
  bufferSearchLog,
  flushIngestionBuffer,
  pendingCount,
  stopIngestionBuffer,
};
