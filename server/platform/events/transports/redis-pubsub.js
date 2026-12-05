const redisClient = require('@config/redis.config');
const logger = require('@config/logger.config');

const { HOLD_EVENTS, INBOUND_EVENTS } = require('../topics');

const CHANNELS = {
  [HOLD_EVENTS.HOLD_EXPIRED]: 'hold-events',
  [INBOUND_EVENTS.REALTIME_DISPATCH]: 'notification-realtime',
};

const subscribers = new Map();
const pendingSubscriptions = new Set();

/**
 * Redis pub/sub transport adapter for socket-fanout events.
 *
 * Implements the same transport contract as other adapters (`handles` /
 * `publish`, plus an inbound `subscribe`). Redis is already a required
 * dependency, so realtime hints use the same fire-and-forget pattern as hold
 * expiry: the worker publishes, the API subscribes and forwards to Socket.IO.
 * A missed hint is recovered by the client refetching after reconnect; the
 * notification inbox in MySQL remains authoritative.
 */
const redisPubsubTransport = {
  name: 'redis-pubsub',

  handles(topic) {
    return Object.prototype.hasOwnProperty.call(CHANNELS, topic);
  },

  channelFor(topic) {
    return CHANNELS[topic] || null;
  },

  async ensureConnected() {
    if (!redisClient.isOpen) {
      await redisClient.connect();
    }
  },

  async publish(topic, envelope) {
    const channel = this.channelFor(topic);
    if (!channel) return null;

    try {
      await this.ensureConnected();
      await redisClient.publish(channel, JSON.stringify(envelope));
      return { eventId: envelope.eventId, transport: this.name };
    } catch (error) {
      logger.error({ error: error.message, topic, channel }, 'Failed to publish realtime event');
      return null;
    }
  },

  async subscribe(topic, handler) {
    const channel = this.channelFor(topic);
    if (!channel) {
      return null;
    }

    if (subscribers.has(topic)) {
      return subscribers.get(topic);
    }

    const retryLater = () => this.retrySubscription(topic, handler);

    try {
      await this.ensureConnected();
    } catch (error) {
      logger.warn(
        { error: error.message, channel },
        'Redis unavailable; will retry pub/sub subscription when ready'
      );
      retryLater();
      return null;
    }

    let subscriber;
    try {
      subscriber = redisClient.duplicate();
      subscriber.on('error', (error) => {
        logger.error({ error: error.message, channel }, 'Redis pub/sub subscriber error');
      });

      await subscriber.connect();
      await subscriber.subscribe(channel, (message) => {
        try {
          handler(JSON.parse(message));
        } catch (error) {
          logger.error({ error: error.message, channel }, 'Failed to handle realtime event');
        }
      });

      subscribers.set(topic, subscriber);
      pendingSubscriptions.delete(topic);
      logger.info({ channel }, 'Redis pub/sub subscriber started');
      return subscriber;
    } catch (error) {
      if (subscriber) {
        await subscriber.quit().catch(() => {});
      }
      logger.error(
        { error: error.message, channel },
        'Failed to start Redis pub/sub subscriber; retrying'
      );
      retryLater();
      return null;
    }
  },

  retrySubscription(topic, handler) {
    if (pendingSubscriptions.has(topic)) return;
    pendingSubscriptions.add(topic);

    const retry = () => {
      pendingSubscriptions.delete(topic);
      this.subscribe(topic, handler).catch((error) => {
        logger.error({ error: error.message, topic }, 'Redis pub/sub retry failed');
      });
    };

    if (redisClient.isReady) {
      const timer = setTimeout(retry, 1000);
      if (typeof timer.unref === 'function') timer.unref();
      return;
    }

    redisClient.once('ready', retry);
  },
};

module.exports = redisPubsubTransport;
module.exports.CHANNELS = CHANNELS;
