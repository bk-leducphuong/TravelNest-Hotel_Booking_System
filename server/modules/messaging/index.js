const guestRoutes = require('./guest.routes');
const adminRoutes = require('./admin.routes');
const { ensureConversationForBooking } = require('./services/ensureConversationForBooking');
const { resolveConversationAccess } = require('./services/access');
const { registerMessagingSubscribers } = require('./events/subscribers');

// Register once per process (guarded).
registerMessagingSubscribers();

/**
 * Messaging module - public interface.
 *
 * Guest <-> hotel threads, one per booking. Other modules must not import this
 * module's repositories or models directly.
 */
module.exports = {
  guestRoutes,
  adminRoutes,

  // Cross-module: booking flow may open a thread eagerly.
  ensureConversationForBooking,

  // Realtime: resolve which side (guest / hotel) a socket belongs to.
  resolveConversationAccess,
};
