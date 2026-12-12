const logger = require('@platform/logging');
const checks = require('./checks');
const { formatCheckResult, getUptime } = require('./status');
const { checkMySQLConnection, checkRedisConnection } = require('./checks');

/**
 * Comprehensive health status across all dependencies.
 *
 * Overall status: `unhealthy` if any dependency is unhealthy, else `degraded`
 * if any is not healthy, else `healthy`.
 */
async function getHealthStatus() {
  const settled = await Promise.allSettled([
    checks.checkNodeProcess(),
    checks.checkMySQLConnection(),
    checks.checkRedisConnection(),
    checks.checkMinIOConnection(),
  ]);

  const [nodeCheck, mysqlCheck, redisCheck, minioCheck] = settled;

  const services = {
    node: formatCheckResult(nodeCheck),
    mysql: formatCheckResult(mysqlCheck),
    redis: formatCheckResult(redisCheck),
    minio: formatCheckResult(minioCheck),
  };

  const allHealthy = Object.values(services).every((service) => service.status === 'healthy');
  const anyUnhealthy = Object.values(services).some((service) => service.status === 'unhealthy');

  let status = 'healthy';
  if (anyUnhealthy) {
    status = 'unhealthy';
  } else if (!allHealthy) {
    status = 'degraded';
  }

  return {
    status,
    timestamp: new Date().toISOString(),
    uptime: getUptime(),
    services,
    version: process.env.npm_package_version || '1.0.0',
    environment: process.env.NODE_ENV || 'development',
  };
}

/**
 * Readiness probe: the critical dependencies (MySQL, Redis) are healthy.
 */
async function getReadiness() {
  try {
    const [mysqlCheck, redisCheck] = await Promise.allSettled([
      checkMySQLConnection(),
      checkRedisConnection(),
    ]);

    const mysqlHealthy = mysqlCheck.status === 'fulfilled' && mysqlCheck.value.status === 'healthy';
    const redisHealthy = redisCheck.status === 'fulfilled' && redisCheck.value.status === 'healthy';

    const ready = mysqlHealthy && redisHealthy;

    return {
      status: ready ? 'ready' : 'not_ready',
      timestamp: new Date().toISOString(),
      checks: {
        mysql: mysqlHealthy,
        redis: redisHealthy,
      },
    };
  } catch (error) {
    logger.error('Readiness check failed:', error);
    return {
      status: 'not_ready',
      timestamp: new Date().toISOString(),
      error: error.message,
    };
  }
}

/**
 * Liveness probe: the process is running.
 */
function getLiveness() {
  return {
    status: 'ok',
    timestamp: new Date().toISOString(),
  };
}

module.exports = { getHealthStatus, getReadiness, getLiveness };
