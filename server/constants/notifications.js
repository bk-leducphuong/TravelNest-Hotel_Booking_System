/**
 * Notification Constants
 *
 * Canonical classification only: notification types, categories, priorities,
 * audiences and channels. User-facing content, template versions and locale
 * rendering live in `server/modules/notification/domain/` so there is a single
 * template registry.
 */

// Notification Types
const NOTIFICATION_TYPES = {
  // Booking notifications
  BOOKING_NEW: 'booking_new',
  BOOKING_CONFIRMED: 'booking_confirmed',
  BOOKING_CANCELLED: 'booking_cancelled',
  BOOKING_COMPLETED: 'booking_completed',
  BOOKING_STATUS_UPDATE: 'booking_status_update',
  BOOKING_EXPIRED: 'booking_expired',

  // Payment notifications
  PAYMENT_SUCCESS: 'payment_success',
  PAYMENT_FAILED: 'payment_failed',
  PAYMENT_REFUND: 'payment_refund',
  REFUND_FAILED: 'refund_failed',

  // Payout notifications
  PAYOUT_COMPLETED: 'payout_completed',
  PAYOUT_FAILED: 'payout_failed',

  // Review notifications
  REVIEW_NEW: 'review_new',
  REVIEW_RESPONSE: 'review_response',

  // Message notifications
  MESSAGE_NEW: 'message_new',

  // System notifications
  SYSTEM_ALERT: 'system_alert',
  PROMOTION: 'promotion',
  ACCOUNT_UPDATE: 'account_update',

  // Reminders and cancellation-request workflow
  CHECK_IN_REMINDER: 'check_in_reminder',
  PAYMENT_DUE_REMINDER: 'payment_due_reminder',
  CANCELLATION_REQUEST_RECEIVED: 'cancellation_request_received',
  CANCELLATION_REQUEST_DECIDED: 'cancellation_request_decided',
};

const NOTIFICATION_TYPE_VALUES = Object.values(NOTIFICATION_TYPES);

// Notification Categories
const NOTIFICATION_CATEGORIES = {
  BOOKING: 'booking',
  PAYMENT: 'payment',
  REVIEW: 'review',
  MESSAGE: 'message',
  SYSTEM: 'system',
  MARKETING: 'marketing',
};

const NOTIFICATION_CATEGORY_VALUES = Object.values(NOTIFICATION_CATEGORIES);

// Notification Priorities
const NOTIFICATION_PRIORITIES = {
  LOW: 'low',
  NORMAL: 'normal',
  HIGH: 'high',
  URGENT: 'urgent',
};

const NOTIFICATION_PRIORITY_VALUES = Object.values(NOTIFICATION_PRIORITIES);

// Related Entity Types (for polymorphic associations)
const RELATED_ENTITY_TYPES = {
  BOOKING: 'booking',
  PAYMENT: 'payment',
  TRANSACTION: 'transaction',
  REVIEW: 'review',
  HOTEL: 'hotel',
  ROOM: 'room',
  USER: 'user',
  REFUND: 'refund',
  PAYOUT: 'payout',
  CANCELLATION_REQUEST: 'cancellation_request',
};

const RELATED_ENTITY_TYPE_VALUES = Object.values(RELATED_ENTITY_TYPES);

// Recipient audiences
const NOTIFICATION_AUDIENCES = {
  GUEST: 'guest',
  PROPERTY: 'property',
  PLATFORM: 'platform',
};

// Delivery channels
const NOTIFICATION_CHANNELS = {
  IN_APP: 'in_app',
  EMAIL: 'email',
};

// Delivery outbox states
const NOTIFICATION_DELIVERY_STATUSES = {
  PENDING: 'pending',
  PROCESSING: 'processing',
  RETRY: 'retry',
  COMPLETED: 'completed',
  DEAD: 'dead',
  CANCELLED: 'cancelled',
};

// Supported locales. Persisted recipient locale falls back to `en`.
const NOTIFICATION_LOCALES = ['en', 'vi'];
const DEFAULT_NOTIFICATION_LOCALE = 'en';

function isSupportedNotificationType(value) {
  return NOTIFICATION_TYPE_VALUES.includes(value);
}

function isSupportedLocale(value) {
  return NOTIFICATION_LOCALES.includes(value);
}

module.exports = {
  NOTIFICATION_TYPES,
  NOTIFICATION_TYPE_VALUES,
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_CATEGORY_VALUES,
  NOTIFICATION_PRIORITIES,
  NOTIFICATION_PRIORITY_VALUES,
  RELATED_ENTITY_TYPES,
  RELATED_ENTITY_TYPE_VALUES,
  NOTIFICATION_AUDIENCES,
  NOTIFICATION_CHANNELS,
  NOTIFICATION_DELIVERY_STATUSES,
  NOTIFICATION_LOCALES,
  DEFAULT_NOTIFICATION_LOCALE,
  isSupportedNotificationType,
  isSupportedLocale,
};
