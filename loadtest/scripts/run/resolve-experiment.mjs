#!/usr/bin/env node
/**
 * Resolve a load-test run description and print it as JSON.
 *
 * `scripts/run.sh` and `scripts/infra/run-on-hetzner.sh` call this and consume the
 * JSON, so a `make ... VAR=value` invocation and the equivalent `run.sh
 * --flag value` cannot resolve differently.
 *
 *   node scripts/run/resolve-experiment.mjs --local --profile capacity --rate 20
 *   node scripts/run/resolve-experiment.mjs --local --smoke --describe
 *   node scripts/run/resolve-experiment.mjs --staging --profile capacity --rate 5 --dry-run
 *
 * Output contract (stdout, always JSON unless --describe):
 *   { ok, config, k6Env, plan, credentialsFile, errors, warnings }
 *
 * Secrets are **never** written to stdout. They go to the file named by
 * `--credentials-file` (mode 0600), which the shell runners read and delete.
 * `config`, `k6Env` and `plan` only carry booleans about which secrets exist.
 *
 * Exit codes: 0 resolved, 2 invalid configuration or usage.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  USAGE,
  describeConfig,
  parseEnvFile,
  planFor,
  probeTarget,
  resolveConfig,
  toK6Env,
} from '../../lib/config/config.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const LOADTEST_DIR = path.resolve(SCRIPT_DIR, '..', "..");
const REPO_ROOT = path.resolve(LOADTEST_DIR, '..');

function readEnvFile(filePath) {
  try {
    return parseEnvFile(readFileSync(filePath, 'utf8'));
  } catch {
    return {};
  }
}

/** `KEY=VALUE` pairs to hand to run.sh. Secrets: never print these. */
function credentialsFor(config, env, fileEnv) {
  const pick = (key) => env[key] ?? fileEnv[key] ?? '';

  return {
    keycloakUrl: config.target.keycloakUrl,
    realm: pick('KEYCLOAK_REALM') || 'travelnest',
    clientId: pick('CLIENT_ID') || 'travelnest-loadtest',
    username: pick('LOADTEST_USERNAME') || 'loadtest@trestay.com',
    password: pick('LOADTEST_PASSWORD'),
    authToken: pick('AUTH_TOKEN'),
    bypassToken: pick('BYPASS_TOKEN'),
    stripeKey: pick('STRIPE_SECRET_KEY'),
  };
}

function main(argv) {
  if (argv.includes('--help') || argv.includes('-h')) {
    process.stdout.write(USAGE);
    return 0;
  }

  const target = probeTarget(argv, process.env);
  const flagValue = (name) => {
    const inline = argv.find((arg) => arg.startsWith(`--${name}=`));
    if (inline) return inline.slice(name.length + 3);
    const index = argv.indexOf(`--${name}`);
    return index === -1 ? undefined : argv[index + 1];
  };

  const baseEnvFile = flagValue('env-file') ?? path.join(LOADTEST_DIR, '.env');
  const envFile = readEnvFile(baseEnvFile);
  const targetEnvFile = readEnvFile(`${baseEnvFile}.${target}`);

  // Prod secrets are a fallback, not a source of truth: they sit below `.env`,
  // `.env.<target>` and the exported environment, and are only ever read when
  // the target really is production.
  let prodSecrets = {};
  if (target === 'prod') {
    const secretsFile =
      flagValue('prod-secrets-file') ?? path.join(REPO_ROOT, 'deploy/k8s/.env.prod');
    prodSecrets = readEnvFile(secretsFile);
    // The prod env file names the API's secret `RATE_LIMIT_BYPASS_TOKEN`; the
    // harness calls it BYPASS_TOKEN. Map the fallback so a prod run is exempt
    // from the limiter without the operator copying the value by hand.
    if (prodSecrets.RATE_LIMIT_BYPASS_TOKEN && !prodSecrets.BYPASS_TOKEN) {
      prodSecrets.BYPASS_TOKEN = prodSecrets.RATE_LIMIT_BYPASS_TOKEN;
    }
  }

  // A shared `.env` carries credentials (guest password, bypass token, Stripe
  // key), not target URLs: otherwise `--local` would inherit the production
  // Keycloak URL and quietly authenticate against prod. Target URLs belong in
  // `.env.<target>`, the exported environment, or a flag.
  const sharedEnvFile = { ...envFile };
  if (target !== 'prod') {
    delete sharedEnvFile.BASE_URL;
    delete sharedEnvFile.KEYCLOAK_URL;
  }

  const fileEnv = { ...prodSecrets, ...sharedEnvFile, ...targetEnvFile };

  const result = resolveConfig({
    argv,
    env: process.env,
    fileEnv,
    loadtestDir: LOADTEST_DIR,
  });

  const errors = [...result.errors];
  const warnings = [...result.warnings];

  if (result.config?.experiment) {
    const experimentPath = path.resolve(REPO_ROOT, result.config.experiment);
    try {
      readFileSync(experimentPath, 'utf8');
    } catch {
      errors.push({
        code: 'missing-experiment',
        message: `experiment definition not found: ${result.config.experiment}`,
      });
    }
  }

  if (result.config?.contention?.fixture) {
    const fixturePath = path.resolve(REPO_ROOT, result.config.contention.fixture);
    try {
      readFileSync(fixturePath, 'utf8');
    } catch {
      errors.push({
        code: 'missing-fixture',
        message:
          `contention fixture not found: ${result.config.contention.fixture} ` +
          '(create one with loadtest/scripts/fixtures/prepare-fixtures.sh)',
      });
    }
  }

  if (!result.ok || errors.length > 0) {
    for (const error of errors) process.stderr.write(`error: ${error.message}\n`);
    process.stderr.write('\nrun with --help for the accepted options\n');
    process.stdout.write(JSON.stringify({ ok: false, errors, warnings }, null, 2));
    return 2;
  }

  const config = result.config;
  const k6Env = toK6Env(config);
  const plan = planFor(config);

  if (config.describe) {
    process.stdout.write(describeConfig(config, warnings));
    return 0;
  }

  // Secrets travel through a 0600 file, never through stdout/argv/a log.
  const credentialsPath = flagValue('credentials-file') ?? null;
  if (credentialsPath) {
    writeFileSync(credentialsPath, JSON.stringify(credentialsFor(config, process.env, fileEnv)), {
      mode: 0o600,
    });
  }

  process.stdout.write(
    JSON.stringify(
      {
        ok: true,
        config,
        k6Env,
        plan,
        credentialsFile: credentialsPath,
        errors: [],
        warnings,
      },
      null,
      2
    )
  );
  return 0;
}

process.exitCode = main(process.argv.slice(2));
