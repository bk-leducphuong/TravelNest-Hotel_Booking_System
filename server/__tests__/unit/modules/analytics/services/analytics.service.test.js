jest.mock('@platform/logging', () => ({ warn: jest.fn(), error: jest.fn(), info: jest.fn() }));
jest.mock('@platform/redis', () => ({}));

const logger = require('@platform/logging');
const { AnalyticsService } = require('@modules/analytics/services/analytics.service');

function createCache(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    store,
    get: jest.fn(async (key) => (store.has(key) ? store.get(key) : null)),
    set: jest.fn(async (key, value, options) => {
      if (options?.NX && store.has(key)) return null;
      store.set(key, value);
      return 'OK';
    }),
    eval: jest.fn(async (_script, { keys, arguments: args }) => {
      if (store.get(keys[0]) !== args[0]) return 0;
      store.delete(keys[0]);
      return 1;
    }),
  };
}

function createRepository(overrides = {}) {
  return {
    getTrendingHotels: jest.fn().mockResolvedValue([{ hotelId: 'hotel-1', views: 5 }]),
    getTrendingDestinations: jest
      .fn()
      .mockResolvedValue([{ destinationId: 'city-1', searchCount: 2 }]),
    getSearchDemand: jest.fn().mockResolvedValue([{ searchCount: 1 }]),
    getUserSearchSummary: jest.fn().mockResolvedValue(null),
    getUserSearches: jest.fn().mockResolvedValue([{ searchId: 'search-1' }]),
    ...overrides,
  };
}

describe('analytics read service', () => {
  it('serves trending hotels from the Go-compatible Redis key', async () => {
    const cache = createCache({
      'analytics:trending:hotels:limit=10:days=2': JSON.stringify([
        { hotelId: 'hotel-1', views: 9 },
      ]),
    });
    const repository = createRepository();
    const service = new AnalyticsService({ repository, cache, hotelsTtlMs: 1000 });

    await expect(service.getTrendingHotels({ limit: 10, days: 2 })).resolves.toEqual([
      { hotelId: 'hotel-1', views: 9 },
    ]);
    expect(repository.getTrendingHotels).not.toHaveBeenCalled();
  });

  it('queries MySQL on a cache miss and populates the cache', async () => {
    const cache = createCache();
    const repository = createRepository();
    const service = new AnalyticsService({
      repository,
      cache,
      hotelsTtlMs: 120000,
      destinationsTtlMs: 300000,
    });

    await expect(service.getTrendingHotels({ limit: 10, days: 2 })).resolves.toEqual([
      { hotelId: 'hotel-1', views: 5 },
    ]);

    expect(repository.getTrendingHotels).toHaveBeenCalledWith({ limit: 10, days: 2 });
    expect(cache.set).toHaveBeenCalledWith(
      'analytics:trending:hotels:limit=10:days=2',
      JSON.stringify([{ hotelId: 'hotel-1', views: 5 }]),
      { PX: 120000 }
    );
  });

  it('falls back to an empty trending list when MySQL fails', async () => {
    const cache = createCache();
    const repository = createRepository({
      getTrendingDestinations: jest.fn().mockRejectedValue(new Error('db down')),
    });
    const service = new AnalyticsService({ repository, cache });

    await expect(service.getTrendingDestinations({ limit: 5, days: 30 })).resolves.toEqual([]);
    expect(logger.warn).toHaveBeenCalled();
  });

  it('ignores a malformed cache entry and reads MySQL', async () => {
    const cache = createCache({ 'analytics:trending:hotels:limit=10:days=2': 'not-json' });
    const repository = createRepository();
    const service = new AnalyticsService({ repository, cache });

    await expect(service.getTrendingHotels({ limit: 10, days: 2 })).resolves.toEqual([
      { hotelId: 'hotel-1', views: 5 },
    ]);
    expect(repository.getTrendingHotels).toHaveBeenCalled();
  });

  it('propagates demand and user search errors', async () => {
    const repository = createRepository({
      getSearchDemand: jest.fn().mockRejectedValue(new Error('db down')),
      getUserSearches: jest.fn().mockRejectedValue(new Error('db down')),
    });
    const service = new AnalyticsService({ repository, cache: createCache() });

    await expect(service.getSearchDemand({})).rejects.toThrow('db down');
    await expect(service.getUserSearches('user-1', {})).rejects.toThrow('db down');
  });

  it('returns the zero summary shape when the user has no searches', async () => {
    const service = new AnalyticsService({
      repository: createRepository(),
      cache: createCache(),
    });

    await expect(service.getUserSearchSummary('user-1')).resolves.toEqual({
      userId: 'user-1',
      totalSearches: 0,
      locationsVisited: [],
      uniqueLocations: 0,
    });
  });

  it('passes through an existing summary', async () => {
    const summary = {
      userId: 'user-1',
      totalSearches: 3,
      locationsVisited: ['city-1'],
      uniqueLocations: 1,
      firstSearchTime: '2026-01-01T00:00:00.000Z',
      lastSearchTime: '2026-01-02T00:00:00.000Z',
    };
    const service = new AnalyticsService({
      repository: createRepository({ getUserSearchSummary: jest.fn().mockResolvedValue(summary) }),
      cache: createCache(),
    });

    await expect(service.getUserSearchSummary('user-1')).resolves.toBe(summary);
  });
});

describe('trending refresh contention', () => {
  it('coalesces simultaneous misses within one process', async () => {
    let resolve;
    const query = new Promise((done) => {
      resolve = done;
    });
    const repository = createRepository({ getTrendingHotels: jest.fn(() => query) });
    const service = new AnalyticsService({ repository, cache: createCache() });
    const requests = Array.from({ length: 50 }, () => service.getTrendingHotels());
    resolve([{ hotelId: 'h1', views: 4 }]);
    const results = await Promise.all(requests);
    expect(repository.getTrendingHotels).toHaveBeenCalledTimes(1);
    expect(results.every((value) => value[0].hotelId === 'h1')).toBe(true);
  });

  it('uses one refresh across API replicas and serves stale data while another owns it', async () => {
    const key = 'analytics:trending:hotels:limit=10:days=2';
    const cache = createCache({ [`${key}:stale`]: JSON.stringify([{ hotelId: 'stale' }]) });
    let finish;
    let started;
    const active = new Promise((resolve) => {
      started = resolve;
    });
    const repository = createRepository({
      getTrendingHotels: jest.fn(() => {
        started();
        return new Promise((resolve) => {
          finish = resolve;
        });
      }),
    });
    const owner = new AnalyticsService({ repository, cache });
    const peer = new AnalyticsService({ repository, cache });
    const first = owner.getTrendingHotels();
    await active;
    await expect(peer.getTrendingHotels()).resolves.toEqual([{ hotelId: 'stale' }]);
    expect(repository.getTrendingHotels).toHaveBeenCalledTimes(1);
    finish([{ hotelId: 'new' }]);
    await first;
    await expect(peer.getTrendingHotels()).resolves.toEqual([{ hotelId: 'new' }]);
  });

  it('preserves stale data after a failed refresh and permits a later retry', async () => {
    const key = 'analytics:trending:hotels:limit=10:days=2';
    const cache = createCache({ [`${key}:stale`]: JSON.stringify([{ hotelId: 'old' }]) });
    const repository = createRepository({
      getTrendingHotels: jest
        .fn()
        .mockRejectedValueOnce(new Error('db busy'))
        .mockResolvedValueOnce([{ hotelId: 'new' }]),
    });
    const service = new AnalyticsService({ repository, cache });
    await expect(service.getTrendingHotels()).resolves.toEqual([{ hotelId: 'old' }]);
    expect(service.inFlight.size).toBe(0);
    await expect(service.getTrendingHotels()).resolves.toEqual([{ hotelId: 'new' }]);
  });

  it('does not release a lease that expired and was acquired by another process', async () => {
    const key = 'analytics:trending:hotels:limit=10:days=2';
    const cache = createCache();
    const repository = createRepository({
      getTrendingHotels: jest.fn(async () => {
        cache.store.set(`${key}:refresh`, 'new-owner');
        return [];
      }),
    });
    await new AnalyticsService({ repository, cache }).getTrendingHotels();
    expect(cache.store.get(`${key}:refresh`)).toBe('new-owner');
  });

  it('keeps requests coalesced when Redis is unavailable', async () => {
    const repository = createRepository();
    const service = new AnalyticsService({ repository, cache: { isReady: false } });
    await Promise.all(Array.from({ length: 20 }, () => service.getTrendingDestinations()));
    expect(repository.getTrendingDestinations).toHaveBeenCalledTimes(1);
  });
});
