const path = require('path');

const { Sequelize } = require('sequelize');

const { wrapSequelizeLogging } = require('../platform/metrics/infrastructure/db.metrics');

const nodeEnv = process.env.NODE_ENV || 'development';

// Load the environment file once for every consumer (app runtime and sequelize-cli).
// dotenv does not override variables already present in process.env, which is what
// tests and CI rely on.
require('dotenv').config({
  path: path.resolve(__dirname, '..', `.env.${nodeEnv}`),
});

const DEFAULT_DATABASE = 'travelnest';

// Single definition of the connection pool. Previously the runtime config used
// max:10 while sequelize-cli used max:5, which is exactly the kind of drift this
// module exists to prevent.
const DEFAULT_POOL = Object.freeze({
  max: 10,
  min: 0,
  acquire: 60000,
  idle: 60000,
  evict: 10000,
});

const DEFAULT_RETRY = Object.freeze({
  max: 3,
  match: [
    /EPIPE/,
    /ECONNRESET/,
    /ETIMEDOUT/,
    /EHOSTUNREACH/,
    /ENETUNREACH/,
    /SequelizeConnectionError/,
  ],
});

function resolveDatabase(override) {
  return override || process.env.DB_NAME || DEFAULT_DATABASE;
}

/**
 * Optional environment overrides for the connection pool.
 *
 * Controlled experiments need to compare connection budgets without editing
 * code (the load-test program plan §6.2). Invalid values fall back to the
 * documented default instead of creating a pool of `NaN` connections.
 */
function envInteger(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  return Number.isInteger(value) && value >= 0 ? value : fallback;
}

function poolFromEnvironment() {
  return {
    max: envInteger('DB_POOL_MAX', DEFAULT_POOL.max),
    min: envInteger('DB_POOL_MIN', DEFAULT_POOL.min),
    acquire: envInteger('DB_POOL_ACQUIRE_MS', DEFAULT_POOL.acquire),
    idle: envInteger('DB_POOL_IDLE_MS', DEFAULT_POOL.idle),
    evict: envInteger('DB_POOL_EVICT_MS', DEFAULT_POOL.evict),
  };
}

/**
 * Plain connection fields shared by the app runtime and sequelize-cli.
 * @param {{ database?: string }} [overrides]
 */
function getConnectionConfig({ database } = {}) {
  return {
    username: process.env.DB_USER || 'user',
    password: process.env.DB_PASSWORD || '123',
    database: resolveDatabase(database),
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT, 10) || 3306,
    dialect: 'mysql',
  };
}

function getPool(overrides) {
  return { ...DEFAULT_POOL, ...poolFromEnvironment(), ...(overrides || {}) };
}

function getLogging(override) {
  const userLogging =
    override !== undefined ? override : process.env.DB_LOGGING === 'true' ? console.log : false;

  // Always return a function so query timings are measured even when SQL
  // logging is disabled. `benchmark: true` below is what makes Sequelize pass
  // the duration as the second argument.
  return wrapSequelizeLogging(userLogging);
}

/**
 * Build a Sequelize instance. This is the single runtime definition used by
 * `config/database.config.js` and therefore by every model/repository.
 * @param {{ database?: string, pool?: object, logging?: boolean|Function, retry?: object }} [overrides]
 */
function createSequelize(overrides = {}) {
  const connection = getConnectionConfig(overrides);

  return new Sequelize(connection.database, connection.username, connection.password, {
    host: connection.host,
    port: connection.port,
    dialect: connection.dialect,
    benchmark: true,
    logging: getLogging(overrides.logging),
    pool: getPool(overrides.pool),
    retry: { ...DEFAULT_RETRY, ...(overrides.retry || {}) },
  });
}

/**
 * sequelize-cli configuration. Kept in lock-step with createSequelize() so the
 * CLI can never target a different host/database/pool than the application.
 */
function getCliConfig() {
  const base = getConnectionConfig();
  const pool = getPool();

  return {
    development: { ...base, logging: getLogging(), pool },
    test: {
      ...base,
      database: process.env.DB_NAME ? `${process.env.DB_NAME}_test` : 'travelnest_test',
      logging: false,
      pool,
    },
    production: { ...base, logging: getLogging(), pool },
  };
}

module.exports = {
  DEFAULT_POOL,
  DEFAULT_RETRY,
  createSequelize,
  getCliConfig,
  getConnectionConfig,
  getLogging,
  getPool,
  nodeEnv,
  poolFromEnvironment,
};
