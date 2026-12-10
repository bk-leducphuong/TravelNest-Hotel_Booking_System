require('../../../register-aliases');

const mockStripeFactory = jest.fn(() => ({ tag: 'stripe-client' }));
jest.mock(
  'stripe',
  () =>
    (...args) =>
      mockStripeFactory(...args)
);
jest.mock('@config/logger.config', () => ({
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
}));

const MANAGED = [
  'STRIPE_SECRET_KEY',
  'STRIPE_API_BASE',
  'STRIPE_SIMULATOR_ALLOW',
  'STRIPE_WEBHOOK_SECRET',
  'NODE_ENV',
];

function load() {
  jest.resetModules();
  return require('../../../config/stripe.config');
}

describe('stripe.config provider seam', () => {
  const original = Object.fromEntries(MANAGED.map((name) => [name, process.env[name]]));

  beforeEach(() => {
    mockStripeFactory.mockClear();
    for (const name of MANAGED) delete process.env[name];
  });

  afterEach(() => {
    for (const name of MANAGED) {
      if (original[name] === undefined) delete process.env[name];
      else process.env[name] = original[name];
    }
  });

  it('stays disabled without a key and without a simulator', () => {
    expect(load()).toEqual({});
  });

  it('uses the real SDK defaults when only a secret key is set', () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test_real';
    const config = load();

    expect(config.providerMode).toBe('stripe');
    expect(config.apiBase).toBe(null);
    expect(mockStripeFactory).toHaveBeenCalledWith(
      'sk_test_real',
      expect.objectContaining({ maxNetworkRetries: 2 })
    );
  });

  it('refuses simulator mode without the explicit lab opt-in', () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test_sim';
    process.env.STRIPE_API_BASE = 'http://127.0.0.1:4242';

    expect(() => load()).toThrow(/STRIPE_SIMULATOR_ALLOW/);
  });

  it('refuses simulator mode in production even when opted in', () => {
    process.env.NODE_ENV = 'production';
    process.env.STRIPE_SECRET_KEY = 'sk_test_sim';
    process.env.STRIPE_API_BASE = 'http://127.0.0.1:4242';
    process.env.STRIPE_SIMULATOR_ALLOW = '1';

    expect(() => load()).toThrow(/production/);
  });

  it('points the same SDK at the simulator with retries disabled', () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test_sim';
    process.env.STRIPE_API_BASE = 'http://127.0.0.1:4242';
    process.env.STRIPE_SIMULATOR_ALLOW = '1';

    const config = load();

    expect(config.providerMode).toBe('simulator');
    expect(config.apiBase).toBe('http://127.0.0.1:4242');
    expect(mockStripeFactory).toHaveBeenCalledWith(
      'sk_test_sim',
      expect.objectContaining({
        host: '127.0.0.1',
        port: 4242,
        protocol: 'http',
        maxNetworkRetries: 0,
      })
    );
  });

  it('rejects a base URL with a path instead of guessing an API prefix', () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test_sim';
    process.env.STRIPE_API_BASE = 'http://127.0.0.1:4242/stripe';
    process.env.STRIPE_SIMULATOR_ALLOW = '1';

    expect(() => load()).toThrow(/path/);
  });
});
