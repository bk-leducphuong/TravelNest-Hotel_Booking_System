const express = require('express');
const { authenticate } = require('@platform/auth/auth.middleware');
const validate = require('@platform/http/validate.middleware');
const notificationSchema = require('./guest.schema');
const {
  getNotifications,
  markNotificationAsRead,
  markAllNotificationsAsRead,
  getUnreadCount,
  getNotificationPreferences,
  updateNotificationPreferences,
} = require('./notification.controller');
const router = express.Router();

// root route: /api/notifications
// All routes require authentication
router.use(authenticate);

router.get('/', validate(notificationSchema.getNotifications), getNotifications);

router.get('/unread-count', validate(notificationSchema.getUnreadCount), getUnreadCount);

router.get('/preferences', validate(notificationSchema.getPreferences), getNotificationPreferences);

router.patch(
  '/preferences',
  validate(notificationSchema.updatePreferences),
  updateNotificationPreferences
);

router.patch(
  '/read-all',
  validate(notificationSchema.markAllNotificationsAsRead),
  markAllNotificationsAsRead
);

router.patch(
  '/:notificationId/read',
  validate(notificationSchema.markNotificationAsRead),
  markNotificationAsRead
);

module.exports = router;
