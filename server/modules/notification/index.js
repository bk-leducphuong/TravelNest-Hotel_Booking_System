const { getNotifications } = require('./application/getNotifications');
const { markNotificationAsRead } = require('./application/markNotificationAsRead');
const { markAllNotificationsAsRead } = require('./application/markAllNotificationsAsRead');
const { getUnreadCount } = require('./application/getUnreadCount');
const { getStatistics } = require('./application/getStatistics');
const { sendPayoutNotification } = require('./application/sendPayoutNotification');
const { createFromEvent } = require('./application/createFromEvent');
const { scheduleReminders } = require('./application/scheduleReminders');
const { processInboundEvents } = require('./application/processInboundEvents');
const { deliverPending } = require('./application/deliverPending');
const inboundEventRepository = require('./infrastructure/inbound-event.repository');
const jobs = require('./jobs');
const { registerNotificationSubscribers } = require('./events/subscribers');
const notificationRoutes = require('./api/notification.routes');

/**
 * Record a durable local domain event for notification processing.
 *
 * Call inside the business transaction that owns the fact so a crash between
 * commit and in-process publication cannot lose the notification intent.
 */
async function recordDomainEvent(eventKey, eventType, payload, options = {}) {
  return inboundEventRepository.record(eventKey, eventType, payload, options);
}

/**
 * Notification module - public interface.
 *
 * Owns notification creation, template selection/rendering, persistence and
 * delivery orchestration. Business modules supply committed events/identifiers.
 */
module.exports = {
  notificationRoutes,

  // Guest/property reads.
  getNotifications,
  markNotificationAsRead,
  markAllNotificationsAsRead,
  getUnreadCount,
  getStatistics,

  // Creation and delivery.
  createFromEvent,
  recordDomainEvent,
  sendPayoutNotification,
  scheduleReminders,
  deliverPending,
  processInboundEvents,

  // Worker lifecycle.
  jobs,
  registerSubscribers: registerNotificationSubscribers,
};
