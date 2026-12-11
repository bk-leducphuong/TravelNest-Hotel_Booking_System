const { Emitter } = require('@socket.io/redis-emitter');

const { REDIS_KEY, PUBLISH_TIMEOUT_MS } = require('../config');

/**
 * The official Redis emitter calls `client.publish()` without awaiting it and
 * always returns `true`. That hides Redis failures and can leave a rejected
 * promise unhandled. Track every publish so `flush()` can surface an error to
 * the delivery job, which will then retry instead of marking the row as sent.
 */
function createTrackedPublishClient(client) {
  const pending = new Set();
  const errors = [];

  function publish(channel, message) {
    let promise;
    try {
      promise = Promise.resolve(client.publish(channel, message));
    } catch (error) {
      errors.push(error);
      return Promise.resolve(0);
    }

    const guarded = promise
      .catch((error) => {
        errors.push(error);
        return 0;
      })
      .finally(() => {
        pending.delete(guarded);
      });

    pending.add(guarded);
    return guarded;
  }

  async function flush() {
    if (pending.size) {
      let timer;
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`Realtime publish timed out after ${PUBLISH_TIMEOUT_MS}ms`));
        }, PUBLISH_TIMEOUT_MS);

        if (typeof timer.unref === 'function') {
          timer.unref();
        }
      });

      try {
        while (pending.size) {
          await Promise.race([Promise.all([...pending]), timeout]);
        }
      } finally {
        clearTimeout(timer);
      }
    }

    if (errors.length) {
      const [error] = errors.splice(0);
      throw error;
    }
  }

  return { publish, flush };
}

/**
 * Worker-process realtime transport.
 *
 * The emitter publishes directly on the SDK's Redis channels; the API pods'
 * Redis adapters deliver the packet to their local sockets. The Redis client is
 * shared with the rest of the worker process (it is publish-only, so it never
 * enters subscriber mode).
 */
function createRedisEmitterTransport({ redisClient, key = REDIS_KEY } = {}) {
  if (!redisClient || typeof redisClient.publish !== 'function') {
    throw new Error('createRedisEmitterTransport requires a Redis client');
  }

  const tracked = createTrackedPublishClient(redisClient);
  const emitter = new Emitter(tracked, { key });

  return {
    name: 'redis-emitter',
    async publish({ targets, event, payload }) {
      if (redisClient.isReady === false) {
        throw new Error('Redis is not ready for realtime publish');
      }

      for (const target of targets) {
        const namespace = emitter.of(target.namespace);
        if (target.room) {
          namespace.to(target.room).emit(event, payload);
        } else {
          namespace.emit(event, payload);
        }
      }

      await tracked.flush();
    },
  };
}

module.exports = { createRedisEmitterTransport, createTrackedPublishClient };
