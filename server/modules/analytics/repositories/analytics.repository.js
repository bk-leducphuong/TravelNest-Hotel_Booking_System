const { QueryTypes } = require('sequelize');

const sequelize = require('@platform/database/connection');

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Analytics read repository.
 *
 * Owns the SELECTs that used to live in the Go analytics service. The SQL is a
 * direct port (same groupings, ordering and UTC day boundaries); the Go service
 * performed DML only, so these tables are now read and written by this module.
 */

function clamp(value, fallback, min, max) {
  const parsed = Number.parseInt(value, 10);
  const safe = Number.isFinite(parsed) && parsed !== 0 ? parsed : fallback;
  return Math.min(Math.max(safe, min), max);
}

function startOfDayUtc(date = new Date()) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

/** `YYYY-MM-DD HH:mm:ss` in UTC; MySQL DATETIME has no timezone. */
function toSqlDateTime(date) {
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

/** `YYYY-MM-DD` in UTC; used against DATE columns. */
function toSqlDate(date) {
  return date.toISOString().slice(0, 10);
}

function toNumber(value) {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? numberValue : 0;
}

function toIsoOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

async function getTrendingHotels({ limit = 10, days = 2 } = {}) {
  const safeLimit = clamp(limit, 10, 1, 100);
  const safeDays = clamp(days, 2, 1, 365);
  const since = new Date(startOfDayUtc().getTime() - (safeDays - 1) * DAY_MS);

  const rows = await sequelize.query(
    `SELECT hotel_id AS hotelId, COUNT(*) AS views
       FROM analytics_hotel_view_events
      WHERE viewed_at >= :since
      GROUP BY hotel_id
      ORDER BY views DESC
      LIMIT :limit`,
    {
      replacements: { since: toSqlDateTime(since), limit: safeLimit },
      type: QueryTypes.SELECT,
    }
  );

  return rows.map((row) => ({
    hotelId: row.hotelId,
    views: toNumber(row.views),
  }));
}

async function getTrendingDestinations({ limit = 5, days = 30 } = {}) {
  const safeLimit = clamp(limit, 5, 1, 100);
  const safeDays = clamp(days, 30, 1, 365);
  const since = new Date(startOfDayUtc().getTime() - (safeDays - 1) * DAY_MS);

  const rows = await sequelize.query(
    `SELECT destination_id AS destinationId,
            destination_type AS destinationType,
            COUNT(*) AS searchCount,
            COUNT(DISTINCT user_id) AS uniqueUsers
       FROM analytics_search_logs
      WHERE is_deleted = 0
        AND destination_id IS NOT NULL
        AND search_time >= :since
      GROUP BY destination_id, destination_type
      ORDER BY searchCount DESC
      LIMIT :limit`,
    {
      replacements: { since: toSqlDateTime(since), limit: safeLimit },
      type: QueryTypes.SELECT,
    }
  );

  return rows.map((row) => ({
    destinationId: row.destinationId || '',
    destinationType: row.destinationType || '',
    searchCount: toNumber(row.searchCount),
    uniqueUsers: toNumber(row.uniqueUsers),
  }));
}

async function getSearchDemand({ nextDays = 90, limit = 50 } = {}) {
  const safeNextDays = clamp(nextDays, 90, 1, 365);
  const safeLimit = clamp(limit, 50, 1, 500);
  const start = startOfDayUtc();
  const end = new Date(start.getTime() + safeNextDays * DAY_MS);

  const rows = await sequelize.query(
    `SELECT DATE_FORMAT(check_in_date, '%Y-%m-%d') AS checkInDate,
            destination_id AS destinationId,
            destination_type AS destinationType,
            COUNT(*) AS searchCount,
            AVG(nights) AS avgNights,
            AVG(adults + children) AS avgGuests
       FROM analytics_search_logs
      WHERE is_deleted = 0
        AND check_in_date >= :start
        AND check_in_date <= :end
        AND destination_id IS NOT NULL
      GROUP BY DATE_FORMAT(check_in_date, '%Y-%m-%d'), destination_id, destination_type
      ORDER BY searchCount DESC
      LIMIT :limit`,
    {
      replacements: { start: toSqlDate(start), end: toSqlDate(end), limit: safeLimit },
      type: QueryTypes.SELECT,
    }
  );

  return rows.map((row) => ({
    checkInDate: row.checkInDate || '',
    destinationId: row.destinationId || '',
    destinationType: row.destinationType || '',
    searchCount: toNumber(row.searchCount),
    avgNights: toNumber(row.avgNights),
    avgGuests: toNumber(row.avgGuests),
  }));
}

/**
 * Aggregate summary for one user. Returns null when the user has no searches;
 * the service turns that into the zero-shape response the API has always sent.
 */
async function getUserSearchSummary(userId) {
  const [totals] = await sequelize.query(
    `SELECT COUNT(*) AS totalSearches,
            MIN(search_time) AS firstSearchTime,
            MAX(search_time) AS lastSearchTime
       FROM analytics_search_logs
      WHERE user_id = :userId AND is_deleted = 0`,
    { replacements: { userId }, type: QueryTypes.SELECT }
  );

  const totalSearches = toNumber(totals?.totalSearches);
  if (totalSearches === 0) {
    return null;
  }

  const rows = await sequelize.query(
    `SELECT DISTINCT destination_id AS destinationId
       FROM analytics_search_logs
      WHERE user_id = :userId AND is_deleted = 0 AND destination_id IS NOT NULL
      ORDER BY destination_id`,
    { replacements: { userId }, type: QueryTypes.SELECT }
  );

  const locationsVisited = rows.map((row) => row.destinationId);

  return {
    userId,
    totalSearches,
    locationsVisited,
    lastSearchTime: toIsoOrNull(totals.lastSearchTime),
    firstSearchTime: toIsoOrNull(totals.firstSearchTime),
    uniqueLocations: locationsVisited.length,
  };
}

async function getUserSearches(userId, { limit = 10 } = {}) {
  const safeLimit = clamp(limit, 10, 1, 100);

  const rows = await sequelize.query(
    `SELECT search_id AS searchId,
            check_in_date AS checkInDate,
            check_out_date AS checkOutDate,
            adults,
            children,
            rooms,
            search_time AS searchTime
       FROM analytics_search_logs
      WHERE user_id = :userId AND is_deleted = 0
      ORDER BY search_time DESC
      LIMIT :limit`,
    {
      replacements: { userId, limit: safeLimit },
      type: QueryTypes.SELECT,
    }
  );

  return rows.map((row) => ({
    searchId: row.searchId,
    checkInDate: toIsoOrNull(row.checkInDate),
    checkOutDate: toIsoOrNull(row.checkOutDate),
    adults: toNumber(row.adults),
    children: toNumber(row.children),
    rooms: toNumber(row.rooms),
    searchTime: toIsoOrNull(row.searchTime),
  }));
}

module.exports = {
  getSearchDemand,
  getTrendingDestinations,
  getTrendingHotels,
  getUserSearches,
  getUserSearchSummary,
  // Exported for tests.
  clamp,
  startOfDayUtc,
  toSqlDate,
  toSqlDateTime,
};
