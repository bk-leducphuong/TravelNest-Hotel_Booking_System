const {
  configureRealtimePublisher,
  resetRealtimePublisher,
} = require('@platform/realtime/publisher');

const { publishBookingUpdated } = require('@modules/payment/services/booking-updates');

describe('payment/services/booking-updates', () => {
  let publish;

  beforeEach(() => {
    publish = jest.fn().mockResolvedValue(undefined);
    configureRealtimePublisher({ name: 'test', publish });
  });

  afterEach(() => resetRealtimePublisher());

  it('publishes a booking:updated hint to the buyer personal room', async () => {
    await publishBookingUpdated({
      bookingId: 'b1',
      buyerId: 'guest',
      bookingCode: 'ABC',
      status: 'confirmed',
      paymentStatus: 'succeeded',
      eventId: 'evt-1',
    });

    expect(publish).toHaveBeenCalledWith({
      targets: [{ namespace: '/user', room: 'user_guest' }],
      event: 'booking:updated',
      payload: expect.objectContaining({
        bookingId: 'b1',
        bookingCode: 'ABC',
        status: 'confirmed',
        paymentStatus: 'succeeded',
      }),
      meta: { eventId: 'evt-1' },
    });
  });

  it('does nothing without a buyer target', async () => {
    await expect(
      publishBookingUpdated({ bookingId: 'b1', status: 'confirmed', paymentStatus: 'succeeded' })
    ).resolves.toEqual({ published: false, reason: 'missing_target' });
    expect(publish).not.toHaveBeenCalled();
  });
});
