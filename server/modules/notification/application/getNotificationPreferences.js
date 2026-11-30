const preferenceRepository = require('../infrastructure/preference.repository');

async function getNotificationPreferences(userId) {
  return preferenceRepository.getEffectivePreferences(userId);
}

module.exports = { getNotificationPreferences };
