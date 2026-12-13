/**
 * k6-side configuration: read the resolved environment, validate it, and abort
 * before any request when something required is missing.
 *
 * The values come from `lib/config/config.mjs` (via `scripts/run/resolve-experiment.mjs`),
 * not from this script, so defaults and precedence live in one place. This file
 * is deliberately thin: parse, coerce, assert.
 */

import exec from 'k6/execution';

function text(name, fallback = '') {
  const value = __ENV[name];
  return value === undefined || value === '' ? fallback : String(value);
}

function number(name, fallback) {
  const value = __ENV[name];
  if (value === undefined || value === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function bool(name) {
  return __ENV[name] === 'true' || __ENV[name] === '1';
}

function json(name, fallback) {
  const value = __ENV[name];
  if (!value) return fallback;
  try {
    return JSON.parse(value);
  } catch (error) {
    exec.test.abort(`invalid ${name}: ${error}`);
    return fallback;
  }
}

const baseUrl = text('BASE_URL', 'https://api.trestay.com').replace(/\/+$/, '');

export const cfg = {
  baseUrl,
  api: `${baseUrl}/api/v1`,

  runId: text('RUN_ID'),
  suite: text('SUITE', 'read'),
  profile: text('PROFILE', __ENV.SMOKE === 'true' ? 'smoke' : 'baseline'),
  target: text('TARGET'),

  city: text('CITY', 'Hanoi'),
  cities: text('CITIES', text('CITY', 'Hanoi'))
    .split(',')
    .map((city) => city.trim())
    .filter(Boolean),
  dataset: text('DATASET', 'fixed'),
  hotelLimit: number('HOTEL_LIMIT', 20),
  windows: json('WINDOWS', [
    { checkIn: text('CHECK_IN'), checkOut: text('CHECK_OUT') },
  ]),

  peakVus: number('PEAK_VUS', 12),
  holdDuration: text('HOLD_DURATION', '8m'),
  duration: text('DURATION', '10m'),
  rate: number('RATE', 0),
  peakRate: number('PEAK_RATE', 0),
  timeUnit: text('TIME_UNIT', '1s'),
  preAllocatedVUs: number('PREALLOCATED_VUS', 0),
  maxVUs: number('MAX_VUS', 0),
  minSamples: number('MIN_SAMPLES', 0),
  spike: {
    rampSeconds: number('SPIKE_RAMP_SECONDS', 60),
    peakSeconds: number('SPIKE_PEAK_SECONDS', 120),
    recoverySeconds: number('SPIKE_RECOVERY_SECONDS', 300),
  },

  allowWrites: bool('ALLOW_WRITES'),
  payNow: bool('PAY_NOW'),
  payConfirmTimeoutS: number('STRIPE_CONFIRM_TIMEOUT_S', 25),
  stripeKey: text('STRIPE_SECRET_KEY'),

  bypassToken: text('BYPASS_TOKEN'),
  authToken: text('AUTH_TOKEN'),

  windowStartDays: number('WINDOW_START_DAYS', 2),
  windowDays: number('WINDOW_DAYS', 28),

  hosts: json('HOSTS_JSON', {}),
  caseName: text('CASE'),
  fixture: json('FIXTURE_JSON', null),
  authTokens: json('AUTH_TOKENS_JSON', []),
  caseContext: json('CASE_CONTEXT_JSON', {}),
  replicas: number('REPLICAS', 5),
  expectedAccepted: number('EXPECTED_ACCEPTED', 0),

  resultDir: text('RESULT_DIR', `loadtest/results${text('RUN_ID') ? `/${text('RUN_ID')}` : ''}`).replace(
    /\/+$/,
    ''
  ),
};

/** Fail fast, and say exactly which flag/environment value fixes it. */
export function guard() {
  if (!cfg.baseUrl) {
    exec.test.abort('BASE_URL is empty. Resolve the run with scripts/run/resolve-experiment.mjs.');
  }
  if (!cfg.windows || cfg.windows.length === 0) {
    exec.test.abort('WINDOWS resolved empty; pass --check-in/--check-out or --dataset diverse.');
  }

  if (cfg.profile === 'capacity') {
    if (!cfg.rate || cfg.rate <= 0) {
      exec.test.abort('PROFILE=capacity needs RATE > 0 (run.sh --rate N).');
    }
    if (!cfg.duration) exec.test.abort('PROFILE=capacity needs DURATION.');
  }

  if (['soak', 'spike', 'recovery'].includes(cfg.profile)) {
    if (!cfg.rate || cfg.rate <= 0) {
      exec.test.abort(`PROFILE=${cfg.profile} needs RATE > 0 (run.sh --rate N).`);
    }
    if (!cfg.duration) exec.test.abort(`PROFILE=${cfg.profile} needs DURATION.`);
    if (cfg.profile === 'spike' && (!cfg.peakRate || cfg.peakRate < cfg.rate)) {
      exec.test.abort('PROFILE=spike needs PEAK_RATE >= RATE (run.sh --peak-rate N).');
    }
  }

  if (cfg.suite === 'funnel') {
    if (!cfg.allowWrites) {
      exec.test.abort(
        'Refusing to run: ALLOW_WRITES is not "true". The funnel suite creates real holds and bookings.'
      );
    }
    if (!cfg.authToken) {
      exec.test.abort(
        'Missing AUTH_TOKEN. The funnel flow needs an authenticated guest token; see loadtest/README.md.'
      );
    }
    if (cfg.payNow && !cfg.stripeKey) {
      exec.test.abort('PAY_NOW=true needs STRIPE_SECRET_KEY (test mode).');
    }
    if (cfg.payNow && !cfg.stripeKey.startsWith('sk_test_')) {
      exec.test.abort('Refusing PAY_NOW with a non-test Stripe key (expected sk_test_...).');
    }
  }

  if (cfg.suite === 'contention') {
    if (!cfg.allowWrites) {
      exec.test.abort('Refusing to run contention without ALLOW_WRITES=true.');
    }
    if (!cfg.fixture || !cfg.fixture.hotelId || !cfg.fixture.roomId) {
      exec.test.abort('Missing FIXTURE_JSON. Create one with scripts/fixtures/prepare-fixtures.sh.');
    }
    if (!Array.isArray(cfg.authTokens) || cfg.authTokens.length < 1) {
      exec.test.abort('Contention needs at least one AUTH_TOKENS_JSON identity.');
    }
    if (
      ['last-room', 'limited-stock', 'hold-expiry'].includes(cfg.caseName) &&
      cfg.authTokens.length < 2
    ) {
      exec.test.abort(`${cfg.caseName} needs one identity per competitor (at least two).`);
    }
    if (
      ['duplicate-booking', 'cancellation-retry', 'hold-expiry', 'duplicate-payment-event'].includes(
        cfg.caseName
      ) &&
      !cfg.caseContext?.holdId
    ) {
      exec.test.abort(`CASE_CONTEXT_JSON is missing the prepared hold for ${cfg.caseName}.`);
    }
    if (
      cfg.caseName === 'cancellation-retry' &&
      (!cfg.caseContext?.bookingId || !cfg.caseContext?.quoteId)
    ) {
      exec.test.abort('CASE_CONTEXT_JSON is missing the prepared booking/quote.');
    }
    if (
      cfg.caseName === 'duplicate-payment-event' &&
      (!cfg.caseContext?.eventJson || !cfg.caseContext?.signature)
    ) {
      exec.test.abort('CASE_CONTEXT_JSON is missing the signed payment event.');
    }
  }
}
