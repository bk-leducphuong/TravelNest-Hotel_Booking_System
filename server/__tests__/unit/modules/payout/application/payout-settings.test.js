const settings = require('@modules/payout/application/payout-settings');

const MANAGED_KEYS = [
  'PAYOUT_AUTO_GENERATE',
  'PAYOUT_AUTO_PROCESS',
  'PAYOUT_GENERATION_INTERVAL_MS',
  'PAYOUT_PROCESSING_INTERVAL_MS',
  'PAYOUT_HOLD_DAYS',
  'PAYOUT_MIN_AMOUNT',
  'PAYOUT_STALE_MINUTES',
  'PAYOUT_BATCH_SIZE',
  'PAYOUT_RECOVERY_BATCH_SIZE',
  'PAYOUT_RETRY_BASE_MINUTES',
  'PAYOUT_RETRY_MAX_MINUTES',
  'PAYOUT_MAX_TRANSFER_ATTEMPTS',
];

describe('payout/application/payout-settings', () => {
  const original = {};

  beforeEach(() => {
    for (const key of MANAGED_KEYS) {
      original[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const key of MANAGED_KEYS) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
  });

  it('defaults to automation off and a 7-day hold', () => {
    expect(settings.isAutoGenerateEnabled()).toBe(false);
    expect(settings.isAutoProcessEnabled()).toBe(false);
    expect(settings.getHoldDays()).toBe(7);
    expect(settings.getMinimumPayoutAmount()).toBe(0);
  });

  it('parses the automation flags', () => {
    process.env.PAYOUT_AUTO_GENERATE = 'true';
    process.env.PAYOUT_AUTO_PROCESS = '1';

    expect(settings.isAutoGenerateEnabled()).toBe(true);
    expect(settings.isAutoProcessEnabled()).toBe(true);
  });

  it('computes the eligibility cutoff from the hold days', () => {
    process.env.PAYOUT_HOLD_DAYS = '3';
    const now = new Date('2026-05-10T12:00:00.000Z');

    expect(settings.getEligibilityCutoffDate(now).toISOString()).toBe('2026-05-07T12:00:00.000Z');
  });

  it('computes the stale-processing threshold from the stale minutes', () => {
    process.env.PAYOUT_STALE_MINUTES = '30';
    const now = new Date('2026-05-10T12:00:00.000Z');

    expect(settings.getStaleThresholdDate(now).toISOString()).toBe('2026-05-10T11:30:00.000Z');
  });

  it('ignores invalid numbers and enforces sane intervals', () => {
    process.env.PAYOUT_HOLD_DAYS = 'not-a-number';
    process.env.PAYOUT_GENERATION_INTERVAL_MS = '10';

    expect(settings.getHoldDays()).toBe(7);
    expect(settings.getGenerationIntervalMs()).toBe(60000);
  });

  it('computes exponential retry backoff capped at the max delay', () => {
    process.env.PAYOUT_RETRY_BASE_MINUTES = '5';
    process.env.PAYOUT_RETRY_MAX_MINUTES = '60';

    expect(settings.getRetryDelayMs(1)).toBe(5 * 60000);
    expect(settings.getRetryDelayMs(2)).toBe(10 * 60000);
    expect(settings.getRetryDelayMs(3)).toBe(20 * 60000);
    expect(settings.getRetryDelayMs(10)).toBe(60 * 60000);
  });

  it('defaults the retry budget and clamps a zero base delay', () => {
    process.env.PAYOUT_RETRY_BASE_MINUTES = '0';

    expect(settings.getRetryBaseDelayMs()).toBe(60000);
    expect(settings.getMaxTransferAttempts()).toBe(30);
  });
});
