const analyticsService = require('./application/analytics.service');
const hotelViewEvents = require('./application/hotel-view-event.service');
const { recordSearchLog } = require('./application/record-search-log');
const { stopIngestionBuffer } = require('./application/analytics-ingestion.buffer');
const locationEvents = require('./application/location-event.service');
const directionsEvents = require('./application/directions-event.service');
const analyticsRoutes = require('./api/analytics.routes');
const jobs = require('./jobs');

/**
 * Analytics module - public interface.
 *
 * `analytics` reads analytics tables in-process (trending, demand, per-user
 * searches); `hotelViewEvents` records deduplicated hotel views. The HTTP edge
 * is mounted by routes/v1/index.js.
 */
module.exports = {
  // HTTP edge.
  analyticsRoutes,

  // Analytics read service (analytics.service.js).
  analytics: analyticsService,

  // Analytics ingestion (search events).
  recordSearchLog,
  // Flush the last buffered events on shutdown.
  stopIngestionBuffer,

  // Analytics retention worker queues.
  jobs,

  // Hotel view event recorder (hotel-view-event.service.js).
  hotelViewEvents,

  // Geolocation funnel event recorder (location-event.service.js).
  locationEvents,

  // Directions-click event recorder (directions-event.service.js).
  directionsEvents,
};
