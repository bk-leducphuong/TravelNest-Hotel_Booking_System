/**
 * Event topic catalog.
 *
 * Three groups, by delivery:
 *   - INTEGRATION_EVENTS: cross-process events delivered by a transport adapter.
 *     The value IS the NATS subject; the Go services depend on these exact
 *     strings, so treat them as a stable wire contract.
 *   - INBOUND_EVENTS: subjects we consume from another service.
 *   - HOLD_EVENTS: socket-fanout events delivered by the redis-hold transport.
 *
 * In-process domain events live in `DOMAIN_EVENTS` (index.js) and are never
 * routed to a transport.
 */
const INTEGRATION_EVENTS = {
  SEARCH_PERFORMED: 'analytics.search.performed.v1',
  HOTEL_VIEWED: 'analytics.hotel.viewed.v1',
  LOCATION_PERMISSION: 'analytics.location.permission.v1',
  DIRECTIONS_CLICKED: 'analytics.directions.clicked.v1',
};

/** Fast lookup for the NATS adapter deciding whether it owns a topic. */
const INBOUND_EVENTS = {
  REALTIME_DISPATCH: 'notification.realtime.dispatch.v1',
};

const INTEGRATION_TOPICS = new Set([
  ...Object.values(INTEGRATION_EVENTS),
  // The API consumes this inbound; the worker publishes it. Both processes need
  // the adapter to own the subject so a publish can be acknowledged.
  ...Object.values(INBOUND_EVENTS),
]);

const HOLD_EVENTS = {
  HOLD_EXPIRED: 'hold.expired',
};

module.exports = { INTEGRATION_EVENTS, INTEGRATION_TOPICS, INBOUND_EVENTS, HOLD_EVENTS };
