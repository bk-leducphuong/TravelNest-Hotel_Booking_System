const notificationRepository = require('../infrastructure/notification.repository');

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

module.exports = { getNotifications, publicFields };
