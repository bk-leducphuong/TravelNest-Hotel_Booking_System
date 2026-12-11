jest.mock('bullmq', () => ({ Worker: jest.fn() }));
jest.mock('@config/bullmq.config', () => ({ workerOptions: {} }));
jest.mock('@config/logger.config', () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
}));
jest.mock('@platform/realtime/publisher', () => ({ toUser: jest.fn() }));
jest.mock('@modules/booking/application/hold.service', () => ({
  releaseExpiredHolds: jest.fn(),
}));

const { toUser } = require('@platform/realtime/publisher');
const holdService = require('@modules/booking/application/hold.service');
const { processHoldExpiryJob } = require('@modules/booking/jobs/holdExpiry.worker');

describe('booking/jobs/holdExpiry.worker', () => {
  beforeEach(() => {
    toUser.mockResolvedValue({ published: true, transport: 'test' });
    holdService.releaseExpiredHolds.mockResolvedValue({ expiredHolds: [] });
  });

  it('publishes hold:expired once per expired hold with a user', async () => {
    holdService.releaseExpiredHolds.mockResolvedValue({
      expiredHolds: [
        {
          holdId: 'h1',
          userId: 'u1',
          hotelId: 9,
          checkInDate: '2026-01-01',
          checkOutDate: '2026-01-02',
          expiredAt: '2025-12-31T23:00:00.000Z',
        },
        { holdId: 'h2', userId: null },
      ],
    });

    await processHoldExpiryJob({ name: 'scan-expired-holds' });

    expect(toUser).toHaveBeenCalledTimes(1);
    expect(toUser).toHaveBeenCalledWith(
      'u1',
      'hold:expired',
      expect.objectContaining({
        type: 'hold:expired',
        holdId: 'h1',
        userId: 'u1',
        hotelId: 9,
      }),
      { eventId: 'hold-expired-h1' }
    );
  });

  it('rejects an unknown job name', async () => {
    await expect(processHoldExpiryJob({ name: 'unknown' })).rejects.toThrow(
      'Unknown hold expiry job: unknown'
    );
  });
});
