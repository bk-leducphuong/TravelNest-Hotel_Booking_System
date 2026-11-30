const {
  DEFAULT_NOTIFICATION_LOCALE,
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_PRIORITIES,
  NOTIFICATION_TYPES,
  isSupportedLocale,
} = require('@constants/notifications');

const en = require('./templates/en');
const vi = require('./templates/vi');
const { formatDate, formatDateTime, formatMoney, normalizeLocale } = require('./format');

/**
 * Versioned template registry.
 *
 * A template key is a stable semantic identifier (`booking.confirmed.guest`).
 * Versions are immutable: when content changes in a way that could alter an
 * already-queued delivery, bump `version`. Delivery rows persist the rendered
 * content, so a new version never rewrites an in-flight message.
 */

const LOCALES = {
  en,
  vi,
};

/**
 * Email channel policy per template.
 *
 *   transactional: on by default; explicit user opt-out can disable it.
 *   optional:      off by default (reviews, stay completed, expiry).
 *   marketing:     opt-in only (promotions).
 *
 * Each business template declares its supported delivery channels.
 */
const EMAIL_POLICIES = {
  'booking.confirmed.guest': { policy: 'transactional', defaultEnabled: true },
  'payment.failed.guest': { policy: 'transactional', defaultEnabled: true },
  'booking.new.property': { policy: 'transactional', defaultEnabled: true },
  'booking.cancelled.guest': { policy: 'transactional', defaultEnabled: true },
  'booking.cancelled.property': { policy: 'transactional', defaultEnabled: true },
  'booking.completed.guest': { policy: 'optional', defaultEnabled: false },
  'booking.expired.guest': { policy: 'optional', defaultEnabled: false },
  'payment.refund.guest': { policy: 'transactional', defaultEnabled: true },
  'refund.failed.property': { policy: 'transactional', defaultEnabled: true },
  'payout.completed.property': { policy: 'transactional', defaultEnabled: true },
  'payout.failed.property': { policy: 'transactional', defaultEnabled: true },
  'review.new.property': { policy: 'optional', defaultEnabled: false },
  'review.response.guest': { policy: 'optional', defaultEnabled: false },
  'reminder.check_in.guest': { policy: 'transactional', defaultEnabled: true },
  'reminder.payment_due.guest': { policy: 'transactional', defaultEnabled: true },
  'cancellation.request.received.property': { policy: 'transactional', defaultEnabled: true },
  'cancellation.request.decided.guest': { policy: 'transactional', defaultEnabled: true },
  'promotion.any': { policy: 'marketing', defaultEnabled: false },
};

const TEMPLATE_REGISTRY = {
  // booking ---------------------------------------------------------------
  'booking.new.property': {
    version: 1,
    notificationType: NOTIFICATION_TYPES.BOOKING_NEW,
    category: NOTIFICATION_CATEGORIES.BOOKING,
    priority: NOTIFICATION_PRIORITIES.HIGH,
    audience: 'property',
    action: { route: 'booking' },
    requiredVariables: {
      bookingCode: 'string',
      bookingId: 'string',
      numberOfGuests: 'number',
      checkInDate: 'date',
    },
    format: { checkInDate: 'date' },
  },
  'booking.confirmed.guest': {
    version: 2,
    emailRequiredVariables: { amount: 'money', currency: 'string', numberOfGuests: 'number' },
    notificationType: NOTIFICATION_TYPES.BOOKING_CONFIRMED,
    category: NOTIFICATION_CATEGORIES.BOOKING,
    priority: NOTIFICATION_PRIORITIES.HIGH,
    audience: 'guest',
    action: { route: 'bookingDetails' },
    requiredVariables: {
      bookingCode: 'string',
      hotelName: 'string',
      checkInDate: 'date',
      checkOutDate: 'date',
    },
    format: { checkInDate: 'date', checkOutDate: 'date', amount: 'money' },
  },
  'booking.cancelled.guest': {
    version: 1,
    notificationType: NOTIFICATION_TYPES.BOOKING_CANCELLED,
    category: NOTIFICATION_CATEGORIES.BOOKING,
    priority: NOTIFICATION_PRIORITIES.NORMAL,
    audience: 'guest',
    action: { route: 'bookingDetails' },
    requiredVariables: { bookingCode: 'string' },
  },
  'booking.cancelled.property': {
    version: 1,
    notificationType: NOTIFICATION_TYPES.BOOKING_CANCELLED,
    category: NOTIFICATION_CATEGORIES.BOOKING,
    priority: NOTIFICATION_PRIORITIES.NORMAL,
    audience: 'property',
    action: { route: 'booking' },
    requiredVariables: { bookingCode: 'string', bookingId: 'string' },
  },
  'booking.completed.guest': {
    version: 1,
    notificationType: NOTIFICATION_TYPES.BOOKING_COMPLETED,
    category: NOTIFICATION_CATEGORIES.BOOKING,
    priority: NOTIFICATION_PRIORITIES.NORMAL,
    audience: 'guest',
    action: (variables) => ({
      audience: 'guest',
      route: variables.reviewEligible === false ? 'bookingDetails' : 'reviews',
    }),
    requiredVariables: { bookingCode: 'string', hotelName: 'string' },
  },
  'booking.status_update.guest': {
    version: 1,
    notificationType: NOTIFICATION_TYPES.BOOKING_STATUS_UPDATE,
    category: NOTIFICATION_CATEGORIES.BOOKING,
    priority: NOTIFICATION_PRIORITIES.NORMAL,
    audience: 'guest',
    action: { route: 'bookingDetails' },
    requiredVariables: { bookingCode: 'string', oldStatus: 'string', newStatus: 'string' },
  },
  'booking.expired.guest': {
    version: 1,
    notificationType: NOTIFICATION_TYPES.BOOKING_EXPIRED,
    category: NOTIFICATION_CATEGORIES.BOOKING,
    priority: NOTIFICATION_PRIORITIES.HIGH,
    audience: 'guest',
    action: { route: 'bookingDetails' },
    requiredVariables: { bookingCode: 'string', paymentDueAt: 'datetime' },
    format: { paymentDueAt: 'datetime' },
  },

  // payment ---------------------------------------------------------------
  'payment.success.guest': {
    version: 1,
    notificationType: NOTIFICATION_TYPES.PAYMENT_SUCCESS,
    category: NOTIFICATION_CATEGORIES.PAYMENT,
    priority: NOTIFICATION_PRIORITIES.HIGH,
    audience: 'guest',
    action: { route: 'bookingDetails' },
    requiredVariables: { amount: 'money', currency: 'string', bookingCode: 'string' },
    format: { amount: 'money' },
  },
  'payment.failed.guest': {
    version: 2,
    notificationType: NOTIFICATION_TYPES.PAYMENT_FAILED,
    category: NOTIFICATION_CATEGORIES.PAYMENT,
    priority: NOTIFICATION_PRIORITIES.URGENT,
    audience: 'guest',
    action: { route: 'paymentRetry' },
    requiredVariables: { bookingCode: 'string' },
  },
  'payment.refund.guest': {
    version: 1,
    notificationType: NOTIFICATION_TYPES.PAYMENT_REFUND,
    category: NOTIFICATION_CATEGORIES.PAYMENT,
    priority: NOTIFICATION_PRIORITIES.HIGH,
    audience: 'guest',
    action: { route: 'bookingDetails' },
    requiredVariables: { amount: 'money', currency: 'string', bookingCode: 'string' },
    format: { amount: 'money' },
  },
  'refund.failed.property': {
    version: 1,
    notificationType: NOTIFICATION_TYPES.REFUND_FAILED,
    category: NOTIFICATION_CATEGORIES.PAYMENT,
    priority: NOTIFICATION_PRIORITIES.URGENT,
    audience: 'property',
    action: { route: 'refunds' },
    requiredVariables: { amount: 'money', currency: 'string', bookingCode: 'string' },
    format: { amount: 'money' },
  },
  'refund.failed.guest': {
    version: 1,
    notificationType: NOTIFICATION_TYPES.REFUND_FAILED,
    category: NOTIFICATION_CATEGORIES.PAYMENT,
    priority: NOTIFICATION_PRIORITIES.HIGH,
    audience: 'guest',
    action: { route: 'bookingDetails' },
    requiredVariables: { amount: 'money', currency: 'string', bookingCode: 'string' },
    format: { amount: 'money' },
  },

  // payout ----------------------------------------------------------------
  'payout.completed.property': {
    version: 1,
    notificationType: NOTIFICATION_TYPES.PAYOUT_COMPLETED,
    category: NOTIFICATION_CATEGORIES.PAYMENT,
    priority: NOTIFICATION_PRIORITIES.HIGH,
    audience: 'property',
    action: { route: 'payout' },
    requiredVariables: { amount: 'money', currency: 'string', payoutId: 'string' },
    format: { amount: 'money' },
  },
  'payout.failed.property': {
    version: 1,
    notificationType: NOTIFICATION_TYPES.PAYOUT_FAILED,
    category: NOTIFICATION_CATEGORIES.PAYMENT,
    priority: NOTIFICATION_PRIORITIES.URGENT,
    audience: 'property',
    action: { route: 'payoutSettings' },
    requiredVariables: { amount: 'money', currency: 'string' },
    format: { amount: 'money' },
  },

  // review ----------------------------------------------------------------
  'review.new.property': {
    version: 1,
    notificationType: NOTIFICATION_TYPES.REVIEW_NEW,
    category: NOTIFICATION_CATEGORIES.REVIEW,
    priority: NOTIFICATION_PRIORITIES.NORMAL,
    audience: 'property',
    action: { route: 'review' },
    requiredVariables: { reviewId: 'string', rating: 'number' },
  },
  'review.response.guest': {
    version: 1,
    notificationType: NOTIFICATION_TYPES.REVIEW_RESPONSE,
    category: NOTIFICATION_CATEGORIES.REVIEW,
    priority: NOTIFICATION_PRIORITIES.NORMAL,
    audience: 'guest',
    action: { route: 'reviews' },
    requiredVariables: { hotelName: 'string' },
  },

  // message / system ------------------------------------------------------
  'message.new.any': {
    version: 1,
    notificationType: NOTIFICATION_TYPES.MESSAGE_NEW,
    category: NOTIFICATION_CATEGORIES.MESSAGE,
    priority: NOTIFICATION_PRIORITIES.HIGH,
    audience: 'any',
    action: { route: 'messages' },
    requiredVariables: { senderName: 'string', messagePreview: 'string' },
  },
  'system.alert.any': {
    version: 1,
    notificationType: NOTIFICATION_TYPES.SYSTEM_ALERT,
    category: NOTIFICATION_CATEGORIES.SYSTEM,
    priority: NOTIFICATION_PRIORITIES.NORMAL,
    audience: 'any',
    action: { route: 'provided' },
    requiredVariables: { title: 'string', message: 'string' },
  },
  'promotion.any': {
    version: 1,
    notificationType: NOTIFICATION_TYPES.PROMOTION,
    category: NOTIFICATION_CATEGORIES.MARKETING,
    priority: NOTIFICATION_PRIORITIES.LOW,
    audience: 'any',
    action: { route: 'provided' },
    requiredVariables: { title: 'string', message: 'string' },
  },
  'account.update.guest': {
    version: 1,
    notificationType: NOTIFICATION_TYPES.ACCOUNT_UPDATE,
    category: NOTIFICATION_CATEGORIES.SYSTEM,
    priority: NOTIFICATION_PRIORITIES.NORMAL,
    audience: 'guest',
    action: { route: 'accountSettings' },
    requiredVariables: { message: 'string' },
  },

  // reminders -------------------------------------------------------------
  'reminder.check_in.guest': {
    version: 1,
    notificationType: NOTIFICATION_TYPES.CHECK_IN_REMINDER,
    category: NOTIFICATION_CATEGORIES.BOOKING,
    priority: NOTIFICATION_PRIORITIES.NORMAL,
    audience: 'guest',
    action: { route: 'bookingDetails' },
    requiredVariables: { bookingCode: 'string', hotelName: 'string', checkInDate: 'date' },
    format: { checkInDate: 'date' },
  },
  'reminder.payment_due.guest': {
    version: 1,
    notificationType: NOTIFICATION_TYPES.PAYMENT_DUE_REMINDER,
    category: NOTIFICATION_CATEGORIES.PAYMENT,
    priority: NOTIFICATION_PRIORITIES.URGENT,
    audience: 'guest',
    action: { route: 'paymentRetry' },
    requiredVariables: { bookingCode: 'string', paymentDueAt: 'datetime' },
    format: { paymentDueAt: 'datetime' },
  },

  // cancellation request workflow ----------------------------------------
  'cancellation.request.received.property': {
    version: 1,
    notificationType: NOTIFICATION_TYPES.CANCELLATION_REQUEST_RECEIVED,
    category: NOTIFICATION_CATEGORIES.BOOKING,
    priority: NOTIFICATION_PRIORITIES.HIGH,
    audience: 'property',
    action: { route: 'booking' },
    requiredVariables: {
      bookingCode: 'string',
      bookingId: 'string',
      requestId: 'string',
    },
  },
  'cancellation.request.decided.guest': {
    version: 1,
    notificationType: NOTIFICATION_TYPES.CANCELLATION_REQUEST_DECIDED,
    category: NOTIFICATION_CATEGORIES.BOOKING,
    priority: NOTIFICATION_PRIORITIES.HIGH,
    audience: 'guest',
    action: { route: 'bookingDetails' },
    requiredVariables: { bookingCode: 'string', outcome: 'string' },
  },
};

for (const [key, definition] of Object.entries(TEMPLATE_REGISTRY)) {
  if (!definition.channels) {
    definition.channels = ['in_app'];
  }

  const emailPolicy = EMAIL_POLICIES[key];
  if (emailPolicy) {
    definition.email = { ...emailPolicy };
    if (!definition.channels.includes('email')) {
      definition.channels.push('email');
    }
  }

  if (definition.notificationType && definition.channels.includes('in_app')) {
    // Every registered in-app template must have content in every supported locale.
    for (const locale of Object.keys(LOCALES)) {
      if (!LOCALES[locale][key]) {
        throw new Error(`Missing ${locale} content for notification template ${key}`);
      }
    }
  }

  if (definition.channels.includes('email')) {
    // Email content must exist for every supported locale and key.
    for (const locale of Object.keys(LOCALES)) {
      if (!LOCALES[locale].email?.[key]) {
        throw new Error(`Missing ${locale} email content for notification template ${key}`);
      }
    }
  }
}

const EMAIL_TEMPLATE_KEYS = Object.entries(TEMPLATE_REGISTRY)
  .filter(([, definition]) => definition.channels.includes('email'))
  .map(([key]) => key);

function getTemplateDefinition(templateKey) {
  return TEMPLATE_REGISTRY[templateKey] || null;
}

function getInAppTemplateKey({ notificationType, audience, locale }) {
  const candidates = Object.entries(TEMPLATE_REGISTRY).filter(
    ([, definition]) =>
      definition.notificationType === notificationType &&
      definition.channels.includes('in_app') &&
      (audience === 'any' || definition.audience === 'any' || definition.audience === audience)
  );

  if (candidates.length === 0) return null;

  // Prefer an audience-specific template over an `any` fallback.
  const exact = candidates.find(([, definition]) => definition.audience === audience);
  return (exact || candidates[0])[0];
}

function resolveSupportedLocale(locale) {
  return isSupportedLocale(locale) ? normalizeLocale(locale) : DEFAULT_NOTIFICATION_LOCALE;
}

module.exports = {
  EMAIL_POLICIES,
  EMAIL_TEMPLATE_KEYS,
  LOCALES,
  TEMPLATE_REGISTRY,
  getInAppTemplateKey,
  getTemplateDefinition,
  resolveSupportedLocale,
  formatDate,
  formatDateTime,
  formatMoney,
};
