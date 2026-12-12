const ApiError = require('@shared/ApiError');
const paymentModule = require('@modules/payment');
const payoutRepository = require('../repositories/payout.repository');
const { isAccountPayoutReady } = require('../rules/payout-rules');

async function getPayout(payoutId) {
  const payout = await payoutRepository.findByIdWithItems(payoutId);

  if (!payout) {
    throw new ApiError(404, 'PAYOUT_NOT_FOUND', 'Payout not found');
  }

  return payout;
}

/**
 * Paginated payout list for the admin payouts view.
 */
async function listPayouts(filters = {}) {
  const page = Math.max(parseInt(filters.page, 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(filters.limit, 10) || 20, 1), 100);

  const result = await payoutRepository.findAll(filters, {
    limit,
    offset: (page - 1) * limit,
  });

  return { payouts: result.rows, page, limit, total: result.count };
}

/**
 * Payout summary for a hotel: totals by status plus connected-account readiness.
 */
async function getHotelPayoutSummary(hotelId) {
  const rows = await payoutRepository.sumByStatus(hotelId);

  const byStatus = {};
  let totalAmount = 0;
  let paidAmount = 0;
  let pendingAmount = 0;

  for (const row of rows) {
    const amount = parseFloat(row.total) || 0;
    const count = parseInt(row.count, 10) || 0;
    byStatus[row.status] = { count, amount: Math.round(amount * 100) / 100 };
    totalAmount += amount;
    if (row.status === 'paid') {
      paidAmount += amount;
    }
    if (['pending', 'processing', 'retry_scheduled'].includes(row.status)) {
      pendingAmount += amount;
    }
  }

  const ownerId = await paymentModule.getPrimaryOwnerByHotelId(hotelId);
  const account = await payoutRepository.findReadyConnectedAccount({ hotelId, ownerId });

  const round = (value) => Math.round((value + Number.EPSILON) * 100) / 100;

  return {
    hotelId,
    byStatus,
    totalAmount: round(totalAmount),
    paidAmount: round(paidAmount),
    pendingAmount: round(pendingAmount),
    payoutReady: isAccountPayoutReady(account),
  };
}

module.exports = { getPayout, listPayouts, getHotelPayoutSummary };
