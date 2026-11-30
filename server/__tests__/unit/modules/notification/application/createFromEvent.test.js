jest.mock('@platform/database', () => ({
  sequelize: { transaction: jest.fn(async (callback) => callback('tx')) },
}));
jest.mock('@modules/notification/infrastructure/event-receipt.repository', () => ({
  claim: jest.fn(),
}));
jest.mock('@modules/notification/infrastructure/notification.repository', () => ({
  createIfAbsent: jest.fn(),
}));
jest.mock('@modules/notification/infrastructure/delivery.repository', () => ({
  createMany: jest.fn(),
}));
jest.mock('@modules/notification/infrastructure/preference.repository', () => ({
  shouldSendEmail: jest.fn(),
}));
jest.mock('@modules/notification/jobs', () => ({ wakeDelivery: jest.fn() }));

const { claim } = require('@modules/notification/infrastructure/event-receipt.repository');
const { sequelize } = require('@platform/database');
const notificationRepository = require('@modules/notification/infrastructure/notification.repository');
const deliveryRepository = require('@modules/notification/infrastructure/delivery.repository');
const preferenceRepository = require('@modules/notification/infrastructure/preference.repository');
const jobs = require('@modules/notification/jobs');
const { createFromEvent } = require('@modules/notification/application/createFromEvent');

const EVENT = {
  consumerKey: 'payment-succeeded',
  eventId: 'evt-1',
  eventType: 'payment.succeeded',
};

const INTENT = {
  templateKey: 'booking.confirmed.guest',
  recipient: { userId: 'u1', email: 'guest@example.test', locale: 'en' },
  variables: {
    amount: 125,
    currency: 'USD',
    numberOfGuests: 2,
    bookingCode: 'ABC',
    hotelName: 'Trestay',
    checkInDate: '2026-12-01',
    checkOutDate: '2026-12-03',
  },
  deduplicationKey: 'booking-confirmed:b1:u1',
  relatedEntityType: 'booking',
  relatedEntityId: 'b1',
};

describe('notification/application/createFromEvent', () => {
  beforeEach(() => {
    sequelize.transaction.mockImplementation(async (callback) => callback('tx'));
    claim.mockResolvedValue({ created: true });
    notificationRepository.createIfAbsent.mockResolvedValue({
      notification: { id: 'n1' },
      created: true,
    });
    deliveryRepository.createMany.mockResolvedValue([{ id: 'd1' }]);
    preferenceRepository.shouldSendEmail.mockResolvedValue(true);
  });

  it('commits a receipt, inbox row and delivery intent in one transaction', async () => {
    const result = await createFromEvent(EVENT, [INTENT]);

    expect(claim).toHaveBeenCalledWith(expect.objectContaining({ transaction: 'tx' }));
    expect(notificationRepository.createIfAbsent).toHaveBeenCalledWith(
      expect.objectContaining({
        receiver_id: 'u1',
        template_key: 'booking.confirmed.guest',
        template_version: 2,
        locale: 'en',
        deduplication_key: 'booking-confirmed:b1:u1:in_app',
        action_url: '/bookings/ABC',
      }),
      { transaction: 'tx', transactional: true }
    );
    expect(deliveryRepository.createMany).toHaveBeenCalledWith(
      [expect.objectContaining({ channel: 'in_app', notification_id: 'n1' })],
      { transaction: 'tx' }
    );
    expect(result).toMatchObject({ duplicate: false, deliveryCount: 2 });
    expect(jobs.wakeDelivery).toHaveBeenCalled();
  });

  it('does not create rows when the event receipt already exists', async () => {
    claim.mockResolvedValue({ created: false });

    await expect(createFromEvent(EVENT, [INTENT])).resolves.toMatchObject({ duplicate: true });
    expect(notificationRepository.createIfAbsent).not.toHaveBeenCalled();
    expect(deliveryRepository.createMany).not.toHaveBeenCalled();
    expect(jobs.wakeDelivery).not.toHaveBeenCalled();
  });

  it('rejects an intent without a resolvable recipient', async () => {
    await expect(createFromEvent(EVENT, [{ ...INTENT, recipient: {} }])).rejects.toMatchObject({
      name: 'PermanentEventError',
    });
  });

  it('rejects an event without an eventId', async () => {
    await expect(createFromEvent({ ...EVENT, eventId: null }, [INTENT])).rejects.toMatchObject({
      name: 'PermanentEventError',
    });
  });

  it('requires a user recipient for every notification intent', async () => {
    await expect(
      createFromEvent(EVENT, [{ ...INTENT, recipient: { email: 'guest@example.test' } }])
    ).rejects.toMatchObject({ name: 'PermanentEventError' });
    expect(notificationRepository.createIfAbsent).not.toHaveBeenCalled();
    expect(deliveryRepository.createMany).not.toHaveBeenCalled();
  });

  it('creates both inbox and email deliveries for an email-enabled in-app type', async () => {
    const result = await createFromEvent(EVENT, [
      {
        templateKey: 'booking.cancelled.guest',
        recipient: { userId: 'u1', email: 'guest@example.com', locale: 'en' },
        variables: { bookingCode: 'ABC' },
        deduplicationKey: 'booking-cancelled:b1:u1',
        relatedEntityType: 'booking',
        relatedEntityId: 'b1',
      },
    ]);

    expect(preferenceRepository.shouldSendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'u1', templateKey: 'booking.cancelled.guest' })
    );
    expect(deliveryRepository.createMany).toHaveBeenCalledWith(
      [expect.objectContaining({ channel: 'in_app' })],
      { transaction: 'tx' }
    );
    expect(deliveryRepository.createMany).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          channel: 'email',
          recipient_address: 'guest@example.com',
          payload: expect.objectContaining({ subject: 'Booking cancelled - ABC' }),
        }),
      ],
      { transaction: 'tx' }
    );
    expect(result.deliveryCount).toBe(2);
  });

  it('skips email when the recipient preference disables that channel', async () => {
    preferenceRepository.shouldSendEmail.mockResolvedValue(false);

    await createFromEvent(EVENT, [
      {
        templateKey: 'booking.cancelled.guest',
        recipient: { userId: 'u1', email: 'guest@example.com', locale: 'en' },
        variables: { bookingCode: 'ABC' },
        deduplicationKey: 'booking-cancelled:b1:u1',
      },
    ]);

    expect(deliveryRepository.createMany).toHaveBeenCalledTimes(1);
    expect(deliveryRepository.createMany).toHaveBeenCalledWith(
      [expect.objectContaining({ channel: 'in_app' })],
      { transaction: 'tx' }
    );
  });
});
