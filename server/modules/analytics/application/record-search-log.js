const { v4: uuidv4 } = require('uuid');

const logger = require('@config/logger.config');

const mapper = require('./analytics-event.mapper');
const { insertSearchLog } = require('../infrastructure/analytics-ingestion.repository');

/**
 * Record one search-performed analytic event.
 *
 * Analytics owns the event id/time mapping and the idempotent insert. Callers
 * pass the already-rounded search fields; failures are logged and swallowed so
 * telemetry can never fail the search response.
 */
async function recordSearchLog({ searchData = {}, userId = null, correlationId = null } = {}) {
  try {
    const eventId = uuidv4();
    const occurredAt = new Date();
    const radius = Number(searchData.radius);

    await insertSearchLog(
      mapper.search({
        eventId,
        occurredAt,
        userId,
        destinationId: searchData.destinationId || null,
        destinationType: searchData.destinationType || searchData.destination_type || '',
        latitude: searchData.latitude,
        longitude: searchData.longitude,
        radius: Number.isFinite(radius) && radius > 0 ? radius : null,
        checkInDate: searchData.checkIn ?? searchData.checkInDate,
        checkOutDate: searchData.checkOut ?? searchData.checkOutDate,
        adults: searchData.adults,
        children: searchData.children || 0,
        rooms: searchData.rooms || 1,
      })
    );

    return { eventId };
  } catch (error) {
    logger.error({ error: error.message, correlationId }, 'Failed to write search log:');
    return null;
  }
}

module.exports = { recordSearchLog };
