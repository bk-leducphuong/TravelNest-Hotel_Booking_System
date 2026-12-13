import assert from 'node:assert/strict';
import test from 'node:test';
import {
  parseArgs,
  parseEnvFile,
  probeTarget,
  resolveConfig,
  toK6Env,
} from '../lib/config/config.mjs';

const NOW = new Date('2026-12-01T00:00:00.000Z');
const LOADTEST_DIR = '/repo/loadtest';

function resolve({ argv = [], env = {}, fileEnv = {} } = {}) {
  return resolveConfig({ argv, env, fileEnv, now: NOW, loadtestDir: LOADTEST_DIR });
}

function codes(result) {
  return result.errors.map((error) => error.code);
}

test('precedence: flags beat environment, environment beats env file, file beats defaults', () => {
  const result = resolve({
    argv: ['--local', '--vus', '5'],
    env: { PEAK_VUS: '9' },
    fileEnv: { BASE_URL: 'http://from-file:3000' },
  });

  assert.equal(result.ok, true);
  assert.equal(result.config.load.vus, 5);
  // The env file is above the target default, so it supplies the URL.
  assert.equal(result.config.target.baseUrl, 'http://from-file:3000');
  assert.equal(result.config.target.name, 'local');
});

test('environment beats the env file', () => {
  const result = resolve({
    argv: ['--local'],
    env: { BASE_URL: 'http://from-env:3000' },
    fileEnv: { BASE_URL: 'http://from-file:3000' },
  });

  assert.equal(result.config.target.baseUrl, 'http://from-env:3000');
});

test('legacy default target is prod and keeps the production URLs', () => {
  const result = resolve({ argv: ['--read'] });
  assert.equal(result.config.target.name, 'prod');
  assert.equal(result.config.target.baseUrl, 'https://api.trestay.com');
  assert.equal(result.config.target.keycloakUrl, 'https://keycloak.trestay.com');
  assert.equal(result.config.secrets.productionFallback, true);
});

test('staging never falls back to production URLs', () => {
  const result = resolve({ argv: ['--target', 'staging', '--profile', 'capacity', '--rate', '5'] });
  assert.equal(result.ok, false);
  assert.deepEqual(codes(result).sort(), ['missing-base-url', 'missing-keycloak-url']);
});

test('a new experiment requires an explicit target', () => {
  const result = resolve({ argv: ['--profile', 'capacity', '--rate', '5'] });
  assert.equal(result.ok, false);
  assert.ok(codes(result).includes('target-required'));
});

test('a local target cannot point at production infrastructure', () => {
  const result = resolve({
    argv: ['--local'],
    env: { BASE_URL: 'https://api.trestay.com', KEYCLOAK_URL: 'https://keycloak.trestay.com' },
  });
  assert.equal(result.ok, false);
  assert.ok(codes(result).includes('target-url-mismatch'));
  assert.ok(codes(result).includes('target-identity-mismatch'));
});

test('a host alias keeps the ingress Host name and overrides DNS only', () => {
  const result = resolve({
    argv: ['--local', '--base-url', 'http://api.travelnest.local:8080'],
    env: { HOST_ALIAS_IP: '127.0.0.1' },
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.config.target.network, {
    hosts: { 'api.travelnest.local': '127.0.0.1' },
    resolve: 'api.travelnest.local:8080:127.0.0.1',
  });
  assert.equal(
    toK6Env(result.config).HOSTS_JSON,
    JSON.stringify({ 'api.travelnest.local': '127.0.0.1' })
  );

  const bad = resolve({ argv: ['--local'], env: { HOST_ALIAS_IP: 'not-an-ip' } });
  assert.ok(codes(bad).includes('invalid-host-alias'));

  const none = resolve({ argv: ['--local'] });
  assert.deepEqual(none.config.target.network, { hosts: {}, resolve: null });
});

test('duplicate target flags are rejected instead of silently picking one', () => {
  const result = resolve({ argv: ['--local', '--prod'] });
  assert.equal(result.ok, false);
  assert.ok(codes(result).includes('conflicting-targets'));
});

test('invalid durations, rates and VU counts are rejected', () => {
  const duration = resolve({ argv: ['--target', 'local', '--profile', 'capacity', '--rate', '5', '--duration', 'ten'] });
  assert.ok(codes(duration).includes('invalid-duration'));

  const rate = resolve({ argv: ['--target', 'local', '--profile', 'capacity', '--rate', '0'] });
  assert.ok(codes(rate).includes('invalid-rate'));

  const vus = resolve({ argv: ['--local', '--vus', '0'] });
  assert.ok(codes(vus).includes('invalid-number'));
});

test('capacity requires a rate and derives VU defaults from it', () => {
  const missing = resolve({ argv: ['--target', 'local', '--profile', 'capacity'] });
  assert.ok(codes(missing).includes('missing-rate'));

  const result = resolve({ argv: ['--target', 'local', '--profile', 'capacity', '--rate', '20'] });
  assert.equal(result.ok, true);
  assert.equal(result.config.load.rate, 20);
  assert.equal(result.config.load.preAllocatedVUs, 40);
  assert.equal(result.config.load.maxVUs, 80);
  assert.equal(result.config.load.duration, '10m');
  assert.equal(result.config.expectations.minSamples, 200);
});

test('production VU default for the legacy baseline is 12', () => {
  const result = resolve({ argv: ['--read'] });
  assert.equal(result.config.load.vus, 12);
  assert.equal(result.config.load.holdDuration, '8m');
  // 1m + 1m ramp, 8m hold, 30s ramp down.
  assert.equal(result.config.load.duration, '630s');
});

test('--duration never changes the baseline hold: it belongs to capacity and the funnel', () => {
  const result = resolve({ argv: ['--local', '--duration', '20m'] });
  assert.equal(result.config.load.holdDuration, '8m');

  const funnel = resolve({ argv: ['--funnel', '--duration', '5m'] });
  assert.equal(funnel.config.load.duration, '5m');
  assert.equal(funnel.config.suite.writes, true);
  assert.equal(funnel.config.expectations.minSamples, 50);
});

test('profiles are restricted to the suites that implement them', () => {
  const result = resolve({ argv: ['--funnel', '--profile', 'capacity', '--rate', '5', '--target', 'local'] });
  assert.ok(codes(result).includes('unsupported-profile'));
});

test('soak needs a rate and defaults to two hours', () => {
  const soak = resolve({ argv: ['--target', 'local', '--profile', 'soak', '--rate', '5'] });
  assert.equal(soak.ok, true);
  assert.equal(soak.config.load.duration, '2h');
  assert.equal(soak.config.load.preAllocatedVUs, 10);
  assert.equal(soak.config.expectations.minSamples, 2000);

  const missing = resolve({ argv: ['--target', 'local', '--profile', 'soak'] });
  assert.ok(codes(missing).includes('missing-rate'));
});

test('spike defaults to 120% of the normal rate with bounded stages', () => {
  const result = resolve({
    argv: ['--target', 'local', '--profile', 'spike', '--rate', '20'],
  });
  assert.equal(result.ok, true);
  assert.equal(result.config.load.rate, 20);
  assert.equal(result.config.load.peakRate, 24);
  assert.deepEqual(result.config.load.spike, {
    rampSeconds: 60,
    peakSeconds: 120,
    recoverySeconds: 300,
  });
  // 3 ramps + peak hold + recovery observation.
  assert.equal(result.config.load.duration, '600s');

  const bad = resolve({ argv: ['--target', 'local', '--profile', 'spike', '--rate', '20', '--peak-rate', '10'] });
  assert.ok(codes(bad).includes('invalid-rate'));
});

test('recovery defaults to five minutes of moderate load', () => {
  const result = resolve({ argv: ['--target', 'local', '--profile', 'recovery', '--rate', '15'] });
  assert.equal(result.ok, true);
  assert.equal(result.config.load.duration, '5m');
});

test('contention requires a fixture and a known case', () => {
  const missing = resolve({ argv: ['--target', 'local', '--contention'] });
  assert.ok(codes(missing).includes('missing-fixture'));

  const unknown = resolve({
    argv: ['--target', 'local', '--contention', '--fixture', '/repo/loadtest/fixtures/generated/x.json', '--case', 'nope'],
  });
  assert.ok(codes(unknown).includes('invalid-case'));

  const ok = resolve({
    argv: ['--target', 'local', '--contention', '--fixture', '/repo/loadtest/fixtures/generated/x.json', '--case', 'all'],
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.config.suite.name, 'contention');
  assert.equal(ok.config.profile, 'contention');
  assert.equal(ok.config.contention.case, 'all');
  assert.equal(ok.config.suite.writes, true);
  assert.match(ok.config.runId, /^contention-all-/);

  const wrongSuite = resolve({ argv: ['--local', '--case', 'last-room'] });
  assert.ok(codes(wrongSuite).includes('invalid-case'));
});

test('payments are funnel-only, remote-forbidden and test-key-only', () => {
  assert.ok(codes(resolve({ argv: ['--local', '--pay'] })).includes('invalid-payment'));

  assert.ok(
    codes(resolve({ argv: ['--funnel', '--pay', '--remote', '--target', 'local'] })).includes(
      'invalid-payment'
    )
  );

  const live = resolve({
    argv: ['--funnel', '--pay', '--target', 'local'],
    env: { STRIPE_SECRET_KEY: 'sk_live_x' },
  });
  assert.ok(codes(live).includes('invalid-payment'));
});

test('the payment confirmation timeout is configurable and forwarded to k6', () => {
  const def = resolve({ argv: ['--local'] });
  assert.equal(def.config.payment.confirmTimeoutS, 25);
  assert.equal(toK6Env(def.config).STRIPE_CONFIRM_TIMEOUT_S, '25');

  const custom = resolve({
    argv: ['--local', '--funnel', '--pay'],
    env: { STRIPE_CONFIRM_TIMEOUT_S: '180', STRIPE_SECRET_KEY: 'sk_test_x' },
  });
  assert.equal(custom.config.payment.confirmTimeoutS, 180);
  assert.equal(toK6Env(custom.config).STRIPE_CONFIRM_TIMEOUT_S, '180');

  const bad = resolve({ argv: ['--local'], env: { STRIPE_CONFIRM_TIMEOUT_S: '2' } });
  assert.ok(codes(bad).includes('invalid-number'));
});

test('fixed dataset pins one window; diverse spreads over bounded windows', () => {
  const fixed = resolve({ argv: ['--local'] });
  assert.deepEqual(fixed.config.workload.windows, [
    { checkIn: '2026-12-08', checkOut: '2026-12-10' },
  ]);
  assert.deepEqual(fixed.config.workload.cities, ['Hanoi']);

  const diverse = resolve({
    argv: ['--local', '--dataset', 'diverse'],
    env: { DIVERSE_DATE_OFFSETS: '7,14', DIVERSE_CITIES: 'Hanoi,Da Nang' },
  });
  assert.deepEqual(diverse.config.workload.windows, [
    { checkIn: '2026-12-08', checkOut: '2026-12-10' },
    { checkIn: '2026-12-15', checkOut: '2026-12-17' },
  ]);
  assert.deepEqual(diverse.config.workload.cities, ['Hanoi', 'Da Nang']);
});

test('invalid stay dates are rejected', () => {
  const result = resolve({ argv: ['--local', '--check-in', '2026-02-30'] });
  assert.ok(codes(result).includes('invalid-date'));

  const backwards = resolve({ argv: ['--local', '--check-in', '2026-12-10', '--check-out', '2026-12-09'] });
  assert.ok(codes(result).includes('invalid-date'));
});

test('run ids are validated and determine the artifact directory', () => {
  const result = resolve({ argv: ['--local', '--run-id', 'trial-01'] });
  assert.equal(result.config.paths.runDir, '/repo/loadtest/results/trial-01');

  const bad = resolve({ argv: ['--local', '--run-id', 'a/b'] });
  assert.ok(codes(bad).includes('invalid-run-id'));
});

test('a deployment variant is a validated label, not a free-form note', () => {
  const result = resolve({ argv: ['--local', '--variant', 'C'] });
  assert.equal(result.config.variant, 'C');

  const fromEnv = resolve({ argv: ['--local'], env: { VARIANT: 'D' } });
  assert.equal(fromEnv.config.variant, 'D');

  const bad = resolve({ argv: ['--local', '--variant', 'variant C'] });
  assert.ok(codes(bad).includes('invalid-variant'));
});

test('provider mode is recorded, and a simulator version is kept only for simulator runs', () => {
  const stripe = resolve({ argv: ['--local', '--provider-mode', 'stripe-test'] });
  assert.equal(stripe.config.provider.mode, 'stripe-test');
  assert.equal(stripe.config.provider.simulatorVersion, null);

  const simulator = resolve({
    argv: ['--local', '--provider-mode', 'simulator'],
    env: { PROVIDER_SIMULATOR_VERSION: '1.0.0' },
  });
  assert.deepEqual(simulator.config.provider, {
    mode: 'simulator',
    simulatorVersion: '1.0.0',
  });

  const bad = resolve({ argv: ['--local', '--provider-mode', 'sandbox'] });
  assert.ok(codes(bad).includes('invalid-provider-mode'));
});

test('the refund suite is lab-only and fixture-driven', () => {
  const ok = resolve({
    argv: ['--refund', '--target', 'local', '--fixture', 'financial.json'],
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.config.suite.name, 'refund');
  assert.equal(ok.config.profile, 'refund');
  assert.equal(ok.config.load.duration, '10m');
  assert.equal(ok.config.fixture, 'financial.json');

  const noFixture = resolve({ argv: ['--refund', '--target', 'local'] });
  assert.ok(codes(noFixture).includes('missing-fixture'));

  const staging = resolve({
    argv: ['--refund', '--target', 'staging', '--fixture', 'financial.json'],
    env: { BASE_URL: 'http://staging.local', KEYCLOAK_URL: 'http://staging.local:8080' },
  });
  assert.ok(codes(staging).includes('refund-target'));
});

test('the k6 environment never contains secret values', () => {
  const result = resolve({
    argv: ['--funnel', '--pay', '--target', 'local'],
    env: {
      BYPASS_TOKEN: 'bypass-secret-value',
      AUTH_TOKEN: 'auth-secret-value',
      STRIPE_SECRET_KEY: 'sk_test_secret_value',
    },
  });
  assert.equal(result.ok, true);

  const env = toK6Env(result.config);
  const serialized = JSON.stringify(env);
  assert.ok(!serialized.includes('bypass-secret-value'));
  assert.ok(!serialized.includes('auth-secret-value'));
  assert.ok(!serialized.includes('sk_test_secret_value'));
  assert.equal(env.ALLOW_WRITES, 'true');
  assert.equal(env.PAY_NOW, 'true');
  assert.equal(env.RESULT_DIR, undefined);
});

test('read runs never enable writes', () => {
  const result = resolve({ argv: ['--local'] });
  assert.equal(toK6Env(result.config).ALLOW_WRITES, 'false');
});

test('env files are data, not shell: quotes and comments are handled, export is ignored', () => {
  const parsed = parseEnvFile(
    ['# comment', '', 'BASE_URL="http://localhost:3000"', "CITY='Da Nang'", 'export NOPE=1', 'BAD-KEY=2'].join('\n')
  );
  assert.deepEqual(parsed, { BASE_URL: 'http://localhost:3000', CITY: 'Da Nang' });
});

test('--flag=value is parsed like --flag value', () => {
  const { flags, errors } = parseArgs(['--target=local', '--rate', '7', '--dry-run']);
  assert.deepEqual(errors, []);
  assert.equal(flags.target, 'local');
  assert.equal(flags.rate, '7');
  assert.equal(flags['dry-run'], true);
});

test('unknown flags and missing values are reported, not thrown', () => {
  assert.ok(parseArgs(['--nope']).errors.some((error) => error.code === 'unknown-flag'));
  assert.ok(parseArgs(['--rate']).errors.some((error) => error.code === 'missing-value'));
  assert.ok(parseArgs(['stray']).errors.some((error) => error.code === 'unexpected-argument'));
});

test('probeTarget mirrors target resolution', () => {
  assert.equal(probeTarget(['--local'], {}), 'local');
  assert.equal(probeTarget(['--target', 'staging'], {}), 'staging');
  assert.equal(probeTarget([], { TARGET: 'local' }), 'local');
  assert.equal(probeTarget([], {}), 'prod');
});
