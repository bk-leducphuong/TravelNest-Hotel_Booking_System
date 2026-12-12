const adminRoutes = require('./admin.routes');
const guestRoutes = require('./guest.routes');
const webhookRoutes = require('./webhook.routes');
const { registerPaymentSubscribers } = require('./events/subscribers');
const { refundBooking } = require('./services/refundBooking');
const { createPaymentIntent } = require('./services/createPaymentIntent');
const {
  getPaymentByBookingId,
  getPaymentByTransactionId,
  getUserPayments,
} = require('./services/payment-history.service');

const { createSetupIntent } = require('./services/createSetupIntent');
const { savePaymentMethod } = require('./services/savePaymentMethod');
const { listPaymentMethods } = require('./services/listPaymentMethods');
const { setDefaultPaymentMethod } = require('./services/setDefaultPaymentMethod');
const { removePaymentMethod } = require('./services/removePaymentMethod');
const { getSavedPaymentMethodForCheckout } = require('./services/getSavedPaymentMethodForCheckout');
const { handlePaymentSucceeded } = require('./services/webhooks/handlePaymentSucceeded');
const { handlePaymentFailed } = require('./services/webhooks/handlePaymentFailed');
const { handleRefundSucceeded } = require('./services/webhooks/handleRefundSucceeded');
const { handlePaymentMethodAttached } = require('./services/webhooks/handlePaymentMethodAttached');
const { handlePaymentMethodUpdated } = require('./services/webhooks/handlePaymentMethodUpdated');
const { handlePaymentMethodDetached } = require('./services/webhooks/handlePaymentMethodDetached');
const { handleCustomerUpdated } = require('./services/webhooks/handleCustomerUpdated');
const transactionRepository = require('./repositories/transaction.repository');
const ledgerRepository = require('./repositories/ledger.repository');
const idempotencyRepository = require('./repositories/idempotency.repository');
const ledgerService = require('./services/ledger.service');
const StripePaymentAdapter = require('./adapters/stripe-payment.adapter');
const stripePaymentAdapter = new StripePaymentAdapter();

// Register once per process (guarded).
registerPaymentSubscribers();

/**
 * Payment module - public interface.
 *
 * Owns the guest payment path (intents, reads) and the Stripe webhook handlers,
 * plus the admin refund surface and the ledger. Further extraction to a Go
 * service is a target.
 *
 * The persistence helpers below let other contexts (booking, payout, the Stripe
 * webhook edge) use payment-owned tables without importing payment's
 * repositories directly.
 */

// --- Transactions (booking creates/updates them; payout reads them) ---
async function createTransaction(data, options = {}) {
  return await transactionRepository.create(data, options);
}

async function updateTransaction(transactionId, data, options = {}) {
  return await transactionRepository.update(transactionId, data, options);
}

async function getTransactionById(transactionId, options = {}) {
  return await transactionRepository.findById(transactionId, options);
}

// --- Idempotency keys (booking dedupes creation) ---
async function findIdempotencyRecord(userId, idempotencyKey, options = {}) {
  return await idempotencyRepository.findByUserAndKey(userId, idempotencyKey, options);
}

async function createIdempotencyRecord(data, options = {}) {
  return await idempotencyRepository.create(data, options);
}

async function completeIdempotencyRecord(id, data, options = {}) {
  return await idempotencyRepository.markCompleted(id, data, options);
}

async function failIdempotencyRecord(id, options = {}) {
  return await idempotencyRepository.markFailed(id, options);
}

/** Re-claim a stale/failed idempotency record (recovery after a crash). */
async function touchIdempotencyRecord(id, data = {}, options = {}) {
  return await idempotencyRepository.touchProcessing(id, data, options);
}

// --- Ledger (payout reads the account owner) ---
async function getPrimaryOwnerByHotelId(hotelId, options = {}) {
  return await ledgerRepository.findPrimaryOwnerByHotelId(hotelId, options);
}

/** Webhook event log used by the Stripe webhook edge (idempotency + audit). */
const webhookEventLog = require('./services/webhook-event-log');

/**
 * Stripe provider operations for the contexts that drive Stripe on the booking
 * side (booking creates/reads/cancels the PaymentIntent). Exposing these keeps
 * the Stripe adapter inside payment instead of leaking it to booking.
 */
const paymentProvider = {
  getPayment: (paymentId) => stripePaymentAdapter.getPayment(paymentId),
  /**
   * Create a PaymentIntent. When `paymentMethodId` is one of the buyer's saved
   * cards we attach the owning Stripe customer, which Stripe requires before an
   * attached payment method can be charged.
   */
  createPayment: async (params) => {
    let customerId = params.customerId || null;

    if (!customerId && params.paymentMethodId && (params.buyerId || params.userId)) {
      const saved = await getSavedPaymentMethodForCheckout(
        params.buyerId || params.userId,
        params.paymentMethodId
      );
      customerId = saved?.customerId || null;
    }

    return stripePaymentAdapter.createPayment({ ...params, customerId });
  },
  cancelPayment: (paymentId) => stripePaymentAdapter.cancelPayment(paymentId),
};

module.exports = {
  adminRoutes,
  jobs: { refunds: require('./jobs/refunds') },
  guestRoutes,
  webhookRoutes,
  refundBooking,
  recordCancellationReview: (...args) =>
    require('./services/refund-obligations').recordCancellationReview(...args),
  cancellationPayment: (...args) =>
    require('./services/refund-obligations').cancellationPayment(...args),
  createCancellationRefund: (...args) =>
    require('./services/refund-obligations').createObligation(...args),
  getCancellationRefund: async (id, options = {}) => {
    const refund = await require('./repositories/refund.repository').findById(id, options);
    return require('./services/refund-obligations').presentRefund(refund);
  },
  getCancellationRefundSummaries: async (refundIds = [], options = {}) => {
    const refunds = await require('./repositories/refund.repository').findByIds(refundIds, options);
    return refunds.map((refund) =>
      require('./services/refund-obligations').presentRefundSummary(refund)
    );
  },
  recordCancellationEvent: (payload, options) =>
    require('./repositories/outbox.repository').record(
      `booking-cancelled-${payload.bookingId}`,
      'booking.cancelled',
      payload,
      options
    ),

  // Guest payment path
  createPaymentIntent,
  getPaymentByBookingId,
  getPaymentByTransactionId,
  getUserPayments,
  createSetupIntent,
  savePaymentMethod,
  listPaymentMethods,
  setDefaultPaymentMethod,
  removePaymentMethod,
  getSavedPaymentMethodForCheckout,

  // Stripe webhook handlers
  handlePaymentSucceeded,
  handlePaymentFailed,
  handleRefundSucceeded,
  handlePaymentMethodAttached,
  handlePaymentMethodUpdated,
  handlePaymentMethodDetached,
  handleCustomerUpdated,

  // Persistence API for other contexts.
  createTransaction,
  updateTransaction,
  getTransactionById,
  findIdempotencyRecord,
  createIdempotencyRecord,
  completeIdempotencyRecord,
  failIdempotencyRecord,
  touchIdempotencyRecord,
  getPrimaryOwnerByHotelId,
  lockHotelBalance: (...args) => ledgerRepository.lockHotelBalance(...args),
  availableHotelBalance: (...args) => ledgerRepository.availableHotelBalance(...args),
  webhookEventLog,

  // Stripe provider operations (booking's payment flow).
  paymentProvider,

  // Ledger posting (payout + payment webhooks).
  ledger: ledgerService,
};
