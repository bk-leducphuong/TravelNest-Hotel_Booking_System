const Joi = require('joi');

const {
  NOTIFICATION_CATEGORY_VALUES,
  NOTIFICATION_PRIORITY_VALUES,
  NOTIFICATION_TYPE_VALUES,
} = require('@constants/notifications');
const { pagination } = require('@platform/validation/common.schema');

/**
 * Notification validation schemas
 * Following RESTful API standards
 */

// Common validations
const notificationIdSchema = Joi.string().uuid().required().messages({
  'string.base': 'notificationId must be a string',
  'string.guid': 'notificationId must be a valid UUID',
  'any.required': 'notificationId is required',
});

/**
 * GET /api/notifications
 * Get notifications for authenticated user
 */
exports.getNotifications = {
  query: Joi.object({
    ...pagination,
    unreadOnly: Joi.boolean().default(false).messages({
      'boolean.base': 'unreadOnly must be a boolean',
    }),
    category: Joi.string()
      .valid(...NOTIFICATION_CATEGORY_VALUES)
      .messages({
        'any.only': `category must be one of: ${NOTIFICATION_CATEGORY_VALUES.join(', ')}`,
        'string.base': 'category must be a string',
      }),
    type: Joi.string()
      .valid(...NOTIFICATION_TYPE_VALUES)
      .messages({
        'any.only': `type must be one of: ${NOTIFICATION_TYPE_VALUES.join(', ')}`,
        'string.base': 'type must be a string',
      }),
    priority: Joi.string()
      .valid(...NOTIFICATION_PRIORITY_VALUES)
      .messages({
        'any.only': `priority must be one of: ${NOTIFICATION_PRIORITY_VALUES.join(', ')}`,
        'string.base': 'priority must be a string',
      }),
  }),
};

/**
 * GET /api/notifications/preferences
 * Get the caller's email channel preferences
 */
exports.getPreferences = {
  query: Joi.object({}).unknown(false),
};

/**
 * PATCH /api/notifications/preferences
 * Update transactional/optional/marketing email toggles independently.
 */
exports.updatePreferences = {
  body: Joi.object({
    transactionalEmail: Joi.boolean(),
    optionalEmails: Joi.boolean(),
    marketingEmail: Joi.boolean(),
  })
    .min(1)
    .messages({
      'object.min':
        'Provide at least one preference (transactionalEmail, optionalEmails or marketingEmail)',
    }),
};

/**
 * GET /api/notifications/unread-count
 * Get unread notification count
 */
exports.getUnreadCount = {
  query: Joi.object({}).unknown(false), // No query params expected
};

/**
 * PATCH /api/notifications/read-all
 * Mark all notifications as read
 */
exports.markAllNotificationsAsRead = {
  body: Joi.object({}).unknown(false), // No body expected
};

/**
 * PATCH /api/notifications/:notificationId/read
 * Mark a specific notification as read
 */
exports.markNotificationAsRead = {
  params: Joi.object({
    notificationId: notificationIdSchema,
  }).required(),
  body: Joi.object({}).unknown(false), // No body expected
};
