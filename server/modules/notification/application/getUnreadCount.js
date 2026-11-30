const notificationRepository = require('../infrastructure/notification.repository');

/**
 * Unread count from the same visible/unexpired definition used by the list.
 * `byCategory` keeps the legacy per-category breakdown for callers that ask.
 */
async function getUnreadCount(userId, options = {}) {
  const { byCategory = false } = options;

  if (byCategory) {
    return notificationRepository.countByCategory(userId);
  }

  return notificationRepository.countUnreadByUserId(userId);
}

module.exports = { getUnreadCount };
