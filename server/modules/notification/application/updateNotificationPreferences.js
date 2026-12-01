const preferenceRepository = require('../infrastructure/preference.repository');

/**
 * Update global email channel preferences. Transactional and optional email are
 * separate from marketing so a marketing opt-in can never enable transactional
 * suppression or vice versa.
 */
async function updateNotificationPreferences(userId, preferences) {
  return preferenceRepository.setGlobalPreferences(userId, preferences);
}

module.exports = { updateNotificationPreferences };
