/**
 * Shared configuration for realtime delivery.
 *
 * The API's Socket.IO Redis adapter and the worker's Redis emitter must publish
 * to the same Redis key prefix, otherwise the two processes cannot see each
 * other's packets.
 */
const REDIS_KEY = process.env.REALTIME_REDIS_KEY || 'travelnest:socket.io';

/**
 * Upper bound for a single realtime publish. Realtime delivery is best-effort;
 * a delivery job should retry rather than hold a database row open when Redis
 * is unreachable.
 */
const PUBLISH_TIMEOUT_MS = parseInt(process.env.REALTIME_PUBLISH_TIMEOUT_MS || '2000', 10);

module.exports = { REDIS_KEY, PUBLISH_TIMEOUT_MS };
