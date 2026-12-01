jest.mock('@modules/notification/infrastructure/inbound-event.repository', () => ({
  record: jest.fn(),
}));
const inbound = require('@modules/notification/infrastructure/inbound-event.repository');
const {
  sendPayoutNotification,
} = require('@modules/notification/application/sendPayoutNotification');

describe('notification/application/sendPayoutNotification', () => {
  it('queues major-unit payout data without rendering or transport dependencies', async () => {
    inbound.record.mockResolvedValue({ created: true, event: { id: 'e1' } });
    const data = { hotelId: 'h1', ownerId: 'u1', payoutId: 'p1', status: 'completed', amount: 125 };
    await expect(sendPayoutNotification(data, { transaction: 'tx' })).resolves.toMatchObject({
      created: true,
    });
    expect(inbound.record).toHaveBeenCalledWith('payout:p1:completed', 'payout.completed', data, {
      transaction: 'tx',
    });
  });
  it('uses the transaction ID fallback and propagates storage failures', async () => {
    inbound.record.mockRejectedValue(new Error('database unavailable'));
    await expect(
      sendPayoutNotification({ transactionId: 't1', status: 'failed', amount: 5 })
    ).rejects.toThrow('database unavailable');
    expect(inbound.record).toHaveBeenCalledWith(
      'payout:t1:failed',
      'payout.failed',
      expect.objectContaining({ payoutId: 't1' }),
      {}
    );
  });
  it('rejects missing identity or nonterminal state instead of creating ambiguous events', async () => {
    await expect(sendPayoutNotification({ status: 'completed' })).rejects.toThrow(
      /ID and terminal/
    );
    await expect(sendPayoutNotification({ payoutId: 'p1', status: 'processing' })).rejects.toThrow(
      /ID and terminal/
    );
    expect(inbound.record).not.toHaveBeenCalled();
  });
});
