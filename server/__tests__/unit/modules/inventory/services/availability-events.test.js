const {
  configureRealtimePublisher,
  resetRealtimePublisher,
} = require('@platform/realtime/publisher');

const {
  publishAvailabilityChanged,
  publishAvailabilityChangedAfterCommit,
} = require('@modules/inventory/services/availability-events');

describe('inventory/services/availability-events', () => {
  let publish;

  beforeEach(() => {
    publish = jest.fn().mockResolvedValue(undefined);
    configureRealtimePublisher({ name: 'test', publish });
  });

  afterEach(() => resetRealtimePublisher());

  it('publishes a hint to the property hotel room and the public hotel page', async () => {
    await publishAvailabilityChanged({
      hotelId: 'h1',
      roomIds: ['r1'],
      dates: ['2026-12-05', '2026-12-06'],
      reason: 'admin_update',
    });

    expect(publish).toHaveBeenCalledWith({
      targets: [
        { namespace: '/property', room: 'hotel_h1' },
        { namespace: '/public', room: 'hotel_page_h1' },
      ],
      event: 'availability:changed',
      payload: expect.objectContaining({
        hotelId: 'h1',
        roomIds: ['r1'],
        dates: ['2026-12-05', '2026-12-06'],
        reason: 'admin_update',
      }),
    });
  });

  it('defers the publish until after commit when the transaction supports it', () => {
    const callbacks = [];
    const transaction = {
      afterCommit: jest.fn((callback) => callbacks.push(callback)),
    };

    publishAvailabilityChangedAfterCommit(transaction, { hotelId: 'h1', reason: 'hold_created' });

    expect(publish).not.toHaveBeenCalled();
    callbacks.forEach((callback) => callback());
    expect(publish).toHaveBeenCalledTimes(1);
  });

  it('ignores a missing hotel target', async () => {
    await expect(publishAvailabilityChanged({})).resolves.toEqual({
      published: false,
      reason: 'missing_target',
    });
    expect(publish).not.toHaveBeenCalled();
  });
});
