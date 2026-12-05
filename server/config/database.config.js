const { createSequelize } = require('./database.options');
const {
  instrumentSequelizeAcquisition,
  instrumentSequelizePool,
} = require('../platform/metrics/infrastructure/pool.metrics');

// Connection, pool and retry settings all live in `config/database.options.js` so
// the app runtime and sequelize-cli cannot drift apart.
const sequelize = createSequelize();

// The pool is created on first connect, so expose it lazily to the gauges.
instrumentSequelizePool(() => sequelize.connectionManager && sequelize.connectionManager.pool);

// Acquisition latency covers the wait a saturated pool creates; the gauges above
// only show the state at scrape time.
instrumentSequelizeAcquisition(sequelize);

module.exports = sequelize;
