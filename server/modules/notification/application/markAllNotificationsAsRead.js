const notificationRepository = require('../infrastructure/notification.repository');

/**
 * Mark every visible unread notification as read.
 *
 * Expired rows are hidden from the list and counts, so they are deliberately
 * left untouched. This keeps "read-all" aligned with what the user can see.
 *
 * @returns {Promise<number>} number of notifications updated
 */
async function markAllNotificationsAsRead(userId) {
  const [updatedCount] = await notificationRepository.markAllAsReadByUserId(userId);
  return updatedCount;
}

module.exports = { markAllNotificationsAsRead };
