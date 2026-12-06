const settings = require('@modules/identity/application/keycloak-sync-settings');

const MANAGED_KEYS = [
  'KEYCLOAK_SYNC_ENABLED',
  'KEYCLOAK_SYNC_INTERVAL_MS',
  'KEYCLOAK_SYNC_BATCH_SIZE',
  'KEYCLOAK_SYNC_MAX_BATCHES',
  'KEYCLOAK_SYNC_DRY_RUN',
  'KEYCLOAK_SYNC_CREATE_UNBOUND',
  'KEYCLOAK_SYNC_MISSING_USER_POLICY',
  'KEYCLOAK_SYNC_DEACTIVATE_DISABLED',
  'KEYCLOAK_SYNC_REPORT_DIR',
  'KEYCLOAK_BASE_URL',
  'KEYCLOAK_REALM',
  'KEYCLOAK_ADMIN_REALM',
  'KEYCLOAK_ADMIN_CLIENT_ID',
  'KEYCLOAK_ADMIN_CLIENT_SECRET',
  'KEYCLOAK_ADMIN_USERNAME',
  'KEYCLOAK_ADMIN_USER',
  'KEYCLOAK_ADMIN_PASSWORD',
];

describe('keycloak sync settings', () => {
  const original = {};

  beforeEach(() => {
    for (const key of MANAGED_KEYS) {
      original[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const key of MANAGED_KEYS) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
  });

  it('defaults to disabled with a 6-hour interval', () => {
    expect(settings.isEnabled()).toBe(false);
    expect(settings.getIntervalMs()).toBe(6 * 60 * 60 * 1000);
    expect(settings.getBatchSize()).toBe(500);
    expect(settings.getMaxBatches()).toBe(100);
    expect(settings.isDryRun()).toBe(false);
    expect(settings.shouldCreateUnbound()).toBe(false);
    expect(settings.getMissingUserPolicy()).toBe('recreate');
    expect(settings.shouldDeactivateDisabled()).toBe(false);
  });

  it('parses overrides and falls back on invalid policies', () => {
    process.env.KEYCLOAK_SYNC_ENABLED = 'true';
    process.env.KEYCLOAK_SYNC_INTERVAL_MS = '60000';
    process.env.KEYCLOAK_SYNC_BATCH_SIZE = '25';
    process.env.KEYCLOAK_SYNC_DRY_RUN = 'yes';
    process.env.KEYCLOAK_SYNC_CREATE_UNBOUND = 'true';
    process.env.KEYCLOAK_SYNC_MISSING_USER_POLICY = 'nonsense';
    process.env.KEYCLOAK_SYNC_DEACTIVATE_DISABLED = '1';

    expect(settings.isEnabled()).toBe(true);
    expect(settings.getIntervalMs()).toBe(60000);
    expect(settings.getBatchSize()).toBe(25);
    expect(settings.isDryRun()).toBe(true);
    expect(settings.shouldCreateUnbound()).toBe(true);
    expect(settings.getMissingUserPolicy()).toBe('recreate');
    expect(settings.shouldDeactivateDisabled()).toBe(true);
  });

  it('requires a URL, realm, client id and credentials', () => {
    expect(settings.isConfigured()).toBe(false);

    process.env.KEYCLOAK_BASE_URL = 'http://keycloak:8080';
    process.env.KEYCLOAK_REALM = 'travelnest';
    process.env.KEYCLOAK_ADMIN_CLIENT_ID = 'admin-cli';
    expect(settings.isConfigured()).toBe(false);

    process.env.KEYCLOAK_ADMIN_USER = 'admin';
    process.env.KEYCLOAK_ADMIN_PASSWORD = 'secret';
    expect(settings.isConfigured()).toBe(true);
    expect(settings.getKeycloakConfig().adminUsername).toBe('admin');

    process.env.KEYCLOAK_ADMIN_CLIENT_SECRET = 'client-secret';
    expect(settings.isConfigured()).toBe(true);
  });
});
