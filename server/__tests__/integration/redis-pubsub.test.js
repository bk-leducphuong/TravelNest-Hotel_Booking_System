const transport = require('@platform/events/transports/redis-pubsub');
const { INBOUND_EVENTS } = require('@platform/events');

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

describe('redis pub/sub transport (live Redis)', () => {
  it('delivers a realtime dispatch to a subscriber', async () => {
    let received = null;
    const subscriber = await transport.subscribe(INBOUND_EVENTS.REALTIME_DISPATCH, (envelope) => {
      received = envelope;
    });

    try {
      const envelope = {
        eventId: `itest-${Date.now()}`,
        payload: { notification: { id: 'n1' }, targets: [] },
      };

      const result = await transport.publish(INBOUND_EVENTS.REALTIME_DISPATCH, envelope);
      expect(result).toEqual({ eventId: envelope.eventId, transport: 'redis-pubsub' });

      for (let attempt = 0; attempt < 100 && !received; attempt += 1) {
        await wait(20);
      }

      expect(received).toMatchObject({ eventId: envelope.eventId });
    } finally {
      if (subscriber) {
        await subscriber.quit();
      }
    }
  }, 15000);

  it('claims only the fanout topics', () => {
    expect(transport.handles(INBOUND_EVENTS.REALTIME_DISPATCH)).toBe(true);
    expect(transport.handles('hold.expired')).toBe(true);
    expect(transport.handles('analytics.search.performed.v1')).toBe(false);
  });
});
