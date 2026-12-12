const ApiError = require('@shared/ApiError');

const {
  listTransactions,
  getTransaction,
  getHotelPaymentSummary,
} = require('./services/admin-transactions.service');

const { initiateRefund } = require('./services/initiateRefund');
const { listRefunds, getRefund } = require('./services/admin-refunds.service');

const { retryRefund } = require('./services/retryRefund');

const listTransactionsHandler = async (req, res) => {
  const result = await listTransactions({
    ...req.query,
    hotelId: req.hotelContext?.hotelId || req.query.hotelId,
  });

  res.status(200).json({
    data: result.transactions,
    meta: { page: result.page, limit: result.limit, total: result.total },
  });
};

const getTransactionHandler = async (req, res) => {
  const transaction = await getTransaction(req.params.transactionId);

  res.status(200).json({ data: transaction });
};

const getHotelSummaryHandler = async (req, res) => {
  const summary = await getHotelPaymentSummary(req.params.hotelId);

  res.status(200).json({ data: summary });
};

const initiateRefundHandler = async (req, res) => {
  if (!req.get('Idempotency-Key') || req.get('Idempotency-Key').length > 200)
    throw new ApiError(
      400,
      'INVALID_IDEMPOTENCY_KEY',
      'A non-empty idempotency key of at most 200 characters is required'
    );
  const result = await initiateRefund(req.params.transactionId, req.body, {
    actorUserId: req.user.id,
    requestId: req.id,
    idempotencyKey: req.get('Idempotency-Key')
      ? `admin-${req.user.id}-${req.get('Idempotency-Key')}`
      : undefined,
  });

  res.status(201).json({ data: result });
};

const listRefundsHandler = async (req, res) => {
  const result = await listRefunds({
    ...req.query,
    hotelId: req.hotelContext?.hotelId || req.query.hotelId,
  });

  res.status(200).json({
    data: result.refunds,
    meta: { page: result.page, limit: result.limit, total: result.total },
  });
};

const getRefundHandler = async (req, res) => {
  const refund = await getRefund(req.params.refundId);

  res.status(200).json({ data: refund });
};

const retryRefundHandler = async (req, res) => {
  const result = await retryRefund(req.params.refundId, {
    actorUserId: req.user.id,
    requestId: req.id,
  });

  res.status(200).json({ data: result });
};

const resolveRefundReviewHandler = async (req, res) => {
  const refund = await getRefund(req.params.refundId);
  const { queueRefund } = require('./services/refund-obligations');
  const result = await queueRefund(
    refund.transaction_id,
    { amount: req.body.amount, reason: 'other' },
    {
      reviewId: refund.id,
      actorUserId: req.user.id,
      reviewReason: req.body.reason,
    }
  );
  res.status(200).json({ data: result });
};

module.exports = {
  resolveRefundReviewHandler,
  listTransactionsHandler,
  getTransactionHandler,
  getHotelSummaryHandler,
  initiateRefundHandler,
  listRefundsHandler,
  getRefundHandler,
  retryRefundHandler,
};
