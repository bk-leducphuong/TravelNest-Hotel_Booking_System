const { metricsMiddleware } = require('./metrics.middleware');
const { startMetricsServer } = require('./metrics.server');
const { recordBookingCheckout, recordBookingConfirmation } = require('./business.metrics');
const { wrapSequelizeLogging } = require('./db.metrics');
const { instrumentQueueDepths } = require('./queue-depth.metrics');
const { instrumentSequelizePool } = require('./pool.metrics');
const { instrumentWorker } = require('./queue.metrics');
const { instrumentRedisClient } = require('./redis.metrics');
const { createMetrics, getMetrics } = require('./registry');

/**
 * Metrics platform component - public interface.
 *
 * Histograms and counters are exposed on a dedicated port and scraped by the
 * cluster's Alloy collector (see deploy/k8s/monitoring).
 */
module.exports = {
  createMetrics,
  getMetrics,
  instrumentQueueDepths,
  instrumentRedisClient,
  instrumentSequelizePool,
  instrumentWorker,
  metricsMiddleware,
  recordBookingCheckout,
  recordBookingConfirmation,
  startMetricsServer,
  wrapSequelizeLogging,
};
