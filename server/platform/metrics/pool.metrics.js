const client = require('prom-client');

const { getMetrics } = require('./registry');

let registered = false;

/**
 * Database pool gauges.
 *
 * The Sequelize pool is created lazily on the first connection, so the getter
 * is evaluated at scrape time instead of capturing a possibly-undefined pool.
 *
 * @param {object} registry prom-client Registry
 * @param {() => object|null} getPool returns the sequelize-pool instance
 */
function createPoolGauges(registry, getPool) {
  const connections = new client.Gauge({
    name: 'db_pool_connections',
    help: 'Sequelize connection pool connections, by state',
    labelNames: ['state'],
    registers: [registry],
    collect() {
      const pool = getPool();
      if (!pool) {
        return;
      }

      this.set({ state: 'used' }, pool.using || 0);
      this.set({ state: 'idle' }, pool.available || 0);
      this.set({ state: 'waiting' }, pool.waiting || 0);
    },
  });

  const maxConnections = new client.Gauge({
    name: 'db_pool_connections_max',
    help: 'Configured maximum size of the Sequelize connection pool',
    registers: [registry],
    collect() {
      const pool = getPool();
      if (!pool) {
        return;
      }

      this.set(pool.maxSize || 0);
    },
  });

  return { connections, maxConnections };
}

const ACQUISITION_REASONS = Object.freeze(['timeout', 'connection', 'other']);

/**
 * Map a Sequelize/sequelize-pool error to a bounded label. Raw error messages
 * contain hostnames and SQL text, so they never become a label.
 */
function acquisitionFailureReason(error) {
  const text = `${error?.name ?? ''} ${error?.code ?? ''} ${error?.message ?? ''}`;
  if (/timeout|timed\s*out|acquire/i.test(text)) return 'timeout';
  if (/ECONN|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|EPIPE|ConnectionError/i.test(text)) {
    return 'connection';
  }
  return 'other';
}

/**
 * Wrap `connectionManager.getConnection` so every acquisition is timed.
 *
 * The original method is bound and called unchanged, so transaction and retry
 * behaviour is untouched. The wrapper is idempotent per Sequelize instance.
 *
 * @param {object} sequelize Sequelize instance
 * @param {{ metrics?: { poolAcquisitionDuration: object, poolAcquisitionErrors: object } }} [options]
 * @returns {object} the same instance
 */
function instrumentSequelizeAcquisition(sequelize, options = {}) {
  if (!sequelize || sequelize.__travelnestPoolAcquisitionInstrumented) {
    return sequelize;
  }

  const connectionManager = sequelize.connectionManager;
  if (!connectionManager || typeof connectionManager.getConnection !== 'function') {
    return sequelize;
  }

  const metrics = options.metrics ?? getMetrics();
  const duration = metrics.poolAcquisitionDuration;
  const errors = metrics.poolAcquisitionErrors;
  if (!duration || !errors) {
    return sequelize;
  }

  const originalGetConnection = connectionManager.getConnection.bind(connectionManager);

  connectionManager.getConnection = async function getConnectionWithMetrics(...args) {
    const start = process.hrtime.bigint();
    try {
      const connection = await originalGetConnection(...args);
      duration.observe(Number(process.hrtime.bigint() - start) / 1e9);
      return connection;
    } catch (error) {
      duration.observe(Number(process.hrtime.bigint() - start) / 1e9);
      errors.inc({ reason: acquisitionFailureReason(error) });
      throw error;
    }
  };

  sequelize.__travelnestPoolAcquisitionInstrumented = true;
  return sequelize;
}

/**
 * Register pool gauges on the process registry. Idempotent.
 *
 * @param {() => object|null} getPool
 */
function instrumentSequelizePool(getPool) {
  if (registered || typeof getPool !== 'function') {
    return;
  }

  createPoolGauges(getMetrics().registry, getPool);
  registered = true;
}

module.exports = {
  ACQUISITION_REASONS,
  acquisitionFailureReason,
  createPoolGauges,
  instrumentSequelizeAcquisition,
  instrumentSequelizePool,
};
