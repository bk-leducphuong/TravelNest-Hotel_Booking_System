const analyticsModule = require('@modules/analytics');

const GEO_PRECISION = 3;

function roundCoordinate(value) {
  if (value === null || value === undefined || value === '') return null;
  const numberValue = Number(value);
  if (!Number.isFinite(numberValue)) return null;
  const factor = 10 ** GEO_PRECISION;
  return Math.round(numberValue * factor) / factor;
}

/**
 * Record a search-performed event through the analytics module.
 *
 * Called both by the hotel GET controller and the explicit POST /search/log
 * endpoint, as a fire-and-forget side effect. Coordinates are rounded before
 * leaving the module and the payload contains no raw user IP address. The
 * analytics module owns the idempotent insert; errors never affect the search
 * response.
 */
async function saveSearchLog(searchData, userId = null, metadata = {}) {
  return analyticsModule.recordSearchLog({
    searchData: {
      ...searchData,
      latitude: roundCoordinate(searchData.latitude),
      longitude: roundCoordinate(searchData.longitude),
    },
    userId,
    correlationId: metadata?.correlationId || null,
  });
}

module.exports = { saveSearchLog };
