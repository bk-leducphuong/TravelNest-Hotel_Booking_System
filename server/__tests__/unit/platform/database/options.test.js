require('../../../../register-aliases');

describe('config/database.options pool environment', () => {
  const MANAGED = [
    'DB_POOL_MAX',
    'DB_POOL_MIN',
    'DB_POOL_ACQUIRE_MS',
    'DB_POOL_IDLE_MS',
    'DB_POOL_EVICT_MS',
  ];

  afterEach(() => {
    for (const name of MANAGED) delete process.env[name];
    jest.resetModules();
  });

  it('uses the documented defaults when nothing is set', () => {
    const { DEFAULT_POOL, getPool } = require('../../../../platform/database/options');
    expect(getPool()).toEqual(DEFAULT_POOL);
  });

  it('lets an experiment override the pool size without a code change', () => {
    process.env.DB_POOL_MAX = '20';
    process.env.DB_POOL_ACQUIRE_MS = '5000';
    const { getPool } = require('../../../../platform/database/options');

    expect(getPool()).toMatchObject({ max: 20, acquire: 5000, min: 0 });
  });

  it('ignores invalid values instead of building a NaN-sized pool', () => {
    process.env.DB_POOL_MAX = 'ten';
    process.env.DB_POOL_MIN = '-1';
    const { DEFAULT_POOL, getPool } = require('../../../../platform/database/options');

    expect(getPool()).toMatchObject({ max: DEFAULT_POOL.max, min: DEFAULT_POOL.min });
  });

  it('keeps an explicit override ahead of the environment', () => {
    process.env.DB_POOL_MAX = '20';
    const { getPool } = require('../../../../platform/database/options');

    expect(getPool({ max: 5 }).max).toBe(5);
  });
});
