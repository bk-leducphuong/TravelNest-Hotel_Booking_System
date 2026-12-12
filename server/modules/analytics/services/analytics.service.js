const { randomUUID } = require('node:crypto');

const logger = require('@platform/logging');
const redisClient = require('@platform/redis');

const analyticsRepository = require('../repositories/analytics.repository');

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
    this.inFlight = new Map();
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

  /** One refresh per key per process, and a Redis lease across API replicas. */
  cachedTrending(key, load, ttlMs) {
    if (this.inFlight.has(key)) return this.inFlight.get(key);
    const task = this.refreshTrending(key, load, ttlMs).finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, task);
    return task;
  }

  async refreshTrending(key, load, ttlMs) {
    const cached = await this.readCache(key);
    if (cached) return cached;
    const staleKey = `${key}:stale`;
    const lockKey = `${key}:refresh`;
    const owner = randomUUID();
    let leased = false;
    try {
      if (this.cache.isReady !== false) {
        try {
          leased = (await this.cache.set(lockKey, owner, { NX: true, PX: 60000 })) === 'OK';
          // Another replica refreshes this optional widget; never fan out to MySQL.
          if (!leased) return (await this.readCache(staleKey)) ?? [];
        } catch (error) {
          logger.warn({ key, error: error.message }, 'Analytics refresh lease unavailable');
          // Redis failure still permits at most one refresh per process/key.
        }
      }
      // A peer may have filled the cache while this process acquired the lease.
      const filled = await this.readCache(key);
      if (filled) return filled;
      const rows = await load();
      await this.writeCache(staleKey, rows, ttlMs * 2);
      await this.writeCache(key, rows, ttlMs);
      return rows;
    } catch (error) {
      logger.warn({ key, error: error.message }, 'Trending read failed; serving last cached list');
      return (await this.readCache(staleKey)) ?? [];
    } finally {
      if (leased) {
        try {
          await this.cache.eval(
            "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
            { keys: [lockKey], arguments: [owner] }
          );
        } catch (error) {
          logger.warn({ key, error: error.message }, 'Analytics refresh lease release failed');
        }
      }
    }
  }

  async getTrendingHotels({ limit = 10, days = 2 } = {}) {
    const safeLimit = clamp(limit, 10, 1, 100);
    const safeDays = clamp(days, 2, 1, 365);
    return this.cachedTrending(
      trendingHotelsKey(safeLimit, safeDays),
      () => this.repository.getTrendingHotels({ limit: safeLimit, days: safeDays }),
      this.hotelsTtlMs
    );
  }

  async getTrendingDestinations({ limit = 5, days = 30 } = {}) {
    const safeLimit = clamp(limit, 5, 1, 100);
    const safeDays = clamp(days, 30, 1, 365);
    return this.cachedTrending(
      trendingDestinationsKey(safeLimit, safeDays),
      () => this.repository.getTrendingDestinations({ limit: safeLimit, days: safeDays }),
      this.destinationsTtlMs
    );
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
