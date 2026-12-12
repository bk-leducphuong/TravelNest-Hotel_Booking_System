const ApiError = require('@shared/ApiError');
const sequelize = require('@platform/database/connection');
const StripePaymentAdapter = require('../adapters/stripe-payment.adapter');
const savedPaymentMethodRepository = require('../repositories/saved-payment-method.repository');

const { toPaymentMethodView } = require('./paymentMethodView');

const stripeAdapter = new StripePaymentAdapter();

/**
 * Mark one of the user's cards as their default.
 *
 * Stripe's `invoice_settings.default_payment_method` is canonical; the local
 * `is_default` flag is updated in the same call so listing stays fast.
 *
 * @param {number|string} userId
 * @param {string} paymentMethodId
 * @returns {Promise<object>} updated payment method view
 */
async function setDefaultPaymentMethod(userId, paymentMethodId) {
  const record = await savedPaymentMethodRepository.findByPaymentMethodId(paymentMethodId);

  if (!record || String(record.user_id) !== String(userId)) {
    throw new ApiError(404, 'PAYMENT_METHOD_NOT_FOUND', 'Payment method not found');
  }

  await stripeAdapter.updateCustomerDefaultPaymentMethod(
    record.stripe_customer_id,
    paymentMethodId
  );

  await sequelize.transaction(async (transaction) => {
    await savedPaymentMethodRepository.clearDefaultForUser(userId, { transaction });
    await savedPaymentMethodRepository.setDefaultById(record.id, { transaction });
  });

  const updated = await savedPaymentMethodRepository.findByPaymentMethodId(paymentMethodId);
  return toPaymentMethodView(updated);
}

module.exports = { setDefaultPaymentMethod };
