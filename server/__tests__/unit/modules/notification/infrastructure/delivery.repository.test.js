jest.mock('@platform/database', () => ({
  sequelize: { literal: jest.fn(), transaction: jest.fn() },
  notification_deliveries: {},
}));

const {
  BASE_RETRY_MS,
  MAX_RETRY_MS,
  backoffDelay,
  sanitizeError,
} = require('@modules/notification/infrastructure/delivery.repository');

describe('notification/infrastructure/delivery.repository', () => {
  it('backs off exponentially', () => {
    expect(backoffDelay(1, () => 1)).toBe(BASE_RETRY_MS);
    expect(backoffDelay(2, () => 1)).toBe(BASE_RETRY_MS * 2);
    expect(backoffDelay(3, () => 1)).toBe(BASE_RETRY_MS * 4);
  });

  it('caps the delay and applies jitter', () => {
    expect(backoffDelay(20, () => 1)).toBe(MAX_RETRY_MS);
    expect(backoffDelay(20, () => 0)).toBe(Math.round(MAX_RETRY_MS * 0.5));
  });

  it('sanitizes and bounds stored errors', () => {
    expect(sanitizeError(new Error('smtp refused'))).toBe('smtp refused');
    expect(sanitizeError(null)).toBeNull();
    expect(sanitizeError('x'.repeat(3000))).toHaveLength(2000);
  });
});
