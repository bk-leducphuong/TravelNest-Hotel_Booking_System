/**
 * Configuration for the repeatable Keycloak user reconciliation worker.
 *
 * Every knob is env-driven so the job can be enabled per environment without a
 * redeploy. It is disabled by default; the worker logs a skip when off.
 */

const DEFAULT_INTERVAL_MS = 6 * 60 * 60 * 1000;
const MISSING_USER_POLICIES = ['recreate', 'deactivate', 'report'];

function parseBoolean(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

function parsePositiveNumber(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function isEnabled() {
  return parseBoolean(process.env.KEYCLOAK_SYNC_ENABLED, false);
}

function getIntervalMs() {
  return Math.max(
    60 * 1000,
    parsePositiveNumber(process.env.KEYCLOAK_SYNC_INTERVAL_MS, DEFAULT_INTERVAL_MS)
  );
}

function getBatchSize() {
  return Math.max(1, parsePositiveNumber(process.env.KEYCLOAK_SYNC_BATCH_SIZE, 500));
}

function getMaxBatches() {
  return Math.max(1, parsePositiveNumber(process.env.KEYCLOAK_SYNC_MAX_BATCHES, 100));
}

function isDryRun() {
  return parseBoolean(process.env.KEYCLOAK_SYNC_DRY_RUN, false);
}

function getMissingUserPolicy() {
  const value = String(process.env.KEYCLOAK_SYNC_MISSING_USER_POLICY || 'recreate').toLowerCase();
  return MISSING_USER_POLICIES.includes(value) ? value : 'recreate';
}

function shouldCreateUnbound() {
  return parseBoolean(process.env.KEYCLOAK_SYNC_CREATE_UNBOUND, false);
}

function shouldDeactivateDisabled() {
  return parseBoolean(process.env.KEYCLOAK_SYNC_DEACTIVATE_DISABLED, false);
}

function getReportDir() {
  return process.env.KEYCLOAK_SYNC_REPORT_DIR || null;
}

function getKeycloakConfig() {
  return {
    baseUrl: process.env.KEYCLOAK_BASE_URL || null,
    realm: process.env.KEYCLOAK_REALM || 'travelnest',
    adminRealm: process.env.KEYCLOAK_ADMIN_REALM || 'master',
    adminClientId: process.env.KEYCLOAK_ADMIN_CLIENT_ID || 'admin-cli',
    adminClientSecret: process.env.KEYCLOAK_ADMIN_CLIENT_SECRET || null,
    adminUsername: process.env.KEYCLOAK_ADMIN_USERNAME || process.env.KEYCLOAK_ADMIN_USER || null,
    adminPassword: process.env.KEYCLOAK_ADMIN_PASSWORD || null,
  };
}

/** True when the worker has enough Keycloak admin config to run. */
function isConfigured() {
  const config = getKeycloakConfig();
  const hasCredentials = Boolean(
    config.adminClientSecret || (config.adminUsername && config.adminPassword)
  );
  return Boolean(config.baseUrl && config.realm && config.adminClientId && hasCredentials);
}

module.exports = {
  DEFAULT_INTERVAL_MS,
  MISSING_USER_POLICIES,
  getBatchSize,
  getIntervalMs,
  getKeycloakConfig,
  getMaxBatches,
  getMissingUserPolicy,
  getReportDir,
  isConfigured,
  isDryRun,
  isEnabled,
  shouldCreateUnbound,
  shouldDeactivateDisabled,
};
