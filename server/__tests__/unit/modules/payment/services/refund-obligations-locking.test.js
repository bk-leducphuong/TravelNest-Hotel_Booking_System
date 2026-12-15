jest.mock('@platform/database/connection', () => ({ transaction: jest.fn() }));
jest.mock('@modules/payment/repositories/transaction-admin.repository', () => ({
  findByBookingId: jest.fn(),
  findById: jest.fn(),
}));
jest.mock('@modules/payment/repositories/refund.repository', () => ({
  findByKey: jest.fn(),
  sumActiveForTransaction: jest.fn(),
  create: jest.fn(),
}));
jest.mock('@modules/payment/repositories/ledger.repository', () => ({
  lockHotelBalance: jest.fn(),
}));
jest.mock('@modules/payment/repositories/outbox.repository', () => ({ record: jest.fn() }));
jest.mock('@modules/booking', () => ({ getBookingForPayment: jest.fn() }));

const sequelize = require('@platform/database/connection');
const transactions = require('@modules/payment/repositories/transaction-admin.repository');
const refunds = require('@modules/payment/repositories/refund.repository');
const ledger = require('@modules/payment/repositories/ledger.repository');
const booking = require('@modules/booking');
const {
  cancellationPayment,
  createObligation,
  queueRefund,
} = require('@modules/payment/services/refund-obligations');
const tx = { LOCK: { UPDATE: 'UPDATE' } };
const payment = {
  id: 'p1',
  hotel_id: 'h1',
  booking_id: 'b1',
  currency: 'USD',
  amount: 100,
  status: 'completed',
};
let order;
beforeEach(() => {
  order = [];
  transactions.findByBookingId.mockResolvedValue(payment);
  transactions.findById.mockResolvedValue(payment);
  ledger.lockHotelBalance.mockImplementation(async () => {
    order.push('hotel balance');
  });
  refunds.sumActiveForTransaction.mockImplementation(async () => {
    order.push('refund range');
    return 20;
  });
  refunds.findByKey.mockImplementation(async () => {
    order.push('refund key');
    return { id: 'ref1', transaction_id: 'p1', amount: 10, reason: 'customer_request' };
  });
  booking.getBookingForPayment.mockResolvedValue({ id: 'b1' });
  sequelize.transaction.mockImplementation(async (work) => work(tx));
});

it('takes the hotel mutex before a locking refund aggregate', async () => {
  await expect(
    cancellationPayment('b1', { transaction: tx, lock: 'UPDATE' })
  ).resolves.toMatchObject({ remaining: 80 });
  expect(order).toEqual(['hotel balance', 'refund range']);
});

it('keeps ordinary non-locking payment reads free of balance locks', async () => {
  await cancellationPayment('b1');
  expect(ledger.lockHotelBalance).not.toHaveBeenCalled();
});

it('locks the hotel before checking an obligation key and replays a settled payment safely', async () => {
  await expect(
    createObligation({ ...payment, status: 'refunded' }, { key: 'same-key' }, { transaction: tx })
  ).resolves.toMatchObject({ refundId: 'ref1' });
  expect(order).toEqual(['hotel balance', 'refund key']);
  expect(refunds.findByKey).toHaveBeenCalledWith('same-key', { transaction: tx, lock: 'UPDATE' });
  expect(refunds.create).not.toHaveBeenCalled();
});

it('locks the hotel before admin idempotency/review lookups', async () => {
  await queueRefund('p1', { amount: 10 }, { idempotencyKey: 'same-key' });
  expect(order).toEqual(['hotel balance', 'refund key']);
});

it('stops before taking refund range locks if the balance lock fails', async () => {
  ledger.lockHotelBalance.mockRejectedValue(new Error('lock failed'));
  await expect(cancellationPayment('b1', { transaction: tx, lock: 'UPDATE' })).rejects.toThrow(
    'lock failed'
  );
  expect(refunds.sumActiveForTransaction).not.toHaveBeenCalled();
});
