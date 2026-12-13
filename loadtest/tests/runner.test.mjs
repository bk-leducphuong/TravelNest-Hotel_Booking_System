/**
 * Runner-level tests: the shell entry points and the Node CLIs.
 *
 * Nothing here needs cloud infrastructure. The one test that starts Docker (a
 * local fixture API + a 20 s smoke run) is opt-in with LOADTEST_E2E=1 so the
 * default suite stays fast:
 *
 *   LOADTEST_E2E=1 node --test loadtest/tests/runner.test.mjs
 */

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const LOADTEST_DIR = path.resolve(TESTS_DIR, '..');
const REPO_ROOT = path.resolve(LOADTEST_DIR, '..');
const SCRIPTS = path.join(LOADTEST_DIR, 'scripts');

/** Keep the developer's exported load-test variables out of the tests. */
function cleanEnv(overrides = {}) {
  const env = { ...process.env };
  for (const key of [
    'TARGET',
    'LOADTEST_TARGET',
    'PROFILE',
    'SUITE',
    'RATE',
    'DURATION',
    'VUS',
    'PEAK_VUS',
    'HOLD_DURATION',
    'BYPASS_TOKEN',
    'AUTH_TOKEN',
    'STRIPE_SECRET_KEY',
    'BASE_URL',
    'KEYCLOAK_URL',
    'CITY',
    'CITIES',
    'DATASET',
    'RUN_ID',
    'RESULTS_ROOT',
    'K6_IMAGE',
    'LOADTEST_PASSWORD',
    'PAY_NOW',
    'ALLOW_WRITES',
    'SKIP_PREFLIGHT',
  ]) {
    delete env[key];
  }
  return { ...env, ...overrides };
}

function node(args, { env = {}, cwd = REPO_ROOT } = {}) {
  return spawnSync(process.execPath, args, { cwd, encoding: 'utf8', env: cleanEnv(env) });
}

function bash(args, { env = {} } = {}) {
  return spawnSync('bash', args, { cwd: REPO_ROOT, encoding: 'utf8', env: cleanEnv(env) });
}

/**
 * Async variant: the end-to-end test serves a fixture API from this process, so
 * it must not block the event loop while run.sh and Docker are working.
 */
function bashAsync(args, { env = {} } = {}) {
  return new Promise((resolve) => {
    const child = spawn('bash', args, { cwd: REPO_ROOT, env: cleanEnv(env) });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('close', (status, signal) => resolve({ status, signal, stdout, stderr }));
  });
}

function tempDir() {
  return mkdtempSync(path.join(os.tmpdir(), 'travelnest-loadtest-'));
}

test('the resolver prints a machine-readable, secret-free run description', () => {
  const result = node([path.join(SCRIPTS, 'run/resolve-experiment.mjs'), '--local', '--smoke']);
  assert.equal(result.status, 0, result.stderr);

  const payload = JSON.parse(result.stdout);
  assert.equal(payload.ok, true);
  assert.equal(payload.config.profile, 'smoke');
  assert.equal(payload.config.target.name, 'local');
  assert.ok(payload.config.paths.runDir.startsWith(path.join(LOADTEST_DIR, 'results')));
  assert.equal(payload.k6Env.PROFILE, 'smoke');
  assert.equal(payload.k6Env.ALLOW_WRITES, 'false');

  assert.ok(!result.stdout.includes('bypass-secret'));
  assert.ok(!result.stdout.includes('auth-secret'));
});

test('secrets are never printed by the resolver or by --describe', () => {
  const env = {
    BYPASS_TOKEN: 'bypass-secret-value',
    AUTH_TOKEN: 'auth-secret-value',
    STRIPE_SECRET_KEY: 'sk_test_secret_value',
  };
  const dir = tempDir();
  const credentialsFile = path.join(dir, 'credentials.json');

  const resolved = node(
    [path.join(SCRIPTS, 'run/resolve-experiment.mjs'), '--local', '--credentials-file', credentialsFile],
    { env }
  );
  assert.equal(resolved.status, 0, resolved.stderr);
  for (const secret of Object.values(env)) {
    assert.ok(!resolved.stdout.includes(secret), `resolver leaked ${secret}`);
  }
  const payload = JSON.parse(resolved.stdout);
  assert.equal(payload.config.secrets.bypassToken, true);

  // Secrets exist only in the 0600 side channel the shell runner reads.
  const credentials = JSON.parse(readFileSync(credentialsFile, 'utf8'));
  assert.equal(credentials.bypassToken, 'bypass-secret-value');
  assert.equal(credentials.authToken, 'auth-secret-value');
  assert.equal(credentials.stripeKey, 'sk_test_secret_value');
  assert.equal((statSync(credentialsFile).mode & 0o777).toString(8), '600');

  const described = node([path.join(SCRIPTS, 'run/resolve-experiment.mjs'), '--local', '--describe'], { env });
  assert.equal(described.status, 0, described.stderr);
  assert.match(described.stdout, /dry run: nothing was started/);
  for (const secret of Object.values(env)) {
    assert.ok(!described.stdout.includes(secret), `describe leaked ${secret}`);
  }
});

test('the prod fallback maps RATE_LIMIT_BYPASS_TOKEN to BYPASS_TOKEN', () => {
  const dir = tempDir();
  const secretsFile = path.join(dir, 'prod.env');
  const credentialsFile = path.join(dir, 'credentials.json');
  writeFileSync(
    secretsFile,
    ['RATE_LIMIT_BYPASS_TOKEN=prod-bypass-secret', 'STRIPE_SECRET_KEY=sk_test_prodsecret'].join('\n')
  );

  const result = node(
    [
      path.join(SCRIPTS, 'run/resolve-experiment.mjs'),
      '--target',
      'prod',
      '--profile',
      'capacity',
      '--rate',
      '5',
      '--prod-secrets-file',
      secretsFile,
      '--credentials-file',
      credentialsFile,
    ]
  );

  assert.equal(result.status, 0, result.stderr);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.config.secrets.bypassToken, true);
  assert.equal(payload.config.secrets.stripeKey, true);
  assert.ok(!result.stdout.includes('prod-bypass-secret'));

  const credentials = JSON.parse(readFileSync(credentialsFile, 'utf8'));
  assert.equal(credentials.bypassToken, 'prod-bypass-secret');
  assert.equal(credentials.stripeKey, 'sk_test_prodsecret');
});

test('an exported BYPASS_TOKEN still wins over the prod fallback', () => {
  const dir = tempDir();
  const secretsFile = path.join(dir, 'prod.env');
  const credentialsFile = path.join(dir, 'credentials.json');
  writeFileSync(secretsFile, 'RATE_LIMIT_BYPASS_TOKEN=prod-bypass-secret\n');

  const result = node(
    [
      path.join(SCRIPTS, 'run/resolve-experiment.mjs'),
      '--target',
      'prod',
      '--profile',
      'capacity',
      '--rate',
      '5',
      '--prod-secrets-file',
      secretsFile,
      '--credentials-file',
      credentialsFile,
    ],
    { env: { BYPASS_TOKEN: 'exported-bypass' } }
  );

  assert.equal(result.status, 0, result.stderr);
  const credentials = JSON.parse(readFileSync(credentialsFile, 'utf8'));
  assert.equal(credentials.bypassToken, 'exported-bypass');
});

test('an invalid configuration exits 2 before any network activity', () => {
  const noTarget = node([path.join(SCRIPTS, 'run/resolve-experiment.mjs'), '--profile', 'capacity', '--rate', '5']);
  assert.equal(noTarget.status, 2);
  const payload = JSON.parse(noTarget.stdout);
  assert.equal(payload.ok, false);
  assert.ok(payload.errors.some((error) => error.code === 'target-required'));

  const unknownFlag = node([path.join(SCRIPTS, 'run/resolve-experiment.mjs'), '--local', '--nope']);
  assert.equal(unknownFlag.status, 2);
});

test('staging refuses to fall back to production', () => {
  const result = node([
    path.join(SCRIPTS, 'run/resolve-experiment.mjs'),
    '--target',
    'staging',
    '--profile',
    'capacity',
    '--rate',
    '5',
  ]);
  assert.equal(result.status, 2);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.ok, false);
  assert.ok(payload.errors.some((error) => error.code === 'missing-base-url'));
});

test('run.sh --dry-run resolves, prints the plan and starts nothing', () => {
  const result = bash([
    path.join(SCRIPTS, 'run.sh'),
    '--target',
    'local',
    '--profile',
    'capacity',
    '--rate',
    '20',
    '--dry-run',
  ]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /constant-arrival-rate 20\/1s/);
  assert.match(result.stdout, /dry run: nothing was started/);
  // A dry run never preflights, mints a token, or calls Docker.
  assert.ok(!result.stdout.includes('preflight:'));
});

test('run.sh help lists the new profiles without running anything', () => {
  const result = bash([path.join(SCRIPTS, 'run.sh'), '--help']);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /--profile NAME/);
  assert.match(result.stdout, /--dry-run/);
});

test('run-record writes a manifest and finalizes it', () => {
  const dir = tempDir();
  const runDir = path.join(dir, 'read-baseline-test');

  const resolved = node([path.join(SCRIPTS, 'run/resolve-experiment.mjs'), '--local', '--run-id', 'read-baseline-test']);
  assert.equal(resolved.status, 0, resolved.stderr);
  const configFile = path.join(dir, 'config.json');
  writeFileSync(configFile, JSON.stringify(JSON.parse(resolved.stdout).config));

  const begin = node([
    path.join(SCRIPTS, 'run/run-record.mjs'),
    'begin',
    '--run-dir',
    runDir,
    '--config',
    configFile,
    '--cache-policy',
    'cold',
  ]);
  assert.equal(begin.status, 0, begin.stderr);

  let manifest = JSON.parse(readFileSync(path.join(runDir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.status, 'running');
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.suite, 'read');
  assert.equal(manifest.workload.cachePolicy, 'cold');
  assert.equal(manifest.target.baseUrl, 'http://localhost:3000');
  assert.ok(manifest.workload.datasetId);
  assert.equal(manifest.deployment.verified, false);
  assert.equal(manifest.secrets.bypassToken, false);

  const update = node([
    path.join(SCRIPTS, 'run/run-record.mjs'),
    'update',
    '--run-dir',
    runDir,
    '--patch-json',
    JSON.stringify({ generator: { cpu: 4, memoryMiB: 8192 } }),
  ]);
  assert.equal(update.status, 0, update.stderr);

  const finish = node([
    path.join(SCRIPTS, 'run/run-record.mjs'),
    'finish',
    '--run-dir',
    runDir,
    '--status',
    'failed',
    '--exit-code',
    '99',
  ]);
  assert.equal(finish.status, 0, finish.stderr);

  manifest = JSON.parse(readFileSync(path.join(runDir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.status, 'failed');
  assert.equal(manifest.exitCode, 99);
  assert.equal(manifest.generator.cpu, 4);
  assert.equal(manifest.generator.memoryMiB, 8192);
  assert.ok(manifest.finishedAt);
});

function writeRun(dir, { runId, suite = 'read', profile = 'capacity', target = 'local', rate = 10, status = 'pass' }) {
  writeFileSync(
    path.join(dir, 'manifest.json'),
    JSON.stringify({
      schemaVersion: 1,
      runId,
      status: 'completed',
      startedAt: '2026-12-01T10:00:00.000Z',
      commit: { sha: 'abc123', branch: 'main', dirty: false },
      suite,
      profile,
      target: { name: target, baseUrl: 'http://localhost:3000' },
      workload: {
        dataset: 'fixed',
        datasetId: 'deadbeefcafe',
        mixVersion: 1,
        cities: ['Hanoi'],
        windows: [{ checkIn: '2026-12-08', checkOut: '2026-12-10' }],
        cachePolicy: 'unknown',
      },
      load: { vus: 12, rate, timeUnit: '1s', duration: '10m' },
      k6: { image: 'grafana/k6:2.4.0' },
      generator: { name: 'local' },
      deployment: { verified: false, replicas: null, resources: null, revision: null },
    })
  );
  writeFileSync(
    path.join(dir, 'summary.json'),
    JSON.stringify({
      schemaVersion: 1,
      run: { runId, suite, profile, target },
      offered: { ratePerSecond: rate, duration: '10m' },
      achieved: { requests: rate * 600, requestsPerSecond: rate, droppedIterations: 0, failureRate: 0, checkRate: 1 },
      endpoints: [{ name: 'search-hotels', samples: 100, latencyMs: { p95: 200 } }],
      verdict: { status, reasons: [] },
    })
  );
}

test('compare-results refuses incomparable runs unless overridden', () => {
  const dir = tempDir();
  const a = path.join(dir, 'run-a');
  const b = path.join(dir, 'run-b');
  spawnSync('mkdir', ['-p', a, b]);
  writeRun(a, { runId: 'run-a', rate: 10 });
  writeRun(b, { runId: 'run-b', rate: 20, target: 'staging' });

  const refused = node([path.join(SCRIPTS, 'analysis/compare-results.mjs'), a, b]);
  assert.equal(refused.status, 1);
  assert.match(refused.stdout, /NOT COMPARABLE/);

  const overridden = node([path.join(SCRIPTS, 'analysis/compare-results.mjs'), '--override', a, b]);
  assert.equal(overridden.status, 0);
  assert.match(overridden.stdout, /OVERRIDE/);
});

test('fixture preparation has a side-effect-free dry run', () => {
  const dir = tempDir();
  const out = path.join(dir, 'fixture.json');

  const result = node([
    path.join(SCRIPTS, 'fixtures/prepare-fixtures.mjs'),
    '--out',
    out,
    '--rooms',
    '2',
    '--guests',
    '3',
    '--dry-run',
  ]);

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /dry run: nothing created/);
  assert.match(result.stdout, /INSERT INTO hotels/);
  // The dry run must not create the fixture file or touch Keycloak/MySQL.
  assert.ok(!existsSync(out));
});

test('the committed capacity experiment validates', () => {
  const result = node([
    path.join(SCRIPTS, 'run/validate-experiment.mjs'),
    path.join(LOADTEST_DIR, 'experiments/capacity.json'),
  ]);
  assert.equal(result.status, 0, result.stderr);
  const payload = JSON.parse(result.stdout);
  assert.deepEqual(payload.experiment.rates, [5, 10, 20, 30]);
  assert.equal(payload.experiment.profile, 'capacity');
});

test('an invalid experiment is rejected', () => {
  const dir = tempDir();
  const file = path.join(dir, 'bad.json');
  writeFileSync(file, JSON.stringify({ schemaVersion: 1, name: 'x', suite: 'read', profile: 'capacity', target: 'local', rates: [] }));

  const result = node([path.join(SCRIPTS, 'run/validate-experiment.mjs'), file]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /rates/);
});

test('every modified shell script parses', () => {
  for (const script of [
    'run.sh',
    'infra/run-on-hetzner.sh',
    'run/run-matrix.sh',
    'run/run-contention.sh',
    'fixtures/prepare-fixtures.sh',
    'infra/get-token.sh',
    'fixtures/cleanup.sh',
  ]) {
    const result = bash(['-n', path.join(SCRIPTS, script)]);
    assert.equal(result.status, 0, `${script}: ${result.stderr}`);
  }
});

/**
 * End-to-end: a controlled local HTTP fixture, a real Docker k6 run, and the
 * artifact contract. Opt-in because it starts Docker and runs for ~20 s per case.
 */
function fixtureServer({ failTrending = false } = {}) {
  const state = { total: 0 };
  const server = createServer((request, response) => {
    state.total += 1;
    const url = new URL(request.url, 'http://127.0.0.1');

    if (url.pathname === '/api/v1/search/hotels') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          success: true,
          data: { hotels: [{ hotel_id: 'fixture-hotel-1' }, { hotel_id: 'fixture-hotel-2' }] },
        })
      );
      return;
    }

    if (failTrending && url.pathname === '/api/v1/search/destinations/trending') {
      response.writeHead(500, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ success: false, message: 'fixture failure' }));
      return;
    }

    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ success: true, data: [] }));
  });

  return { server, state };
}

test('end to end: local smoke produces artifacts and preserves the k6 exit status', { skip: process.env.LOADTEST_E2E !== '1' }, async () => {
  const { server, state } = fixtureServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    const resultsRoot = tempDir();
    const run = await bashAsync([
      path.join(SCRIPTS, 'run.sh'),
      '--target',
      'local',
      '--base-url',
      `http://127.0.0.1:${port}`,
      '--smoke',
      '--run-id',
      'e2e-smoke',
      '--results-root',
      resultsRoot,
    ]);

    const runDir = path.join(resultsRoot, 'e2e-smoke');
    assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
    assert.ok(state.total > 10, 'fixture received too few requests');

    const summary = JSON.parse(readFileSync(path.join(runDir, 'summary.json'), 'utf8'));
    assert.equal(summary.verdict.status, 'pass');
    assert.equal(summary.endpoints.length, 5);
    assert.equal(summary.achieved.throttled, 0);

    const manifest = JSON.parse(readFileSync(path.join(runDir, 'manifest.json'), 'utf8'));
    assert.equal(manifest.status, 'completed');
    assert.equal(manifest.exitCode, 0);
    assert.ok(existsSync(path.join(runDir, 'console.log')));
    // The manifest records which secrets existed, never their values.
    for (const value of Object.values(manifest.secrets)) {
      assert.equal(typeof value, 'boolean');
    }
  } finally {
    server.close();
  }
});

test('end to end: a failing target yields a failed verdict and keeps k6 exit 99', { skip: process.env.LOADTEST_E2E !== '1' }, async () => {
  const { server } = fixtureServer({ failTrending: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    const resultsRoot = tempDir();
    const run = await bashAsync([
      path.join(SCRIPTS, 'run.sh'),
      '--target',
      'local',
      '--base-url',
      `http://127.0.0.1:${port}`,
      '--smoke',
      '--run-id',
      'e2e-failing',
      '--results-root',
      resultsRoot,
    ]);

    const runDir = path.join(resultsRoot, 'e2e-failing');
    // A failed threshold must not become a successful shell exit.
    assert.equal(run.status, 99, `${run.stdout}\n${run.stderr}`);

    const summary = JSON.parse(readFileSync(path.join(runDir, 'summary.json'), 'utf8'));
    assert.equal(summary.verdict.status, 'fail');
    assert.ok(summary.verdict.reasons.length > 0);

    const manifest = JSON.parse(readFileSync(path.join(runDir, 'manifest.json'), 'utf8'));
    assert.equal(manifest.status, 'failed');
    assert.equal(manifest.exitCode, 99);
  } finally {
    server.close();
  }
});
