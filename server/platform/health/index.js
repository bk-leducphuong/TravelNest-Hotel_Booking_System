const { getHealthStatus } = require('./health.service');
const { getLiveness } = require('./health.service');
const { getReadiness } = require('./health.service');
const healthRoutes = require('./health.routes');

/**
 * Health platform component - public interface.
 *
 * Cross-cutting health checks for the HTTP liveness/readiness probes.
 */
module.exports = {
  healthRoutes,
  getHealthStatus,
  getLiveness,
  getReadiness,
};
