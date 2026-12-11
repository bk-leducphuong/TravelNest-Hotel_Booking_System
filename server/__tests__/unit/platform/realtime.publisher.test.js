jest.mock('@config/logger.config', () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
}));

const {
  configureRealtimePublisher,
  resetRealtimePublisher,
  publish,
  toUser,
  toHotel,
} = require('@platform/realtime/publisher');

describe('platform/realtime/publisher', () => {
  afterEach(() => {
    resetRealtimePublisher();
  });

  it('normalizes targets and forwards them to the configured transport', async () => {
    const transport = { name: 'test', publish: jest.fn().mockResolvedValue(undefined) };
    configureRealtimePublisher(transport);

    const result = await publish({
      targets: [
        { namespace: 'user', room: 'user_1' },
        { namespace: '/property', room: 'hotel_9' },
      ],
      event: 'notification:new',
      payload: { id: 'n1' },
      meta: { eventId: 'e1' },
    });

    expect(result).toEqual({ published: true, transport: 'test' });
    expect(transport.publish).toHaveBeenCalledWith({
      targets: [
        { namespace: '/user', room: 'user_1' },
        { namespace: '/property', room: 'hotel_9' },
      ],
      event: 'notification:new',
      payload: { id: 'n1' },
      meta: { eventId: 'e1' },
    });
  });

  it('reports not_configured instead of throwing', async () => {
    await expect(
      publish({ targets: [{ namespace: '/user', room: 'user_1' }], event: 'notification:new' })
    ).resolves.toMatchObject({ published: false, reason: 'not_configured' });
  });

  it('isolates transport failures', async () => {
    configureRealtimePublisher({
      name: 'test',
      publish: jest.fn().mockRejectedValue(new Error('redis down')),
    });

    await expect(
      publish({ targets: [{ namespace: '/user', room: 'user_1' }], event: 'notification:new' })
    ).resolves.toMatchObject({
      published: false,
      reason: 'transport_error',
      error: 'redis down',
    });
  });

  it('builds user and hotel rooms', async () => {
    const transport = { name: 'test', publish: jest.fn().mockResolvedValue(undefined) };
    configureRealtimePublisher(transport);

    await toUser(7, 'hold:expired', { holdId: 'h1' });
    await toHotel(9, 'booking:new', { bookingId: 'b1' });

    expect(transport.publish).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        targets: [{ namespace: '/user', room: 'user_7' }],
        event: 'hold:expired',
      })
    );
    expect(transport.publish).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        targets: [{ namespace: '/property', room: 'hotel_9' }],
        event: 'booking:new',
      })
    );
  });

  it('does not call the transport without targets', async () => {
    const transport = { name: 'test', publish: jest.fn() };
    configureRealtimePublisher(transport);

    await expect(publish({ targets: [], event: 'notification:new' })).resolves.toMatchObject({
      published: false,
      reason: 'no_targets',
    });
    expect(transport.publish).not.toHaveBeenCalled();
  });

  it('rejects an unknown namespace instead of letting io.of create one', async () => {
    const transport = { name: 'test', publish: jest.fn() };
    configureRealtimePublisher(transport);

    await expect(
      publish({ targets: [{ namespace: '/typo', room: 'room_1' }], event: 'notification:new' })
    ).resolves.toMatchObject({ published: false, reason: 'invalid_namespace' });
    expect(transport.publish).not.toHaveBeenCalled();
  });
});
