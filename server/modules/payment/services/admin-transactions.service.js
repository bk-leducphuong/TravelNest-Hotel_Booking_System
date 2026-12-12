const ApiError = require('@shared/ApiError');
const transactionRepository = require('../repositories/transaction-admin.repository');
const refundRepository = require('../repositories/refund.repository');
const { num, round2 } = require('../rules/refund-rules');

async function getTransaction(transactionId) {
  const transaction = await transactionRepository.findByIdWithRelations(transactionId);

  if (!transaction) {
    throw new ApiError(404, 'TRANSACTION_NOT_FOUND', 'Transaction not found');
  }

  return transaction;
}

/**
 * Paginated transaction list for the admin payments view.
 */
async function listTransactions(filters = {}) {
  const result = await transactionRepository.findForHotel(filters);

  return {
    transactions: result.rows,
    page: Math.max(parseInt(filters.page, 10) || 1, 1),
    limit: Math.min(Math.max(parseInt(filters.limit, 10) || 20, 1), 100),
    total: result.count,
  };
}

const REVENUE_STATUSES = ['completed', 'partially_refunded', 'refunded'];

/**
 * Payment summary for a hotel: gross collected, refunded and net.
 */
async function getHotelPaymentSummary(hotelId) {
  const rows = await transactionRepository.getHotelSummary(hotelId);

  const byStatus = {};
  let grossAmount = 0;

  for (const row of rows) {
    byStatus[row.status] = (byStatus[row.status] || 0) + 1;
    if (REVENUE_STATUSES.includes(row.status)) {
      grossAmount += num(row.amount);
    }
  }

  // Refunds come from the refunds table (source of truth); add transactions
  // marked `refunded` that have no refund record so they still reduce net.
  const succeededRefunds = await refundRepository.sumSucceededForHotel(hotelId);
  const orphanedRefunds = await transactionRepository.sumFullyRefundedWithoutRecord(hotelId);
  const refundedAmount = succeededRefunds + orphanedRefunds;

  return {
    hotelId,
    totalTransactions: rows.length,
    byStatus,
    grossAmount: round2(grossAmount),
    refundedAmount: round2(refundedAmount),
    netAmount: round2(grossAmount - refundedAmount),
  };
}

module.exports = { getTransaction, listTransactions, getHotelPaymentSummary };
