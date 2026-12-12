jest.mock('@platform/redis', () => ({}));
const { createClient } = require('redis');
const { AnalyticsService } = require('@modules/analytics/services/analytics.service');

const key = 'analytics:trending:hotels:limit=93:days=364';
const options = { limit: 93, days: 364 };
let cache;
beforeAll(async () => {
  cache = createClient({
    socket: { host: process.env.REDIS_HOST, port: Number(process.env.REDIS_PORT) },
  });
  await cache.connect();
});
afterAll(async () => {
  if (cache?.isOpen) {
    await cache.del([key, `${key}:stale`, `${key}:refresh`]);
    await cache.quit();
  }
});

it('coordinates two API replicas with real Redis NX/TTL and releases the lease atomically', async () => {
  await cache.set(`${key}:stale`, JSON.stringify([{ hotelId: 'old' }]), { PX: 5000 });
  let finish;
  let started;
  const active = new Promise((resolve) => {
    started = resolve;
  });
  const repository = {
    getTrendingHotels: jest.fn(() => {
      started();
      return new Promise((resolve) => {
        finish = resolve;
      });
    }),
  };
  const first = new AnalyticsService({ cache, repository });
  const second = new AnalyticsService({ cache, repository });
  const refresh = first.getTrendingHotels(options);
  await active;
  expect(await cache.pTTL(`${key}:refresh`)).toBeGreaterThan(0);
  await expect(second.getTrendingHotels(options)).resolves.toEqual([{ hotelId: 'old' }]);
  expect(repository.getTrendingHotels).toHaveBeenCalledTimes(1);
  finish([{ hotelId: 'new' }]);
  await refresh;
  expect(await cache.get(`${key}:refresh`)).toBeNull();
  await expect(second.getTrendingHotels(options)).resolves.toEqual([{ hotelId: 'new' }]);
  expect(repository.getTrendingHotels).toHaveBeenCalledTimes(1);
});
