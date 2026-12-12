const ApiError = require('@shared/ApiError');
const paymentRepository = require('../repositories/payment.repository');
const transactionRepository = require('../repositories/transaction.repository');

/**
 * Get payment information for a booking, scoped to its buyer.
 */
async function getPaymentByBookingId(bookingId, userId) {
  const payment = await paymentRepository.findPaymentByBookingId(bookingId);

  if (!payment) {
    throw new ApiError(404, 'PAYMENT_NOT_FOUND', 'Payment not found');
  }

  if (payment.buyer_id !== userId) {
    throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to view this payment');
  }

  return payment;
}

/**
 * Get the transaction (with its payment) by transaction id, scoped to its buyer.
 *
 * NOTE: this endpoint previously called a method that did not exist on the
 * legacy service, so it always returned a 500. Implemented here against the
 * transaction repository.
 */
async function getPaymentByTransactionId(transactionId, userId) {
  const transaction = await transactionRepository.findById(transactionId);

  if (!transaction) {
    throw new ApiError(404, 'PAYMENT_NOT_FOUND', 'Payment not found');
  }

  if (transaction.buyer_id !== userId) {
    throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to view this payment');
  }

  return transaction;
}

/**
 * Get a paginated list of a user's payments.
 */
async function getUserPayments(userId, options = {}) {
  const { page = 1, limit = 20 } = options;
  const validatedLimit = Math.min(limit, 100);
  const offset = (page - 1) * validatedLimit;

  const result = await paymentRepository.findPaymentsByBuyerId(userId, {
    limit: validatedLimit,
    offset,
  });

  return {
    payments: result.rows,
    page,
    limit: validatedLimit,
    total: result.count,
  };
}

module.exports = { getPaymentByBookingId, getPaymentByTransactionId, getUserPayments };
