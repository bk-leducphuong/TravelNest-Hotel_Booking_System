const preferenceRepository = require('../repositories/preference.repository');

async function getNotificationPreferences(userId) {
  return preferenceRepository.getEffectivePreferences(userId);
}

/**
 * Update global email channel preferences. Transactional and optional email are
 * separate from marketing so a marketing opt-in can never enable transactional
 * suppression or vice versa.
 */
async function updateNotificationPreferences(userId, preferences) {
  return preferenceRepository.setGlobalPreferences(userId, preferences);
}

module.exports = { getNotificationPreferences, updateNotificationPreferences };
