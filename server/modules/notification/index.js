const {
  getNotifications,
  markNotificationAsRead,
  markAllNotificationsAsRead,
  getUnreadCount,
  getStatistics,
} = require('./services/inbox.service');

const { sendPayoutNotification } = require('./services/sendPayoutNotification');
const { createFromEvent } = require('./services/createFromEvent');
const { scheduleReminders } = require('./services/scheduleReminders');
const { processInboundEvents } = require('./services/processInboundEvents');
const { deliverPending } = require('./services/deliverPending');
const inboundEventRepository = require('./repositories/inbound-event.repository');
const jobs = require('./jobs');
const { registerNotificationSubscribers } = require('./events/subscribers');
const notificationRoutes = require('./notification.routes');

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
