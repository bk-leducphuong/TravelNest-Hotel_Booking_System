const logger = require('@config/logger.config');
const redisClient = require('@config/redis.config');

const analyticsRepository = require('../infrastructure/analytics.repository');

const { clamp } = analyticsRepository;

const DEFAULT_TRENDING_HOTELS_TTL_MS = 120000;
const DEFAULT_TRENDING_DESTINATIONS_TTL_MS = 300000;

function parseTtl(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function trendingHotelsKey(limit, days) {
  return `analytics:trending:hotels:limit=${limit}:days=${days}`;
}

function trendingDestinationsKey(limit, days) {
  return `analytics:trending:destinations:limit=${limit}:days=${days}`;
}

/**
 * Analytics read service.
 *
 * Replaces the HTTP client that called the Go analytics service. Trending
 * widgets stay cache-backed (same Redis keys and TTLs the Go service used) and
 * degrade to an empty list; demand/user reads go straight to MySQL and
 * propagate failures through the Express error middleware.
 */
class AnalyticsService {
  constructor({
    repository = analyticsRepository,
    cache = redisClient,
    hotelsTtlMs = parseTtl(
      process.env.ANALYTICS_TRENDING_HOTELS_TTL_MS,
      DEFAULT_TRENDING_HOTELS_TTL_MS
    ),
    destinationsTtlMs = parseTtl(
      process.env.ANALYTICS_TRENDING_DESTINATIONS_TTL_MS,
      DEFAULT_TRENDING_DESTINATIONS_TTL_MS
    ),
  } = {}) {
    this.repository = repository;
    this.cache = cache;
    this.hotelsTtlMs = hotelsTtlMs;
    this.destinationsTtlMs = destinationsTtlMs;
  }

  async readCache(key) {
    try {
      if (this.cache.isReady === false) return null;

      const raw = await this.cache.get(key);
      if (!raw) return null;

      const value = JSON.parse(raw);
      return Array.isArray(value) ? value : null;
    } catch (error) {
      logger.warn({ error: error.message, key }, 'Analytics cache read failed');
      return null;
    }
  }

  async writeCache(key, value, ttlMs) {
    try {
      if (this.cache.isReady === false) return;

      await this.cache.set(key, JSON.stringify(value), { PX: ttlMs });
    } catch (error) {
      logger.warn({ error: error.message, key }, 'Analytics cache write failed');
    }
  }

  async getTrendingHotels({ limit = 10, days = 2 } = {}) {
    const safeLimit = clamp(limit, 10, 1, 100);
    const safeDays = clamp(days, 2, 1, 365);
    const key = trendingHotelsKey(safeLimit, safeDays);
    const cached = await this.readCache(key);
    if (cached) return cached;

    try {
      const rows = await this.repository.getTrendingHotels({
        limit: safeLimit,
        days: safeDays,
      });
      await this.writeCache(key, rows, this.hotelsTtlMs);
      return rows;
    } catch (error) {
      logger.warn(
        { error: error.message, limit: safeLimit, days: safeDays },
        'Trending hotels read failed; serving empty list'
      );
      return [];
    }
  }

  async getTrendingDestinations({ limit = 5, days = 30 } = {}) {
    const safeLimit = clamp(limit, 5, 1, 100);
    const safeDays = clamp(days, 30, 1, 365);
    const key = trendingDestinationsKey(safeLimit, safeDays);
    const cached = await this.readCache(key);
    if (cached) return cached;

    try {
      const rows = await this.repository.getTrendingDestinations({
        limit: safeLimit,
        days: safeDays,
      });
      await this.writeCache(key, rows, this.destinationsTtlMs);
      return rows;
    } catch (error) {
      logger.warn(
        { error: error.message, limit: safeLimit, days: safeDays },
        'Trending destinations read failed; serving empty list'
      );
      return [];
    }
  }

  async getSearchDemand({ nextDays = 90, limit = 50 } = {}) {
    return this.repository.getSearchDemand({ nextDays, limit });
  }

  async getUserSearchSummary(userId) {
    const summary = await this.repository.getUserSearchSummary(userId);
    if (summary) return summary;

    return {
      userId,
      totalSearches: 0,
      locationsVisited: [],
      uniqueLocations: 0,
    };
  }

  async getUserSearches(userId, { limit = 10 } = {}) {
    return this.repository.getUserSearches(userId, { limit });
  }
}

module.exports = new AnalyticsService();
module.exports.AnalyticsService = AnalyticsService;
