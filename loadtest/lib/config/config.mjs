/**
 * One implementation of the load-test configuration contract.
 *
 * Precedence, highest first:
 *   1. command-line flags            `run.sh --rate 20`
 *   2. exported environment          `RATE=20 make loadtest-capacity`
 *   3. selected environment file     `loadtest/.env.<target>`, then `loadtest/.env`
 *   4. safe defaults in this file
 *
 * A file value never overwrites an exported one. The resolver is pure: it takes
 * `argv` and an env object, returns `{ ok, config, errors, warnings }` and never
 * touches the network, the filesystem, Docker, or the cloud. `scripts/
 * resolve-experiment.mjs` is the CLI wrapper; the shell runner only consumes the
 * JSON it prints, so `make X=1` and `run.sh --x 1` cannot diverge.
 */

import path from 'node:path';
import { isIP } from 'node:net';
import { fileURLToPath } from 'node:url';
import { isIsoDate, isAfter, isoDate, utcStamp } from '../dates.mjs';
import { BROWSING_MIX, BROWSING_MIX_VERSION } from '../mix.mjs';
import { ACCEPTANCE_POLICY_VERSION, MIN_SAMPLES } from '../thresholds.mjs';
import { CONTENTION_CASE_NAMES } from '../fixtures/contention.mjs';

export const SCHEMA_VERSION = 1;

export const DEFAULT_K6_IMAGE = 'grafana/k6:2.4.0';

const LOADTEST_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * Deployment targets. `staging` deliberately has no default URLs: it must be
 * configured explicitly, otherwise a "staging" run would silently hit prod.
 */
export const TARGETS = Object.freeze({
  local: {
    name: 'local',
    baseUrl: 'http://localhost:3000',
    keycloakUrl: 'http://localhost:8080',
    productionSecrets: false,
    description: 'this machine (or a reachable dev API)',
  },
  staging: {
    name: 'staging',
    baseUrl: null,
    keycloakUrl: null,
    productionSecrets: false,
    description: 'an explicitly configured isolated environment',
  },
  prod: {
    name: 'prod',
    baseUrl: 'https://api.trestay.com',
    keycloakUrl: 'https://keycloak.trestay.com',
    productionSecrets: true,
    description: 'the live deployment',
  },
});

export const TARGET_NAMES = Object.keys(TARGETS);

/** Suites and the profiles each one supports. */
export const SUITES = Object.freeze({
  read: {
    suite: 'read',
    writes: false,
    profiles: ['smoke', 'baseline', 'capacity', 'soak', 'spike', 'recovery'],
    script: 'read-path.js',
  },
  funnel: { suite: 'funnel', writes: true, profiles: ['baseline'], script: 'booking-funnel.js' },
  contention: {
    suite: 'contention',
    writes: true,
    profiles: ['contention'],
    script: 'booking-contention.js',
  },
  refund: {
    suite: 'refund',
    writes: true,
    profiles: ['refund'],
    script: 'cancellation-refund.js',
  },
});

/**
 * Contention cases. Each one has a documented expected outcome set; the k6 suite
 * and the verifier both read this list so they cannot disagree.
 */
export const CONTENTION_SUITE_CASES = CONTENTION_CASE_NAMES;

/** Profiles that are experiments: they require an explicit target. */
const EXPERIMENT_PROFILES = new Set([
  'capacity',
  'soak',
  'spike',
  'recovery',
  'contention',
  'refund',
]);

const PRODUCTION_HOSTS = ['api.trestay.com', 'keycloak.trestay.com'];

const DURATION_RE = /^(\d+[smh])+$/;

const VALUE_FLAGS = new Set([
  'target',
  'suite',
  'profile',
  'rate',
  'peak-rate',
  'time-unit',
  'duration',
  'hold-duration',
  'vus',
  'city',
  'dataset',
  'check-in',
  'check-out',
  'run-id',
  'base-url',
  'keycloak-url',
  'image',
  'host-alias-ip',
  'preallocated-vus',
  'max-vus',
  'env-file',
  'prod-secrets-file',
  'credentials-file',
  'results-root',
  'experiment',
  'fixture',
  'case',
  'variant',
  'provider-mode',
]);

const BOOLEAN_FLAGS = new Set([
  'local',
  'prod',
  'read',
  'funnel',
  'contention',
  'refund',
  'smoke',
  'pay',
  'remote',
  'no-preflight',
  'dry-run',
  'describe',
  'help',
]);

export const USAGE = `Usage: run.sh [options]

Suites
  --read                    anonymous browsing (default)
  --funnel                  hold \u2192 booking funnel (writes rows)
  --contention              concurrent-booking correctness (writes fixture rows)
  --refund                  paid cancellation/refund suite (fixture-driven, writes rows)

Targets (one of; new experiments require an explicit target)
  --local                   http://localhost:3000 + local Keycloak
  --staging                 STAGING URLs from .env.staging / the environment
  --prod                    https://api.trestay.com (legacy default)
  --target NAME             same, by name
  --base-url URL            override the resolved API URL
  --keycloak-url URL        override the resolved Keycloak URL

Profiles
  --profile NAME            smoke | baseline | capacity | soak | spike | recovery
                            (default: baseline)
  --smoke                   shorthand for --profile smoke
  --peak-rate N             spike: peak rate (default 120% of --rate)
  --case NAME               contention case: last-room | limited-stock |
                            duplicate-booking | cancellation-retry | all
  --fixture FILE            contention fixture JSON (from prepare-fixtures.sh)
  --variant NAME            label the deployment variant (A/B/C/D) in the manifest
  --provider-mode MODE      not-recorded | stripe-test | stripe | simulator
  --rate N                  arrival-rate profiles: requested iterations per second
  --time-unit UNIT          arrival-rate unit (default 1s)
  --duration D              capacity/soak/spike/recovery/funnel duration
  --hold-duration D         baseline: time held at peak VUs (default 8m)
  --vus N                   baseline: peak virtual users (default 12)
  --preallocated-vus N      arrival-rate: pre-allocated VUs (default ~2\u00d7 rate)
  --max-vus N               arrival-rate: hard VU ceiling (default ~4\u00d7 rate)

Workload
  --city NAME               search city (default Hanoi)
  --dataset fixed|diverse   one hot city/window, or a bounded spread
  --check-in YYYY-MM-DD     first stay date (default today+7)
  --check-out YYYY-MM-DD    last stay date (default today+9)

Execution
  --pay                     funnel only: confirm each booking with a Stripe test card
  --remote                  run from an ephemeral Hetzner generator
  --run-id ID               artifact directory name (default derived)
  --image IMAGE             k6 image (default ${DEFAULT_K6_IMAGE})
  --results-root DIR        where run directories are created
  --env-file FILE           environment file (default <loadtest>/.env)
  --no-preflight            skip the "am I throttled?" check
  --dry-run                 resolve, validate and print the plan; start nothing
  -h, --help                this text
`;

function control(code, message) {
  return { code, message };
}

function asBool(value) {
  return value === true || value === 'true' || value === '1';
}

/**
 * Parse `--flag`, `--flag value`, `--flag=value`. Unknown flags and missing
 * values are reported, never thrown.
 */
export function parseArgs(argv = []) {
  const flags = {};
  const errors = [];
  const args = argv.filter((arg) => arg !== undefined && arg !== null);

  for (let index = 0; index < args.length; index += 1) {
    const arg = String(args[index]);
    if (!arg.startsWith('--')) {
      errors.push(control('unexpected-argument', `unexpected argument: ${arg}`));
      continue;
    }

    const eq = arg.indexOf('=');
    const name = (eq === -1 ? arg.slice(2) : arg.slice(2, eq)).trim();
    let value = eq === -1 ? undefined : arg.slice(eq + 1);

    if (BOOLEAN_FLAGS.has(name)) {
      if (value !== undefined) {
        errors.push(control('flag-takes-no-value', `--${name} does not take a value`));
        continue;
      }
      flags[name] = true;
      continue;
    }

    if (!VALUE_FLAGS.has(name)) {
      errors.push(control('unknown-flag', `unknown option: --${name}`));
      continue;
    }

    if (value === undefined) {
      value = args[index + 1];
      index += 1;
    }
    if (value === undefined || String(value).startsWith('--')) {
      errors.push(control('missing-value', `--${name} needs a value`));
      continue;
    }
    flags[name] = String(value);
  }

  return { flags, errors };
}

/**
 * Minimal `KEY=VALUE` parser: comments, blank lines, optional matching quotes.
 * No interpolation, no `export`, no multiline values — an env file is data, not
 * a script, and sourcing one would let it overwrite exported values.
 */
export function parseEnvFile(text = '') {
  const parsed = {};
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    parsed[key] = value;
  }
  return parsed;
}

/** Merge layers so earlier layers win and `undefined` never erases a value. */
function layer(...sources) {
  const merged = {};
  for (const source of sources) {
    for (const [key, value] of Object.entries(source ?? {})) {
      if (value === undefined || value === null) continue;
      merged[key] = value;
    }
  }
  return merged;
}

function normalizeUrl(value, label, errors) {
  let url;
  try {
    url = new URL(value);
  } catch {
    errors.push(control('invalid-url', `${label} is not a valid URL: ${value}`));
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    errors.push(control('invalid-url', `${label} must use http or https: ${value}`));
    return null;
  }
  if (url.username || url.password) {
    errors.push(control('invalid-url', `${label} must not embed credentials`));
    return null;
  }
  if (url.search || url.hash) {
    errors.push(control('invalid-url', `${label} must not contain a query string or fragment`));
    return null;
  }
  return url.toString().replace(/\/+$/, '');
}

function isProductionHost(value) {
  try {
    const host = new URL(value).hostname;
    return PRODUCTION_HOSTS.includes(host) || host.endsWith('.trestay.com');
  } catch {
    return false;
  }
}

function parseInteger(value, label, { min, max }, errors) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    errors.push(control('invalid-number', `${label} must be an integer between ${min} and ${max}, got "${value}"`));
    return null;
  }
  return parsed;
}

function parseRate(value, errors) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 5000) {
    errors.push(control('invalid-rate', `rate must be a number between 0 and 5000 per time unit, got "${value}"`));
    return null;
  }
  return parsed;
}

function parseDuration(value, label, errors) {
  if (typeof value !== 'string' || !DURATION_RE.test(value)) {
    errors.push(control('invalid-duration', `${label} must look like 30s, 10m or 2h, got "${value}"`));
    return null;
  }
  return value;
}

function durationSeconds(value) {
  const parts = String(value).match(/\d+[smh]/g) ?? [];
  const factors = { s: 1, m: 60, h: 3600 };
  return parts.reduce((total, part) => total + Number(part.slice(0, -1)) * factors[part.slice(-1)], 0);
}

/**
 * Which target a run will resolve to, without validating anything else.
 * Used to pick `.env.<target>` and the prod secret fallback before the full
 * resolution (which needs those files).
 */
export function probeTarget(argv = [], env = {}) {
  const { flags } = parseArgs(argv);
  if (flags.local) return 'local';
  if (flags.prod) return 'prod';
  if (flags.target) return flags.target;
  return env.LOADTEST_TARGET ?? env.TARGET ?? 'prod';
}

/**
 * Resolve and validate a run description.
 *
 * @param {object}  options
 * @param {string[]} options.argv        raw flags (run.sh forwards its own argv)
 * @param {object}  options.env          exported environment
 * @param {object}  options.fileEnv      values from .env / .env.<target>
 * @param {Date}    options.now          injectable clock (tests)
 * @param {string}  options.loadtestDir  root for results/ and .env
 */
export function resolveConfig({
  argv = [],
  env = {},
  fileEnv = {},
  now = new Date(),
  loadtestDir = LOADTEST_DIR,
} = {}) {
  const errors = [];
  const warnings = [];
  const parsed = parseArgs(argv);
  errors.push(...parsed.errors);
  const flags = parsed.flags;

  // 1. Target -----------------------------------------------------------------
  const explicitTargets = [];
  if (flags.local) explicitTargets.push('local');
  if (flags.prod) explicitTargets.push('prod');
  if (flags.target) explicitTargets.push(flags.target);
  const envTarget = env.LOADTEST_TARGET ?? env.TARGET ?? null;
  if (explicitTargets.length > 1) {
    errors.push(control('conflicting-targets', `more than one target selected: ${explicitTargets.join(', ')}`));
  }
  const explicitTarget = explicitTargets[0] ?? envTarget ?? null;
  const targetName = explicitTarget ?? 'prod';
  const target = TARGETS[targetName];

  if (!target) {
    errors.push(control('unknown-target', `unknown target "${targetName}"; use ${TARGET_NAMES.join(', ')}`));
  }

  // 2. Suite and profile -------------------------------------------------------
  const suiteName =
    flags.suite ??
    (flags.funnel ? 'funnel' : flags.read ? 'read' : flags.contention ? 'contention' : flags.refund ? 'refund' : env.SUITE) ??
    'read';
  const suite = SUITES[suiteName];
  if (!suite) {
    errors.push(control('unknown-suite', `unknown suite "${suiteName}"; use ${Object.keys(SUITES).join(', ')}`));
  }

  const profile =
    flags.profile ??
    (flags.smoke ? 'smoke' : null) ??
    (suiteName === 'contention' ? 'contention' : null) ??
    (suiteName === 'refund' ? 'refund' : null) ??
    env.PROFILE ??
    (asBool(env.SMOKE) ? 'smoke' : null) ??
    'baseline';

  if (suite && !suite.profiles.includes(profile)) {
    errors.push(
      control(
        'unsupported-profile',
        `suite "${suiteName}" does not support profile "${profile}" (supported: ${suite.profiles.join(', ')})`
      )
    );
  }

  // New experiments must name their target: an implicit prod run would be a
  // production mutation nobody asked for.
  if (EXPERIMENT_PROFILES.has(profile) && !explicitTarget) {
    errors.push(
      control(
        'target-required',
        `profile "${profile}" is an experiment: pass --target ${TARGET_NAMES.join('|')} (or TARGET=...)`
      )
    );
  }

  // 3. URLs -------------------------------------------------------------------
  const baseUrlValue = flags['base-url'] ?? env.BASE_URL ?? fileEnv.BASE_URL ?? target?.baseUrl ?? null;
  const keycloakValue =
    flags['keycloak-url'] ?? env.KEYCLOAK_URL ?? fileEnv.KEYCLOAK_URL ?? target?.keycloakUrl ?? null;

  let baseUrl = null;
  let keycloakUrl = null;

  if (!baseUrlValue) {
    errors.push(
      control(
        'missing-base-url',
        targetName === 'staging'
          ? 'target staging needs BASE_URL (or --base-url); it never falls back to production'
          : 'no API base URL resolved'
      )
    );
  } else {
    baseUrl = normalizeUrl(String(baseUrlValue), 'API base URL', errors);
  }

  if (!keycloakValue) {
    errors.push(
      control(
        'missing-keycloak-url',
        targetName === 'staging'
          ? 'target staging needs KEYCLOAK_URL (or --keycloak-url); it never falls back to production'
          : 'no Keycloak URL resolved'
      )
    );
  } else {
    keycloakUrl = normalizeUrl(String(keycloakValue), 'Keycloak URL', errors);
  }

  if (baseUrl && targetName !== 'prod' && isProductionHost(baseUrl)) {
    errors.push(
      control(
        'target-url-mismatch',
        `target "${targetName}" resolved a production API URL (${baseUrl}); pass --base-url or fix BASE_URL`
      )
    );
  }
  if (keycloakUrl && targetName !== 'prod' && isProductionHost(keycloakUrl)) {
    errors.push(
      control(
        'target-identity-mismatch',
        `target "${targetName}" resolved production Keycloak (${keycloakUrl}); ` +
          'authenticating against prod from a non-prod target is not allowed'
      )
    );
  }

  // 3b. Host alias ------------------------------------------------------------
  // For IP-based targets (a VM, a port-forward) the URL keeps the ingress host
  // name so Host-based routing still works, while DNS is overridden to the IP.
  // k6 uses options.hosts; the shell preflight uses curl --resolve.
  const hostAliasIp = flags['host-alias-ip'] ?? env.HOST_ALIAS_IP ?? null;
  let network = { hosts: {}, resolve: null };
  if (hostAliasIp !== null) {
    const ip = String(hostAliasIp);
    if (isIP(ip) === 0) {
      errors.push(control('invalid-host-alias', `HOST_ALIAS_IP must be an IP address, got "${ip}"`));
    } else if (baseUrl) {
      const parsed = new URL(baseUrl);
      const port = parsed.port || (parsed.protocol === 'https:' ? '443' : '80');
      network = {
        hosts: { [parsed.hostname]: ip },
        resolve: `${parsed.hostname}:${port}:${ip}`,
      };
    }
  }

  // 4. Load shape --------------------------------------------------------------
  const vus = parseInteger(
    flags.vus ?? env.PEAK_VUS ?? env.VUS ?? '12',
    'VUs',
    { min: 1, max: 1000 },
    errors
  );

  let duration = null;
  let holdDuration = null;
  let rate = null;
  let timeUnit = flags['time-unit'] ?? env.TIME_UNIT ?? '1s';
  let preAllocatedVUs = null;
  let maxVUs = null;
  let peakRate = null;
  let spike = null;

  if (['capacity', 'soak', 'spike', 'recovery'].includes(profile)) {
    const rateValue = flags.rate ?? env.RATE;
    if (rateValue === undefined) {
      errors.push(
        control('missing-rate', `profile ${profile} needs --rate (requests per time unit)`)
      );
    } else {
      rate = parseRate(rateValue, errors);
    }

    if (!/^\d+(ms|s|m|h)$/.test(String(timeUnit))) {
      errors.push(control('invalid-time-unit', `time unit must look like 1s or 1m, got "${timeUnit}"`));
    }

    if (profile === 'capacity') {
      duration = parseDuration(flags.duration ?? env.DURATION ?? '10m', 'duration', errors);
    } else if (profile === 'soak') {
      duration = parseDuration(flags.duration ?? env.DURATION ?? '2h', 'duration', errors);
    } else if (profile === 'recovery') {
      duration = parseDuration(flags.duration ?? env.DURATION ?? '5m', 'duration', errors);
    } else if (profile === 'spike') {
      if (rate !== null) {
        const peakValue = flags['peak-rate'] ?? env.PEAK_RATE ?? String(Math.ceil(rate * 1.2));
        peakRate = parseRate(peakValue, errors);
        if (peakRate !== null && rate !== null && peakRate < rate) {
          errors.push(
            control('invalid-rate', `peak rate (${peakRate}) must be at least the normal rate (${rate})`)
          );
        }
      }
      spike = {
        rampSeconds: parseInteger(
          env.SPIKE_RAMP_SECONDS ?? '60',
          'spike ramp seconds',
          { min: 10, max: 600 },
          errors
        ),
        peakSeconds: parseInteger(
          env.SPIKE_PEAK_SECONDS ?? '120',
          'spike peak seconds',
          { min: 30, max: 600 },
          errors
        ),
        recoverySeconds: parseInteger(
          env.SPIKE_RECOVERY_SECONDS ?? '300',
          'recovery observation seconds',
          { min: 60, max: 3600 },
          errors
        ),
      };
      if (spike.rampSeconds && spike.peakSeconds && spike.recoverySeconds) {
        const total =
          spike.rampSeconds * 3 + spike.peakSeconds + spike.recoverySeconds;
        duration = `${total}s`;
      }
    }

    const concurrencyBase = Math.max(rate ?? 0, peakRate ?? 0);
    if (concurrencyBase > 0) {
      preAllocatedVUs = parseInteger(
        flags['preallocated-vus'] ??
          env.PREALLOCATED_VUS ??
          String(Math.max(10, Math.ceil(concurrencyBase * 2))),
        'pre-allocated VUs',
        { min: 1, max: 5000 },
        errors
      );
      maxVUs = parseInteger(
        flags['max-vus'] ??
          env.MAX_VUS ??
          String(Math.max(preAllocatedVUs ?? 1, Math.ceil(concurrencyBase * 4))),
        'max VUs',
        { min: 1, max: 10000 },
        errors
      );
      if (preAllocatedVUs !== null && maxVUs !== null && preAllocatedVUs > maxVUs) {
        errors.push(control('invalid-vus', 'pre-allocated VUs cannot exceed max VUs'));
      }
    }
  } else if (profile === 'baseline' && suiteName === 'read') {
    holdDuration = parseDuration(
      flags['hold-duration'] ?? env.HOLD_DURATION ?? '8m',
      'hold duration',
      errors
    );
    if (holdDuration) {
      const seconds = 60 + 60 + durationSeconds(holdDuration) + 30;
      duration = `${seconds}s`;
    }
  } else if (suiteName === 'funnel') {
    duration = parseDuration(flags.duration ?? env.DURATION ?? '10m', 'duration', errors);
  } else if (suiteName === 'contention') {
    duration = parseDuration(flags.duration ?? env.DURATION ?? '60s', 'duration', errors);
  } else if (suiteName === 'refund') {
    duration = parseDuration(flags.duration ?? env.DURATION ?? '10m', 'duration', errors);
  } else {
    duration = '20s';
  }

  // 5. Workload ----------------------------------------------------------------
  const city = flags.city ?? env.CITY ?? 'Hanoi';
  const dataset = flags.dataset ?? env.DATASET ?? 'fixed';
  if (!['fixed', 'diverse'].includes(dataset)) {
    errors.push(control('invalid-dataset', `dataset must be "fixed" or "diverse", got "${dataset}"`));
  }
  if (dataset === 'diverse' && suiteName !== 'read') {
    errors.push(control('invalid-dataset', 'dataset "diverse" only applies to the read suite'));
  }

  const hotelLimit = parseInteger(env.HOTEL_LIMIT ?? '20', 'hotel limit', { min: 1, max: 200 }, errors);

  const defaultCheckIn = isoDate(7, now);
  const defaultCheckOut = isoDate(9, now);
  const checkIn = flags['check-in'] ?? env.CHECK_IN ?? defaultCheckIn;
  const checkOut = flags['check-out'] ?? env.CHECK_OUT ?? defaultCheckOut;

  if (!isIsoDate(checkIn)) {
    errors.push(control('invalid-date', `check-in must be YYYY-MM-DD, got "${checkIn}"`));
  }
  if (!isIsoDate(checkOut)) {
    errors.push(control('invalid-date', `check-out must be YYYY-MM-DD, got "${checkOut}"`));
  }
  if (isIsoDate(checkIn) && isIsoDate(checkOut) && !isAfter(checkOut, checkIn)) {
    errors.push(control('invalid-date', 'check-out must be after check-in'));
  }

  const cities =
    dataset === 'diverse'
      ? String(env.DIVERSE_CITIES ?? 'Hanoi,Da Nang,Ho Chi Minh City')
          .split(',')
          .map((entry) => entry.trim())
          .filter(Boolean)
      : [city];

  if (dataset === 'diverse' && cities.length < 2) {
    errors.push(control('invalid-dataset', 'dataset "diverse" needs at least two DIVERSE_CITIES'));
  }

  const offsets =
    dataset === 'diverse'
      ? String(env.DIVERSE_DATE_OFFSETS ?? '7,14,21')
          .split(',')
          .map((entry) => entry.trim())
          .filter(Boolean)
          .map((entry) => Number(entry))
      : [];
  const nights = parseInteger(env.STAY_NIGHTS ?? '2', 'stay nights', { min: 1, max: 30 }, errors);

  const windows =
    dataset === 'diverse'
      ? offsets
          .filter((offset) => Number.isInteger(offset) && offset >= 0 && offset <= 365)
          .map((offset) => ({ checkIn: isoDate(offset, now), checkOut: isoDate(offset + (nights ?? 2), now) }))
      : [{ checkIn, checkOut }];

  if (dataset === 'diverse' && windows.length < 1) {
    errors.push(control('invalid-date', 'DIVERSE_DATE_OFFSETS produced no usable stay windows'));
  }

  // 6. Writes, payment and generator ------------------------------------------
  const remote = flags.remote === true || asBool(env.LOADTEST_REMOTE) || asBool(env.REMOTE);
  const payRequested = flags.pay === true || asBool(env.PAY_NOW);
  const writes = suite?.writes === true;

  // 6b. Contention case and fixture -------------------------------------------
  const contentionCase = flags.case ?? env.CASE ?? 'last-room';
  const fixturePath = flags.fixture ?? env.FIXTURE ?? null;

  const variant = flags.variant ?? env.VARIANT ?? null;
  if (variant !== null && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(String(variant))) {
    errors.push(
      control('invalid-variant', 'variant must be 1-40 characters of letters, digits, dot, dash or underscore')
    );
  }

  const providerMode = flags['provider-mode'] ?? env.PROVIDER_MODE ?? 'not-recorded';
  if (!['not-recorded', 'stripe-test', 'stripe', 'simulator'].includes(providerMode)) {
    errors.push(
      control(
        'invalid-provider-mode',
        'provider mode must be not-recorded, stripe-test, stripe or simulator'
      )
    );
  }
  const providerSimulatorVersion =
    providerMode === 'simulator' ? env.PROVIDER_SIMULATOR_VERSION ?? null : null;

  if (suiteName === 'contention') {
    if (!CONTENTION_SUITE_CASES.includes(contentionCase) && contentionCase !== 'all') {
      errors.push(
        control(
          'invalid-case',
          `unknown contention case "${contentionCase}"; use ${[...CONTENTION_SUITE_CASES, 'all'].join(', ')}`
        )
      );
    }
    if (!fixturePath) {
      errors.push(
        control(
          'missing-fixture',
          'the contention suite needs --fixture loadtest/fixtures/generated/<id>.json (see prepare-fixtures.sh)'
        )
      );
    }
  } else if (suiteName === 'refund') {
    if (!fixturePath) {
      errors.push(
        control(
          'missing-fixture',
          'the refund suite needs --fixture loadtest/fixtures/generated/financial-<id>.json (see prepare-financial-fixtures.mjs)'
        )
      );
    }
    if (targetName !== 'local') {
      errors.push(
        control(
          'refund-target',
          'the refund suite is lab-only: pass --target local (it needs the provider simulator and the local SQL verifier)'
        )
      );
    }
    if (flags.case !== undefined) {
      errors.push(control('invalid-case', '--case only applies to the contention suite'));
    }
  } else if (flags.case !== undefined) {
    errors.push(control('invalid-case', '--case only applies to the contention suite'));
  }

  if (payRequested && suiteName !== 'funnel') {
    errors.push(control('invalid-payment', '--pay only applies to the funnel suite'));
  }
  if (payRequested && remote) {
    errors.push(
      control('invalid-payment', '--remote cannot pay: the Stripe key must stay on the machine running k6')
    );
  }

  const stripeConfirmTimeoutS = parseInteger(
    env.STRIPE_CONFIRM_TIMEOUT_S ?? '25',
    'STRIPE_CONFIRM_TIMEOUT_S',
    { min: 5, max: 900 },
    errors
  );

  const stripeKey = env.STRIPE_SECRET_KEY ?? fileEnv.STRIPE_SECRET_KEY ?? '';
  if (payRequested && stripeKey && !String(stripeKey).startsWith('sk_test_')) {
    errors.push(control('invalid-payment', 'refusing --pay with a non-test Stripe key (expected sk_test_...)'));
  }

  const bypassToken = env.BYPASS_TOKEN ?? fileEnv.BYPASS_TOKEN ?? '';
  const authToken = env.AUTH_TOKEN ?? '';

  if (suiteName === 'funnel' && !authToken && !env.LOADTEST_PASSWORD) {
    warnings.push(
      control(
        'no-credentials',
        'the funnel suite needs a guest token: set AUTH_TOKEN or LOADTEST_PASSWORD (run.sh mints one)'
      )
    );
  }
  if (targetName === 'prod' && !bypassToken) {
    warnings.push(
      control(
        'no-bypass-token',
        'no BYPASS_TOKEN resolved: the run will be throttled at 300 requests/15 min unless the target disables the limiter'
      )
    );
  }
  if (profile === 'capacity' && targetName !== 'prod' && !bypassToken) {
    warnings.push(
      control(
        'no-bypass-token',
        'no BYPASS_TOKEN resolved: verify the target can serve the requested rate without the rate limiter'
      )
    );
  }

  // 7. Artifacts ---------------------------------------------------------------
  const image = flags.image ?? env.K6_IMAGE ?? DEFAULT_K6_IMAGE;
  if (!/^[\w./-]+:[\w.-]+$/.test(String(image))) {
    errors.push(control('invalid-image', `k6 image must be tagged, got "${image}"`));
  }

  const resultsRoot = path.resolve(
    loadtestDir,
    flags['results-root'] ?? env.RESULTS_ROOT ?? 'results'
  );
  const runId =
    flags['run-id'] ??
    env.RUN_ID ??
    (suiteName === 'contention'
      ? `contention-${contentionCase}-${utcStamp(now)}`
      : suiteName === 'refund'
        ? `refund-${utcStamp(now)}`
        : `${suiteName}-${profile}-${utcStamp(now)}`);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(String(runId))) {
    errors.push(
      control('invalid-run-id', 'run id must be 1-100 characters of letters, digits, dot, dash or underscore')
    );
  }

  const experimentPath = flags.experiment ?? env.EXPERIMENT ?? null;
  if (experimentPath && !/\.json$/i.test(experimentPath)) {
    errors.push(control('invalid-experiment', 'experiment definition must be a .json file'));
  }
  if (fixturePath && !/\.json$/i.test(fixturePath)) {
    errors.push(control('invalid-fixture', 'contention fixture must be a .json file'));
  }

  const ok = errors.length === 0;
  const config = ok
    ? {
        schemaVersion: SCHEMA_VERSION,
        createdAt: now.toISOString(),
        runId,
        target: {
          name: targetName,
          baseUrl,
          keycloakUrl,
          productionSecrets: target?.productionSecrets ?? false,
          network,
        },
        suite: { name: suiteName, writes, script: suite?.script ?? null },
        profile,
        variant: variant === null ? null : String(variant),
        provider: {
          mode: providerMode,
          simulatorVersion: providerSimulatorVersion,
        },
        workload: {
          dataset,
          city,
          cities,
          hotelLimit,
          checkIn,
          checkOut,
          windows,
          mix: BROWSING_MIX,
          mixVersion: BROWSING_MIX_VERSION,
        },
        load: {
          vus,
          rate,
          peakRate,
          timeUnit,
          duration,
          holdDuration,
          preAllocatedVUs,
          maxVUs,
          spike,
        },
        payment: {
          enabled: payRequested,
          testModeOnly: true,
          confirmTimeoutS: stripeConfirmTimeoutS,
        },
        contention:
          suiteName === 'contention'
            ? { case: contentionCase, fixture: fixturePath, cases: CONTENTION_SUITE_CASES }
            : null,
        generator: { name: remote ? 'hetzner' : 'local', remote },
        k6: { image: String(image) },
        paths: {
          loadtestDir,
          resultsRoot,
          runDir: path.join(resultsRoot, runId),
        },
        expectations: {
          minSamples:
            (suiteName === 'funnel'
              ? MIN_SAMPLES.funnel
              : suiteName === 'contention'
                ? MIN_SAMPLES.contention
                : MIN_SAMPLES[profile]) ?? 200,
          acceptancePolicyVersion: ACCEPTANCE_POLICY_VERSION,
        },
        preflight: flags['no-preflight'] !== true && !asBool(env.SKIP_PREFLIGHT),
        dryRun: flags['dry-run'] === true,
        describe: flags.describe === true,
        experiment: experimentPath,
        fixture: fixturePath,
        secrets: {
          productionFallback: target?.productionSecrets === true,
          bypassToken: Boolean(bypassToken),
          authToken: Boolean(authToken),
          stripeKey: Boolean(stripeKey),
        },
      }
    : null;

  return { ok, config, errors, warnings };
}

/**
 * The environment handed to k6. Never contains secrets: those are forwarded by
 * name (`docker run -e AUTH_TOKEN`) so they stay out of argv and artifacts.
 */
export function toK6Env(config) {
  const env = {
    RUN_ID: config.runId,
    SUITE: config.suite.name,
    PROFILE: config.profile,
    TARGET: config.target.name,
    BASE_URL: config.target.baseUrl,
    KEYCLOAK_URL: config.target.keycloakUrl,
    DATASET: config.workload.dataset,
    CITY: config.workload.city,
    CITIES: config.workload.cities.join(','),
    HOTEL_LIMIT: String(config.workload.hotelLimit),
    CHECK_IN: config.workload.checkIn,
    CHECK_OUT: config.workload.checkOut,
    WINDOWS: JSON.stringify(config.workload.windows),
    PEAK_VUS: String(config.load.vus),
    DURATION: config.load.duration ?? '',
    MIN_SAMPLES: String(config.expectations.minSamples),
    HOSTS_JSON: JSON.stringify(config.target.network?.hosts ?? {}),
    ALLOW_WRITES: config.suite.writes ? 'true' : 'false',
    PAY_NOW: config.payment.enabled ? 'true' : 'false',
  };

  if (config.suite.name === 'read' && config.profile === 'baseline') {
    env.HOLD_DURATION = config.load.holdDuration ?? '8m';
  }
  if (['capacity', 'soak', 'spike', 'recovery'].includes(config.profile)) {
    env.RATE = String(config.load.rate);
    env.TIME_UNIT = config.load.timeUnit;
    env.PREALLOCATED_VUS = String(config.load.preAllocatedVUs);
    env.MAX_VUS = String(config.load.maxVUs);
  }
  env.STRIPE_CONFIRM_TIMEOUT_S = String(config.payment.confirmTimeoutS);
  if (config.profile === 'spike' && config.load.spike) {
    env.PEAK_RATE = String(config.load.peakRate);
    env.SPIKE_RAMP_SECONDS = String(config.load.spike.rampSeconds);
    env.SPIKE_PEAK_SECONDS = String(config.load.spike.peakSeconds);
    env.SPIKE_RECOVERY_SECONDS = String(config.load.spike.recoverySeconds);
  }
  if (config.suite.name === 'contention' && config.contention) {
    env.CASE = config.contention.case;
    env.FIXTURE = config.contention.fixture ?? '';
  }

  for (const [key, value] of Object.entries(env)) {
    if (typeof value === 'string' && /[\r\n]/.test(value)) {
      throw new Error(`toK6Env: ${key} must not contain a newline`);
    }
  }
  return env;
}

/** Planned actions and impacts for `--dry-run`. No network, no side effects. */
export function planFor(config) {
  const steps = [];
  const impacts = [];
  const { target, suite, profile, load, workload, generator } = config;

  steps.push({
    action: 'resolve',
    detail: `${suite.name}/${profile} \u2192 ${target.name} (${target.baseUrl})`,
  });

  if (generator.remote) {
    steps.push({
      action: 'create-generator',
      detail: `1 ephemeral Hetzner server (${config.k6.image}), deleted on exit`,
    });
    impacts.push('cloud: one Hetzner server is created and deleted');
  }

  if (config.profile === 'capacity') {
    steps.push({
      action: 'run-k6',
      detail:
        `constant-arrival-rate ${load.rate}/${load.timeUnit} for ${load.duration} ` +
        `(preAllocatedVUs ${load.preAllocatedVUs}, maxVUs ${load.maxVUs})`,
    });
    impacts.push(
      `API: ~${Math.round((load.rate ?? 0) * (durationSeconds(load.duration ?? '0s') || 0))} requests, ` +
        'no writes'
    );
  } else if (config.profile === 'soak') {
    steps.push({
      action: 'run-k6',
      detail: `constant-arrival-rate ${load.rate}/${load.timeUnit} for ${load.duration}`,
    });
    steps.push({
      action: 'observe',
      detail: 'phase markers extracted from console.log \u2192 phases.json',
    });
    impacts.push(`API: sustained anonymous reads for ${load.duration}`);
  } else if (config.profile === 'spike') {
    steps.push({
      action: 'run-k6',
      detail:
        `ramping-arrival-rate ${load.rate} \u2192 ${load.peakRate}/${load.timeUnit}, ` +
        `peak held ${load.spike.peakSeconds}s, then recovery observation`,
    });
    steps.push({
      action: 'observe',
      detail: 'phase markers extracted from console.log \u2192 phases.json',
    });
    impacts.push('API: a bounded overload window above the normal rate');
  } else if (config.profile === 'recovery') {
    steps.push({
      action: 'run-k6',
      detail: `constant-arrival-rate ${load.rate}/${load.timeUnit} for ${load.duration}`,
    });
    steps.push({
      action: 'observe',
      detail: 'phase markers extracted from console.log \u2192 phases.json',
    });
    impacts.push(
      'API: moderate sustained load; the fault action (e.g. restarting one replica) is a separate operator step'
    );
  } else if (profile === 'smoke') {
    steps.push({ action: 'run-k6', detail: 'constant-vus 2 for 20s' });
    impacts.push('API: a few dozen read requests');
  } else if (suite.name === 'refund') {
    steps.push({
      action: 'run-k6',
      detail: 'cancel every confirmed fixture booking once (shared-iterations)',
    });
    steps.push({
      action: 'verify',
      detail:
        'bookings, refunds, ledger and provider journal \u2192 verification.json (independent of the cancellation service)',
    });
    impacts.push('database: cancels paid fixture bookings and queues real refund obligations');
    impacts.push('provider: lab simulator refunds; one external effect per obligation');
  } else if (suite.name === 'contention') {
    steps.push({
      action: 'run-k6',
      detail: `contention case "${config.contention.case}" with the fixture identities`,
    });
    steps.push({
      action: 'verify',
      detail: 'read-only inventory/booking reconciliation \u2192 verification.json',
    });
    impacts.push('database: competing holds/bookings on fixture-owned rows, scoped to the fixture');
    impacts.push('failures: verification runs even when k6 fails and decides the final exit code');
  } else if (suite.name === 'funnel') {
    steps.push({ action: 'run-k6', detail: `constant-vus 1 for ${load.duration}` });
    impacts.push('database: creates holds and pending bookings (cleanup required)');
    if (config.payment.enabled) {
      impacts.push('payments: confirms each booking with a Stripe test card');
    }
  } else {
    steps.push({
      action: 'run-k6',
      detail: `ramping-vus 1\u2192${load.vus}, ${load.holdDuration} at peak`,
    });
    impacts.push('API: thousands of anonymous read requests');
  }

  steps.push({
    action: 'write-artifacts',
    detail:
      `${config.paths.runDir}/{manifest.json,summary.json,console.log}` +
      (suite.name === 'contention' || suite.name === 'refund' ? ',verification.json' : '') +
      (['soak', 'spike', 'recovery'].includes(profile) ? ',phases.json' : ''),
  });

  return {
    runId: config.runId,
    target: target.name,
    baseUrl: target.baseUrl,
    suite: suite.name,
    profile,
    dataset: workload.dataset,
    workload: {
      cities: workload.cities,
      windows: workload.windows,
      mix: workload.mix,
    },
    load,
    payment: config.payment,
    generator: generator.name,
    preflight: config.preflight,
    resultDir: config.paths.runDir,
    steps,
    impacts,
    secrets: config.secrets,
  };
}

/** Readable `--describe` output. Deliberately prints no secret values. */
export function describeConfig(config, warnings = []) {
  const plan = planFor(config);
  const lines = [];
  const warn = (message) => lines.push(`  ! ${message}`);

  lines.push('');
  lines.push('TravelNest load test — resolved configuration (dry run)');
  lines.push('────────────────────────────────────────────────────────');
  lines.push(`run id       ${plan.runId}`);
  lines.push(`target       ${plan.target} (${plan.baseUrl})`);
  lines.push(`suite        ${plan.suite}`);
  lines.push(`profile      ${plan.profile}`);
  lines.push(`dataset      ${plan.dataset} (${plan.workload.cities.join(', ')})`);
  lines.push(
    `windows      ${plan.workload.windows.map((window) => `${window.checkIn}→${window.checkOut}`).join(', ')}`
  );
  const hostAlias = Object.entries(config.target.network?.hosts ?? {});
  if (hostAlias.length > 0) {
    lines.push(`host alias   ${hostAlias.map(([host, ip]) => `${host} → ${ip}`).join(', ')}`);
  }

  if (config.profile === 'capacity') {
    lines.push(
      `load         ${config.load.rate}/${config.load.timeUnit} for ${config.load.duration} ` +
        `(preAllocatedVUs ${config.load.preAllocatedVUs}, maxVUs ${config.load.maxVUs})`
    );
  } else if (config.profile === 'smoke') {
    lines.push('load         2 VUs for 20s');
  } else if (['soak', 'spike', 'recovery'].includes(config.profile)) {
    const spikeDetail =
      config.profile === 'spike'
        ? ` (peak ${config.load.peakRate}/${config.load.timeUnit} for ${config.load.spike.peakSeconds}s, ` +
          `then ${config.load.spike.recoverySeconds}s recovery observation)`
        : '';
    lines.push(
      `load         ${config.load.rate}/${config.load.timeUnit} for ${config.load.duration}${spikeDetail}`
    );
  } else if (config.suite.name === 'contention') {
    lines.push(`load         contention case "${config.contention.case}" (one bounded attempt window)`);
    lines.push(`fixture      ${config.contention.fixture}`);
  } else if (config.suite.name === 'refund') {
    lines.push(`load         every confirmed booking in ${config.fixture} (one cancellation each)`);
  } else if (config.suite.name === 'funnel') {
    lines.push(`load         1 VU for ${config.load.duration}`);
  } else {
    lines.push(
      `load         peak ${config.load.vus} VUs, ${config.load.holdDuration} at peak ` +
        `(total ~${config.load.duration})`
    );
  }

  lines.push(`generator    ${plan.generator}`);
  lines.push(`preflight    ${plan.preflight ? 'on' : 'off'}`);
  lines.push(`artifacts    ${plan.resultDir}/`);
  lines.push(
    `secrets      bypass=${config.secrets.bypassToken ? 'yes' : 'no'} ` +
      `auth=${config.secrets.authToken ? 'yes' : 'no'} ` +
      `stripeTestKey=${config.secrets.stripeKey ? 'yes' : 'no'} ` +
      `prodFallback=${config.secrets.productionFallback ? 'yes' : 'no'}`
  );

  lines.push('');
  lines.push('planned steps');
  for (const step of plan.steps) lines.push(`  - ${step.action}: ${step.detail}`);

  lines.push('');
  lines.push('planned impact');
  for (const impact of plan.impacts) lines.push(`  - ${impact}`);

  if (warnings.length > 0) {
    lines.push('');
    lines.push('warnings');
    for (const warning of warnings) warn(warning.message);
  }

  lines.push('');
  lines.push('dry run: nothing was started (no HTTP, no token, no Docker, no VM).');
  lines.push('');
  return lines.join('\n');
}
