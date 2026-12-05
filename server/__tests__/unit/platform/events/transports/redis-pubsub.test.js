jest.mock('@config/redis.config', () => ({
  isOpen: true,
  isReady: true,
  connect: jest.fn(),
  publish: jest.fn(),
  duplicate: jest.fn(),
  once: jest.fn(),
}));

const redisClient = require('@config/redis.config');
const transport = require('@platform/events/transports/redis-pubsub');
const { HOLD_EVENTS, INBOUND_EVENTS } = require('@platform/events');

describe('platform/events/transports/redis-pubsub', () => {
  beforeEach(() => {
    redisClient.isOpen = true;
    redisClient.connect.mockResolvedValue(undefined);
    redisClient.publish.mockResolvedValue(1);
  });

  it('claims the hold and realtime topics only', () => {
    expect(transport.handles(HOLD_EVENTS.HOLD_EXPIRED)).toBe(true);
    expect(transport.handles(INBOUND_EVENTS.REALTIME_DISPATCH)).toBe(true);
    expect(transport.handles('notification.email.requested.v1')).toBe(false);
  });

  it('publishes hold events to the hold channel', async () => {
    const envelope = { eventId: 'e1', eventType: 'hold.expired', payload: { holdId: 'h1' } };

    const result = await transport.publish(HOLD_EVENTS.HOLD_EXPIRED, envelope);

    expect(redisClient.publish).toHaveBeenCalledWith('hold-events', JSON.stringify(envelope));
    expect(result).toEqual({ eventId: 'e1', transport: 'redis-pubsub' });
  });

  it('publishes realtime notifications to the notification channel', async () => {
    const envelope = { eventId: 'e2', payload: { notification: { id: 'n1' }, targets: [] } };

    await transport.publish(INBOUND_EVENTS.REALTIME_DISPATCH, envelope);

    expect(redisClient.publish).toHaveBeenCalledWith(
      'notification-realtime',
      JSON.stringify(envelope)
    );
  });

  it('returns null when Redis is unavailable', async () => {
    redisClient.publish.mockRejectedValueOnce(new Error('down'));

    await expect(
      transport.publish(HOLD_EVENTS.HOLD_EXPIRED, { eventId: 'e3' })
    ).resolves.toBeNull();
  });

  it('retries the subscription when Redis is not ready at boot', async () => {
    redisClient.isOpen = false;
    redisClient.isReady = false;
    redisClient.connect.mockRejectedValueOnce(new Error('down'));

    await expect(transport.subscribe(HOLD_EVENTS.HOLD_EXPIRED, jest.fn())).resolves.toBeNull();
    expect(redisClient.once).toHaveBeenCalledWith('ready', expect.any(Function));
  });
});
