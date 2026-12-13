jest.mock('@platform/database/connection', () => ({ transaction: jest.fn() }));
jest.mock('@modules/booking', () => ({
  getBookingsByCode: jest.fn(),
  updateBookingsByCode: jest.fn(),
  publishBookingCreated: jest.fn(),
}));
jest.mock('@modules/promotion', () => ({ redeemPromotion: jest.fn() }));
jest.mock('@modules/notification', () => ({ recordDomainEvent: jest.fn() }));
jest.mock('@platform/metrics', () => ({ recordBookingConfirmation: jest.fn() }));
jest.mock('@modules/payment/services/booking-updates', () => ({
  publishBookingUpdated: jest.fn(),
}));
jest.mock('@modules/payment/services/ledger.service', () => ({
  recordPaymentSucceeded: jest.fn(),
}));
jest.mock('@modules/payment/services/refund-obligations', () => ({
  createObligation: jest.fn(),
}));
jest.mock('@modules/payment/repositories/transaction.repository', () => ({
  findById: jest.fn(),
  findByPaymentIntentId: jest.fn(),
  create: jest.fn(),
  update: jest.fn(),
}));
jest.mock('@modules/payment/repositories/payment.repository', () => ({
  findByTransactionId: jest.fn(),
  create: jest.fn(),
  update: jest.fn(),
}));

const sequelize = require('@platform/database/connection');
const bookingModule = require('@modules/booking');
const notificationModule = require('@modules/notification');
const { publishBookingUpdated } = require('@modules/payment/services/booking-updates');
const transactions = require('@modules/payment/repositories/transaction.repository');
const payments = require('@modules/payment/repositories/payment.repository');
const {
  handlePaymentSucceeded,
} = require('@modules/payment/services/webhooks/handlePaymentSucceeded');
const { handlePaymentFailed } = require('@modules/payment/services/webhooks/handlePaymentFailed');

const context = {
  paymentIntentId: 'pi1',
  bookingId: 'b1',
  bookingCode: 'ABC',
  transactionId: 't1',
  buyerId: 'guest',
  hotelId: 'h1',
  amount: 12500,
  currency: 'USD',
};

describe('payment notification handoff', () => {
  let tx;
  beforeEach(() => {
    jest.clearAllMocks();
    tx = { commit: jest.fn(), rollback: jest.fn(), LOCK: { UPDATE: 'UPDATE' } };
    bookingModule.getBookingsByCode.mockResolvedValue([
      {
        id: 'b1',
        buyer_id: 'guest',
        hotel_id: 'h1',
        status: 'pending_payment',
        check_in_date: '2026-12-05',
        check_out_date: '2026-12-08',
      },
    ]);
    transactions.findById.mockResolvedValue({ id: 't1', status: 'pending' });
    payments.findByTransactionId.mockResolvedValue({ id: 'p1' });
  });

  it('records success in the business transaction before commit using major units', async () => {
    sequelize.transaction.mockResolvedValue(tx);
    await handlePaymentSucceeded(context);
    expect(notificationModule.recordDomainEvent).toHaveBeenCalledWith(
      'payment-succeeded-pi1',
      'payment.succeeded',
      expect.objectContaining({ bookingId: 'b1', amount: 125, currency: 'USD' }),
      { transaction: tx }
    );
    expect(notificationModule.recordDomainEvent.mock.invocationCallOrder[0]).toBeLessThan(
      tx.commit.mock.invocationCallOrder[0]
    );
    expect(publishBookingUpdated).toHaveBeenCalledWith(
      expect.objectContaining({
        bookingId: 'b1',
        buyerId: 'guest',
        status: 'confirmed',
        paymentStatus: 'succeeded',
      })
    );
    expect(bookingModule.publishBookingCreated).toHaveBeenCalledWith(
      expect.objectContaining({ bookingId: 'b1', hotelId: 'h1', source: 'prepay' })
    );
    expect(publishBookingUpdated.mock.invocationCallOrder[0]).toBeGreaterThan(
      tx.commit.mock.invocationCallOrder[0]
    );
  });

  it('rolls back payment confirmation when durable handoff fails', async () => {
    sequelize.transaction.mockResolvedValue(tx);
    notificationModule.recordDomainEvent.mockRejectedValue(new Error('handoff failed'));
    await expect(handlePaymentSucceeded(context)).rejects.toThrow('handoff failed');
    expect(tx.rollback).toHaveBeenCalled();
    expect(tx.commit).not.toHaveBeenCalled();
  });

  it('does not create a new confirmation for an already processed payment', async () => {
    sequelize.transaction.mockResolvedValue(tx);
    transactions.findById.mockResolvedValue({ id: 't1', status: 'completed' });
    await expect(handlePaymentSucceeded(context)).resolves.toMatchObject({
      alreadyProcessed: true,
    });
    expect(notificationModule.recordDomainEvent).not.toHaveBeenCalled();
  });

  it('records one failure fact in the same transaction and propagates rollback errors', async () => {
    sequelize.transaction.mockImplementation(async (callback) => callback(tx));
    notificationModule.recordDomainEvent.mockRejectedValue(new Error('handoff failed'));
    await expect(handlePaymentFailed({ ...context, failureMessage: 'Declined' })).rejects.toThrow(
      'handoff failed'
    );
    expect(transactions.update).toHaveBeenCalledWith(
      't1',
      expect.objectContaining({ status: 'failed' }),
      { transaction: tx }
    );
    expect(notificationModule.recordDomainEvent).toHaveBeenCalledWith(
      'payment-failed-pi1',
      'payment.failed',
      expect.objectContaining({ paymentIntentId: 'pi1', reason: 'Declined' }),
      { transaction: tx }
    );
  });

  it('does not regress a successful payment on a delayed failed webhook', async () => {
    sequelize.transaction.mockImplementation(async (callback) => callback(tx));
    transactions.findById.mockResolvedValue({ id: 't1', status: 'completed' });
    await expect(handlePaymentFailed(context)).resolves.toMatchObject({ alreadyProcessed: true });
    expect(transactions.update).not.toHaveBeenCalled();
    expect(notificationModule.recordDomainEvent).not.toHaveBeenCalled();
    expect(publishBookingUpdated).not.toHaveBeenCalled();
  });

  it('publishes a failed-payment hint only after the transaction resolves', async () => {
    sequelize.transaction.mockImplementation(async (callback) => callback(tx));
    await handlePaymentFailed({ ...context, failureMessage: 'Declined' });
    expect(publishBookingUpdated).toHaveBeenCalledWith(
      expect.objectContaining({
        bookingId: 'b1',
        buyerId: 'guest',
        status: 'pending_payment',
        paymentStatus: 'failed',
      })
    );
  });
});
