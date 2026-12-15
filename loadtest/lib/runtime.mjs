/**
 * Node-only helpers for the load-test CLIs. Not imported by k6.
 *
 * The database is reached only through `server/scripts/infra/mysql.sh`, the
 * project's existing wrapper (it reads the same env file the API uses). Every
 * fixture value is validated before it reaches a SQL string; see
 * lib/fixtures/fixture-sql.mjs.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const LIB_DIR = path.dirname(fileURLToPath(import.meta.url));
export const LOADTEST_DIR = path.resolve(LIB_DIR, '..');
export const REPO_ROOT = path.resolve(LOADTEST_DIR, '..');

const MYSQL_SCRIPT = path.join(REPO_ROOT, 'server/scripts/infra/mysql.sh');

/**
 * `--flag value`, `--flag=value`, boolean flags. Returns `{ flags, error }`.
 * `booleans` lists flags that take no value.
 */
export function parseFlags(argv, { booleans = [] } = {}) {
  const flags = {};
  const booleanSet = new Set(booleans);

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith('--')) return { error: `unexpected argument: ${arg}` };

    const eq = arg.indexOf('=');
    const name = eq === -1 ? arg.slice(2) : arg.slice(2, eq);

    if (booleanSet.has(name)) {
      if (eq !== -1) return { error: `--${name} does not take a value` };
      flags[name] = true;
      continue;
    }

    let value = eq === -1 ? argv[index + 1] : arg.slice(eq + 1);
    if (value === undefined) return { error: `--${name} needs a value` };
    if (eq === -1) index += 1;
    flags[name] = value;
  }

  return { flags };
}

export function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8'));
}

export function writeJson(filePath, value, { mode = 0o644 } = {}) {
  writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, { mode });
}

/** Run SQL through the project's mysql wrapper. Returns trimmed stdout. */
export function runMysql(sql, { envFile } = {}) {
  const result = spawnSync('bash', [MYSQL_SCRIPT, '-N', '-B'], {
    cwd: REPO_ROOT,
    input: sql,
    encoding: 'utf8',
    env: {
      ...process.env,
      ENV_FILE: envFile ?? process.env.LOADTEST_MYSQL_ENV_FILE ?? 'server/.env.development',
    },
  });

  if (result.status !== 0) {
    const reason = (result.stderr || result.stdout || '').trim();
    throw new Error(`mysql failed (${result.status}): ${reason}`);
  }
  return result.stdout.trim();
}

/** Parse `-N -B` output (tab separated, one row per line). */
export function parseRows(output, columns) {
  const rows = [];
  for (const line of output.split('\n')) {
    if (line.trim() === '') continue;
    const values = line.split('\t');
    const row = {};
    columns.forEach((column, index) => {
      const value = values[index];
      row[column] = value === '\\N' ? null : value;
    });
    rows.push(row);
  }
  return rows;
}

export function dockerEnvValue(container, key) {
  return execFileSync('docker', ['exec', container, 'printenv', key], {
    encoding: 'utf8',
  }).trim();
}

export function requireFlag(flags, name, message) {
  if (!flags[name]) throw new Error(message ?? `--${name} is required`);
  return flags[name];
}

export function printAndExit(lines, code = 0) {
  const text = Array.isArray(lines) ? lines.filter(Boolean).join("\n") : String(lines ?? "");
  process.stdout.write(`${text}\n`);
  process.exitCode = code;
}
