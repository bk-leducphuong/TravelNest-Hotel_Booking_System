const logger = require('@config/logger.config');
const { NAMESPACES, rooms, normalizeNamespace, isKnownNamespace } = require('./targets');

/**
 * Transport-agnostic realtime publisher.
 *
 * The API process configures the Socket.IO transport (which uses the Redis
 * adapter to reach every API pod). The worker process configures the Redis
 * emitter transport (which publishes on the same channels without hosting a
 * Socket.IO server).
 *
 * This module intentionally does not import `@platform/realtime` (the Socket.IO
 * server) so worker code can publish without loading socket.io or any namespace
 * handlers.
 */

let transport = null;
let warnedMissingTransport = false;

function configureRealtimePublisher(nextTransport) {
  if (
    !nextTransport ||
    typeof nextTransport.name !== 'string' ||
    typeof nextTransport.publish !== 'function'
  ) {
    throw new Error('configureRealtimePublisher requires a { name, publish } transport');
  }

  transport = nextTransport;
  warnedMissingTransport = false;
  logger.info({ transport: nextTransport.name }, 'Realtime publisher configured');
}

function getRealtimePublisherTransport() {
  return transport;
}

/** Testing helper. */
function resetRealtimePublisher() {
  transport = null;
  warnedMissingTransport = false;
}

function normalizeTargets(targets) {
  const list = Array.isArray(targets) ? targets : [targets];

  return list
    .filter(Boolean)
    .map((target) => ({
      namespace: normalizeNamespace(target.namespace),
      room: target.room === undefined || target.room === null ? null : String(target.room),
    }))
    .filter((target) => target.room !== '');
}

/**
 * Publish one realtime command to one or more namespace/room targets.
 *
 * Exactly one process must call this per realtime event. The publisher never
 * throws: callers that need an acceptance boundary (notification delivery) can
 * inspect `published`.
 */
async function publish({ targets, event, payload, meta } = {}) {
  if (!event || typeof event !== 'string') {
    return { published: false, reason: 'invalid_event' };
  }

  const normalizedTargets = normalizeTargets(targets);
  if (!normalizedTargets.length) {
    return { published: false, reason: 'no_targets' };
  }

  // `io.of(name)` creates a namespace on demand, which would silently create an
  // unauthenticated namespace if a caller passed a typo. Only the namespaces
  // bootstrapped by `server.js` are valid publish targets.
  const unknownNamespace = normalizedTargets.find((target) => !isKnownNamespace(target.namespace));
  if (unknownNamespace) {
    return {
      published: false,
      reason: 'invalid_namespace',
      namespace: unknownNamespace.namespace,
    };
  }

  if (!transport) {
    if (!warnedMissingTransport) {
      logger.warn('Realtime publisher is not configured; dropping realtime events');
      warnedMissingTransport = true;
    }
    return { published: false, reason: 'not_configured' };
  }

  try {
    await transport.publish({
      targets: normalizedTargets,
      event,
      payload,
      meta,
    });
    return { published: true, transport: transport.name };
  } catch (error) {
    logger.error(
      { error: error.message, transport: transport.name, event },
      'Realtime publish failed'
    );
    return { published: false, reason: 'transport_error', error: error.message };
  }
}

function toUser(userId, event, payload, meta) {
  try {
    return publish({
      targets: [{ namespace: NAMESPACES.USER, room: rooms.user(userId) }],
      event,
      payload,
      meta,
    });
  } catch (error) {
    return Promise.resolve({ published: false, reason: 'invalid_target', error: error.message });
  }
}

function toHotel(hotelId, event, payload, meta) {
  try {
    return publish({
      targets: [{ namespace: NAMESPACES.PROPERTY, room: rooms.hotel(hotelId) }],
      event,
      payload,
      meta,
    });
  } catch (error) {
    return Promise.resolve({ published: false, reason: 'invalid_target', error: error.message });
  }
}

function toRoom(namespace, room, event, payload, meta) {
  return publish({ targets: [{ namespace, room }], event, payload, meta });
}

function toNamespace(namespace, event, payload, meta) {
  return publish({ targets: [{ namespace }], event, payload, meta });
}

module.exports = {
  configureRealtimePublisher,
  getRealtimePublisherTransport,
  resetRealtimePublisher,
  publish,
  toUser,
  toHotel,
  toRoom,
  toNamespace,
};
