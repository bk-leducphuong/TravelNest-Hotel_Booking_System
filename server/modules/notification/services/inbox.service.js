const ApiError = require('@shared/ApiError');
const notificationRepository = require('../repositories/notification.repository');

const publicFields = notificationRepository.publicFields;

/**
 * List notifications for a user from the local inbox.
 *
 * Response shape matches the previous Go-backed contract: `data` is the array
 * of notifications and `meta` carries page/limit/total.
 */
async function getNotifications(userId, options = {}) {
  const page = Math.max(1, Number(options.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(options.limit) || 20));

  const result = await notificationRepository.findByUserId(userId, {
    page,
    limit,
    offset: (page - 1) * limit,
    unreadOnly: options.unreadOnly === true,
    category: options.category || null,
    type: options.type || null,
    priority: options.priority || null,
  });

  return {
    notifications: result.rows.map(publicFields),
    page,
    limit,
    total: result.count,
  };
}

/**
 * Get notification statistics for a user.
 */
async function getStatistics(userId) {
  return notificationRepository.getStatistics(userId);
}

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

/**
 * Mark a notification as read for its owner.
 *
 * Ownership is checked explicitly (403 for another user's row, 404 for a
 * missing row) and repeated calls are idempotent.
 */
async function markNotificationAsRead(notificationId, userId) {
  const notification = await notificationRepository.findById(notificationId, {
    includeAssociations: false,
  });

  if (!notification) {
    throw new ApiError(404, 'NOTIFICATION_NOT_FOUND', 'Notification not found');
  }
  if (notification.receiver_id !== userId) {
    throw new ApiError(
      403,
      'FORBIDDEN',
      'You do not have permission to mark this notification as read'
    );
  }

  await notificationRepository.markAsReadById(notificationId);
  return { notificationId, isRead: true };
}

module.exports = {
  getNotifications,
  publicFields,
  getStatistics,
  getUnreadCount,
  markAllNotificationsAsRead,
  markNotificationAsRead,
};
