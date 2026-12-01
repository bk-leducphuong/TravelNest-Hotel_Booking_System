const ApiError = require('@utils/ApiError');

const notificationRepository = require('../infrastructure/notification.repository');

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

module.exports = { markNotificationAsRead };
