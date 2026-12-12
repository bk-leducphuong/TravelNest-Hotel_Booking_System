const ApiError = require('@shared/ApiError');
const refundRepository = require('../repositories/refund.repository');

async function getRefund(refundId) {
  const refund = await refundRepository.findByIdWithRelations(refundId);

  if (!refund) {
    throw new ApiError(404, 'REFUND_NOT_FOUND', 'Refund not found');
  }

  return refund;
}

/**
 * Paginated refund list for the admin payments view.
 */
async function listRefunds(filters = {}) {
  const result = await refundRepository.findForHotel(filters);

  return {
    refunds: result.rows,
    page: Math.max(parseInt(filters.page, 10) || 1, 1),
    limit: Math.min(Math.max(parseInt(filters.limit, 10) || 20, 1), 100),
    total: result.count,
  };
}

module.exports = { getRefund, listRefunds };
