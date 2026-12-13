const {
  configureRealtimePublisher,
  resetRealtimePublisher,
} = require('@platform/realtime/publisher');

const { publishBookingCreated } = require('@modules/booking/services/booking-events');

describe('booking/services/booking-events', () => {
  let publish;

  beforeEach(() => {
    publish = jest.fn().mockResolvedValue(undefined);
    configureRealtimePublisher({ name: 'test', publish });
  });

  afterEach(() => resetRealtimePublisher());

  it('publishes booking:new to the hotel room', async () => {
    await publishBookingCreated({
      bookingId: 'b1',
      hotelId: 'h1',
      bookingCode: 'ABC',
      status: 'confirmed',
      checkInDate: '2026-12-05',
      checkOutDate: '2026-12-08',
      source: 'prepay',
    });

    expect(publish).toHaveBeenCalledWith({
      targets: [{ namespace: '/property', room: 'hotel_h1' }],
      event: 'booking:new',
      payload: expect.objectContaining({
        bookingId: 'b1',
        hotelId: 'h1',
        bookingCode: 'ABC',
        source: 'prepay',
      }),
      meta: { eventId: 'booking-new-b1' },
    });
  });

  it('does nothing without a hotel target', async () => {
    await expect(publishBookingCreated({ bookingId: 'b1' })).resolves.toEqual({
      published: false,
      reason: 'missing_target',
    });
    expect(publish).not.toHaveBeenCalled();
  });
});
