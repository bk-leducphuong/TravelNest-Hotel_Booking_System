const analyticsService = require('./services/analytics.service');
const hotelViewEvents = require('./services/hotel-view-event.service');
const { recordSearchLog } = require('./services/record-search-log');
const { stopIngestionBuffer } = require('./services/analytics-ingestion.buffer');
const locationEvents = require('./services/location-event.service');
const directionsEvents = require('./services/directions-event.service');
const analyticsRoutes = require('./analytics.routes');
const jobs = require('./jobs');

/**
 * Analytics module - public interface.
 *
 * `analytics` reads analytics tables in-process (trending, demand, per-user
 * searches); `hotelViewEvents` records deduplicated hotel views. The HTTP edge
 * is mounted by routes/index.js.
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
