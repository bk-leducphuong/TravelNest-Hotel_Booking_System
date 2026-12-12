const notificationUseCases = {
  getNotifications: require('./services/inbox.service').getNotifications,
  getUnreadCount: require('./services/inbox.service').getUnreadCount,
  markAllNotificationsAsRead: require('./services/inbox.service').markAllNotificationsAsRead,
  markNotificationAsRead: require('./services/inbox.service').markNotificationAsRead,
  getNotificationPreferences: require('./services/preferences.service').getNotificationPreferences,
  updateNotificationPreferences: require('./services/preferences.service')
    .updateNotificationPreferences,
};
const logger = require('@platform/logging');

/**
 * Notification Controller - HTTP ↔ business mapping
 * Follows RESTful API standards
 */

/**
 * GET /api/notifications
 * Get notifications for authenticated user
 */
const getNotifications = async (req, res) => {
  const userId = req.user.id;
  // The Joi schema converts the query string to booleans and defaults page/limit
  // to numbers. Trust the validated values instead of re-parsing raw strings.
  const { page = 1, limit = 20, unreadOnly = false, category, type, priority } = req.query;

  const result = await notificationUseCases.getNotifications(userId, {
    page,
    limit,
    unreadOnly: unreadOnly === true,
    category: category || null,
    type: type || null,
    priority: priority || null,
  });

  res.status(200).json({
    data: result.notifications,
    meta: {
      page: result.page,
      limit: result.limit,
      total: result.total,
    },
  });
};

/**
 * PATCH /api/notifications/:notificationId/read
 * Mark a specific notification as read
 */
const markNotificationAsRead = async (req, res) => {
  const userId = req.user.id;
  const { notificationId } = req.params;

  await notificationUseCases.markNotificationAsRead(notificationId, userId);

  res.status(200).json({
    data: {
      message: 'Notification marked as read',
    },
  });
};

/**
 * PATCH /api/notifications/read-all
 * Mark all notifications as read for authenticated user
 */
const markAllNotificationsAsRead = async (req, res) => {
  const userId = req.user.id;

  const updatedCount = await notificationUseCases.markAllNotificationsAsRead(userId);

  res.status(200).json({
    data: {
      message: 'All notifications marked as read',
      updatedCount,
    },
  });
};

/**
 * GET /api/notifications/unread-count
 * Get unread notification count for authenticated user
 */
const getUnreadCount = async (req, res) => {
  const userId = req.user.id;

  const count = await notificationUseCases.getUnreadCount(userId);

  res.status(200).json({
    data: {
      unreadCount: count,
    },
  });
};

/**
 * GET /api/notifications/preferences
 * Get email channel preferences for the authenticated user
 */
const getNotificationPreferences = async (req, res) => {
  const preferences = await notificationUseCases.getNotificationPreferences(req.user.id);

  res.status(200).json({ data: preferences });
};

/**
 * PATCH /api/notifications/preferences
 * Update email channel preferences
 */
const updateNotificationPreferences = async (req, res) => {
  const preferences = await notificationUseCases.updateNotificationPreferences(
    req.user.id,
    req.body
  );

  res.status(200).json({ data: preferences });
};

module.exports = {
  getNotifications,
  markNotificationAsRead,
  markAllNotificationsAsRead,
  getUnreadCount,
  getNotificationPreferences,
  updateNotificationPreferences,
};
