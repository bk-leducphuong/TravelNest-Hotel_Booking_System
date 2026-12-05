/**
 * Event topic catalog.
 *
 * Two groups, both delivered by the Redis pub/sub transport:
 *   - INBOUND_EVENTS: events the API consumes from the worker (realtime hints).
 *   - HOLD_EVENTS: socket-fanout events for hold expiry.
 *
 * In-process domain events live in `DOMAIN_EVENTS` (index.js) and are never
 * routed to a transport.
 */
const INBOUND_EVENTS = {
  REALTIME_DISPATCH: 'notification.realtime.dispatch.v1',
};

const HOLD_EVENTS = {
  HOLD_EXPIRED: 'hold.expired',
};

module.exports = { INBOUND_EVENTS, HOLD_EVENTS };
