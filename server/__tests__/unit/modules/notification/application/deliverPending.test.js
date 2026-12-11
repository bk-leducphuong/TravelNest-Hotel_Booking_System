jest.mock('@platform/realtime/publisher', () => ({
  publish: jest.fn(),
}));
jest.mock('@modules/notification/infrastructure/delivery.repository', () => ({
  claimBatch: jest.fn(),
  complete: jest.fn(),
  fail: jest.fn(),
}));
jest.mock('@modules/notification/infrastructure/notification.repository', () => ({
  findById: jest.fn(),
  countUnreadByUserId: jest.fn(),
  markAsSentById: jest.fn(),
  publicFields: (row) => (row?.toJSON ? row.toJSON() : row),
}));
jest.mock('@modules/notification/infrastructure/email-adapter', () => ({ sendEmail: jest.fn() }));
jest.mock('@modules/notification/infrastructure/recipient-lookups', () => ({
  resolveSocketTargets: jest.fn(),
}));

const { publish } = require('@platform/realtime/publisher');
const deliveryRepository = require('@modules/notification/infrastructure/delivery.repository');
const notificationRepository = require('@modules/notification/infrastructure/notification.repository');
const { sendEmail } = require('@modules/notification/infrastructure/email-adapter');
const { resolveSocketTargets } = require('@modules/notification/infrastructure/recipient-lookups');
const { deliverPending } = require('@modules/notification/application/deliverPending');

const inAppRow = {
  id: 'd1',
  channel: 'in_app',
  notification_id: 'n1',
  recipient_id: 'u1',
  delivery_key: 'k1',
  attempt_count: 1,
};

const emailRow = {
  id: 'd2',
  channel: 'email',
  recipient_address: 'guest@example.com',
  delivery_key: 'k2',
  attempt_count: 1,
  payload: { subject: 'Hi', html: '<p>Hi</p>', text: 'Hi' },
};

describe('notification/application/deliverPending', () => {
  beforeEach(() => {
    deliveryRepository.claimBatch.mockResolvedValue([]);
    deliveryRepository.complete.mockResolvedValue(true);
    deliveryRepository.fail.mockResolvedValue({ dead: false });
    notificationRepository.findById.mockResolvedValue({
      id: 'n1',
      toJSON: () => ({ id: 'n1' }),
    });
    notificationRepository.countUnreadByUserId.mockResolvedValue(2);
    notificationRepository.markAsSentById.mockResolvedValue(undefined);
    resolveSocketTargets.mockResolvedValue([
      { namespace: '/user', room: 'user_u1', event: 'notification:new' },
    ]);
    publish.mockResolvedValue({ published: true, transport: 'test' });
    sendEmail.mockResolvedValue({ messageId: 'm1' });
  });

  it('publishes a realtime hint and completes the row', async () => {
    deliveryRepository.claimBatch.mockResolvedValue([inAppRow]);

    const result = await deliverPending({ workerId: 'w1' });

    expect(publish).toHaveBeenCalledWith(
      expect.objectContaining({
        targets: [{ namespace: '/user', room: 'user_u1', event: 'notification:new' }],
        event: 'notification:new',
        payload: { id: 'n1' },
        meta: expect.objectContaining({ eventId: 'notification-dispatch-d1' }),
      })
    );
    expect(publish).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'notifications:unreadCountUpdate',
        payload: { count: 2 },
      })
    );
    expect(deliveryRepository.complete).toHaveBeenCalledWith('d1', { workerId: 'w1' });
    expect(result).toMatchObject({ claimed: 1, completed: 1 });
  });

  it('keeps the row retryable when no transport accepted the dispatch', async () => {
    deliveryRepository.claimBatch.mockResolvedValue([inAppRow]);
    publish.mockResolvedValue({ published: false, reason: 'not_configured' });

    await deliverPending({ workerId: 'w1' });

    expect(deliveryRepository.complete).not.toHaveBeenCalled();
    expect(deliveryRepository.fail).toHaveBeenCalledWith(
      inAppRow,
      expect.objectContaining({ workerId: 'w1' })
    );
  });

  it('sends email independently of realtime status', async () => {
    deliveryRepository.claimBatch.mockResolvedValue([emailRow]);

    await deliverPending({ workerId: 'w1' });

    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'guest@example.com', subject: 'Hi', deliveryKey: 'k2' })
    );
    expect(publish).not.toHaveBeenCalled();
    expect(deliveryRepository.complete).toHaveBeenCalledWith('d2', { workerId: 'w1' });
  });

  it('does nothing when delivery is disabled', async () => {
    const previous = process.env.NOTIFICATION_DELIVERY_ENABLED;
    process.env.NOTIFICATION_DELIVERY_ENABLED = 'false';
    try {
      await expect(deliverPending()).resolves.toMatchObject({ disabled: true, claimed: 0 });
      expect(deliveryRepository.claimBatch).not.toHaveBeenCalled();
    } finally {
      process.env.NOTIFICATION_DELIVERY_ENABLED = previous;
    }
  });
});
