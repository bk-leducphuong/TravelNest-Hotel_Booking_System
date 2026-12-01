const { notification_preferences: Preference } = require('@platform/database');

const DEFAULTS = {
  transactional: true,
  optional: false,
  marketing: false,
};

async function listForUser(userId, options = {}) {
  return Preference.findAll({
    where: { user_id: userId, channel: 'email' },
    transaction: options.transaction,
  });
}

function resolve(rows, scope, key, fallback) {
  const row = rows.find(
    (candidate) => candidate.scope === scope && candidate.preference_key === key
  );
  return row ? Boolean(row.enabled) : fallback;
}

/**
 * Resolve whether an email channel is enabled for this recipient/template.
 * Precedence: per-template override > channel policy (transactional/optional/
 * marketing) > template default. Marketing and optional templates are off by
 * default; transactional email is on unless the user explicitly opts out.
 */
async function shouldSendEmail({ userId, templateKey, definition, transaction }) {
  if (!definition?.email) return false;

  const defaultEnabled = definition.email.defaultEnabled !== false;
  if (!userId) return defaultEnabled;

  const rows = await listForUser(userId, { transaction });

  const typeOverride = rows.find(
    (row) => row.scope === 'type' && row.preference_key === templateKey
  );
  if (typeOverride) return Boolean(typeOverride.enabled);

  const policy = definition.email.policy || 'transactional';
  return resolve(rows, policy, 'all', defaultEnabled);
}

async function setGlobalPreferences(userId, preferences, options = {}) {
  const entries = [
    ['transactional', preferences.transactionalEmail],
    ['optional', preferences.optionalEmails],
    ['marketing', preferences.marketingEmail],
  ].filter(([, enabled]) => typeof enabled === 'boolean');

  for (const [scope, enabled] of entries) {
    await Preference.upsert(
      {
        user_id: userId,
        scope,
        preference_key: 'all',
        channel: 'email',
        enabled,
      },
      { transaction: options.transaction }
    );
  }

  return getEffectivePreferences(userId, options);
}

async function setTemplatePreference(userId, templateKey, enabled, options = {}) {
  await Preference.upsert(
    {
      user_id: userId,
      scope: 'type',
      preference_key: templateKey,
      channel: 'email',
      enabled: Boolean(enabled),
    },
    { transaction: options.transaction }
  );
  return getEffectivePreferences(userId, options);
}

async function getEffectivePreferences(userId, options = {}) {
  const rows = await listForUser(userId, options);

  return {
    transactionalEmail: resolve(rows, 'transactional', 'all', DEFAULTS.transactional),
    optionalEmails: resolve(rows, 'optional', 'all', DEFAULTS.optional),
    marketingEmail: resolve(rows, 'marketing', 'all', DEFAULTS.marketing),
    overrides: rows
      .filter((row) => row.scope === 'type')
      .map((row) => ({
        templateKey: row.preference_key,
        channel: row.channel,
        enabled: Boolean(row.enabled),
      })),
  };
}

module.exports = {
  DEFAULTS,
  getEffectivePreferences,
  listForUser,
  setGlobalPreferences,
  setTemplatePreference,
  shouldSendEmail,
};
