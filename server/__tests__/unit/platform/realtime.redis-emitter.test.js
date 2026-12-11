const {
  createRedisEmitterTransport,
  createTrackedPublishClient,
} = require('@platform/realtime/transports/redis-emitter');

function createClient({ isReady = true, publish } = {}) {
  return {
    isReady,
    publish: publish || jest.fn().mockResolvedValue(1),
  };
}

describe('platform/realtime/transports/redis-emitter', () => {
  it('publishes to the room-specific adapter channel', async () => {
    const client = createClient();
    const transport = createRedisEmitterTransport({
      redisClient: client,
      key: 'test:socket.io',
    });

    await transport.publish({
      targets: [{ namespace: '/user', room: 'user_7' }],
      event: 'notification:new',
      payload: { id: 'n1' },
    });

    expect(client.publish).toHaveBeenCalledTimes(1);
    const [channel, message] = client.publish.mock.calls[0];
    expect(channel).toBe('test:socket.io#/user#user_7#');
    expect(Buffer.isBuffer(message)).toBe(true);
  });

  it('surfaces a rejected Redis publish to the delivery job', async () => {
    const client = createClient({
      publish: jest.fn().mockRejectedValue(new Error('redis down')),
    });
    const transport = createRedisEmitterTransport({ redisClient: client });

    await expect(
      transport.publish({
        targets: [{ namespace: '/user', room: 'user_7' }],
        event: 'notification:new',
        payload: { id: 'n1' },
      })
    ).rejects.toThrow('redis down');
  });

  it('fails fast when Redis is not ready', async () => {
    const client = createClient({ isReady: false });
    const transport = createRedisEmitterTransport({ redisClient: client });

    await expect(
      transport.publish({
        targets: [{ namespace: '/user', room: 'user_7' }],
        event: 'notification:new',
      })
    ).rejects.toThrow('Redis is not ready');
    expect(client.publish).not.toHaveBeenCalled();
  });

  it('turns a rejected emitter publish into an error on flush rather than an unhandled rejection', async () => {
    const client = createClient({
      publish: jest.fn().mockRejectedValue(new Error('boom')),
    });
    const tracked = createTrackedPublishClient(client);

    tracked.publish('channel', 'message');

    await expect(tracked.flush()).rejects.toThrow('boom');
  });
});
