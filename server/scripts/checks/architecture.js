/* eslint-disable no-console */
/**
 * Architecture guardrails (ratchet).
 *
 * The backend is a modular monolith (see wiki/Modular-Monolith.md) built on top
 * of a legacy MVC layer. The intended rules are:
 *
 *   1. A module's internals are private. Cross-module access must go through
 *      `@modules/<name>` (the public index), never `@modules/<name>/<subpath>`.
 *   2. Layers only depend "downwards": controller -> service -> repository ->
 *      model. In particular controllers must not talk to the DB directly, and
 *      services must not reach around repositories to Sequelize.
 *   3. No file grows into a god object. Big files are where coupling hides.
 *
 * Module boundaries, layering, and retired aliases are hard failures. Existing
 * large files are ratcheted against the committed size baseline. Lower that
 * baseline as files shrink; never raise it casually.
 *
 * Run with `npm run arch:check`.
 */
const fs = require('fs');
const path = require('path');

const SERVER_ROOT = path.resolve(__dirname, '../..');
const BASELINE_PATH = path.join(__dirname, 'architecture-baseline.json');

/** A file bigger than this is a god-file candidate. */
const MAX_FILE_LINES = 400;
/** A baselined god-file may drift up by this many lines before failing. */
const GOD_FILE_SLACK = 20;

/** Directories that are not application source. */
const SKIP_DIRS = new Set([
  'node_modules',
  'coverage',
  'logs',
  '__tests__',
  'seeders',
  'scripts',
  'docs',
  'infra',
  'public',
  'assets',
  '.cache',
  '.git',
]);

/** Path fragments (relative to server/) to skip even inside scanned dirs. */
const SKIP_FRAGMENTS = ['minio-data'];

/** Retired aliases must not reintroduce the old shared root folders. */
const REMOVED_ALIASES =
  /^@(config|models|utils|helpers|constants|middlewares|bff|repositories|services)(\/|$)/;

/** `@modules/<name>/<anything>` is a cross-module internal import. */
const CROSS_MODULE_INTERNAL = /^@modules\/[^/]+\/.+/;

/** Enforce the concrete controller/service/repository layout. */
function moduleLayerViolation(relPath, specifier) {
  if (!relPath.startsWith('modules/')) return null;

  const target = specifier.startsWith('.')
    ? path.posix.normalize(path.posix.join(path.posix.dirname(relPath), specifier))
    : specifier;
  const isModel = /\/models(\/|$)/.test(target);

  if (relPath.endsWith('.controller.js')) {
    const isDataAccess =
      isModel ||
      /\/repositories(\/|$)/.test(target) ||
      /\.repository(?:\.js)?$/.test(target) ||
      /^@platform\/database(\/|$)/.test(target);
    if (isDataAccess) return 'module controller -> data access';
  }

  if (/^modules\/[^/]+\/services\//.test(relPath) && isModel) {
    return 'module service -> model';
  }

  return null;
}

function walk(dir, files) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue;
      if (SKIP_FRAGMENTS.some((fragment) => full.includes(fragment))) continue;
      walk(full, files);
    } else if (entry.name.endsWith('.js') && !entry.name.endsWith('.test.js')) {
      files.push(full);
    }
  }
  return files;
}

function toRel(absolute) {
  return path.relative(SERVER_ROOT, absolute).split(path.sep).join('/');
}

function importsOf(source) {
  const specifiers = [];
  const requirePattern = /require\(\s*['"]([^'"]+)['"]\s*\)/g;
  let match;
  while ((match = requirePattern.exec(source)) !== null) {
    specifiers.push(match[1]);
  }
  return specifiers;
}

function collect() {
  const files = walk(SERVER_ROOT, []);
  const crossModule = [];
  const blocking = [];
  const godFiles = {};

  for (const absolute of files) {
    const relPath = toRel(absolute);
    const source = fs.readFileSync(absolute, 'utf8');
    const specifiers = importsOf(source);

    for (const specifier of specifiers) {
      const moduleViolation = moduleLayerViolation(relPath, specifier);
      if (moduleViolation) {
        blocking.push({ key: moduleViolation, file: relPath, specifier });
      }
      if (CROSS_MODULE_INTERNAL.test(specifier)) {
        crossModule.push({ file: relPath, specifier });
      }
      if (REMOVED_ALIASES.test(specifier)) {
        blocking.push({ key: 'removed shared alias', file: relPath, specifier });
      }
    }

    const lineCount = source.split('\n').length;
    if (lineCount > MAX_FILE_LINES) {
      godFiles[relPath] = lineCount;
    }
  }

  return { crossModule, blocking, godFiles };
}

function loadBaseline() {
  if (!fs.existsSync(BASELINE_PATH)) {
    return null;
  }
  return JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
}

function writeBaseline(current) {
  const payload = {
    $comment:
      'Architecture debt baseline for scripts/checks/architecture.js. Lower these numbers as debt is paid down; never raise them without review.',
    godFiles: Object.fromEntries(Object.entries(current.godFiles).sort()),
  };
  fs.writeFileSync(BASELINE_PATH, `${JSON.stringify(payload, null, 2)}\n`);
  console.log(`Wrote baseline to ${toRel(BASELINE_PATH)}`);
}

function report(current, baseline) {
  const failures = [];

  // Rule 1: hard, must stay at zero.
  if (current.crossModule.length > 0) {
    failures.push(
      `Cross-module internal imports (${current.crossModule.length}). ` +
        'Import the module public index instead, e.g. @modules/booking'
    );
    for (const violation of current.crossModule) {
      console.log(`  x ${violation.file} -> ${violation.specifier}`);
    }
  }

  // Rule 1b: blocked couplings, hard zero.
  if (current.blocking.length > 0) {
    failures.push(
      `Blocked module couplings (${current.blocking.length}). ` +
        'Use the current aliases; keep controllers on services and services on repositories.'
    );
    for (const item of current.blocking) {
      console.log(`  x ${item.file} -> ${item.specifier}  (${item.key})`);
    }
  }

  // Rule 3: god files, ratcheted.
  console.log('\nGod files > 400 lines (current / baseline):');
  const baselinedGodFiles = baseline.godFiles || {};
  let godFileFailures = 0;
  for (const [relPath, loc] of Object.entries(current.godFiles).sort((a, b) => b[1] - a[1])) {
    const allowed = baselinedGodFiles[relPath];
    if (allowed === undefined) {
      console.log(`  NEW        ${String(loc).padStart(4)} (unbaselined)  ${relPath}`);
      failures.push(`${relPath} is ${loc} lines and is not in the baseline`);
      godFileFailures += 1;
    } else if (loc > allowed + GOD_FILE_SLACK) {
      console.log(`  GREW       ${String(loc).padStart(4)} / ${allowed}  ${relPath}`);
      failures.push(`${relPath} grew from ${allowed} to ${loc} lines`);
      godFileFailures += 1;
    } else {
      console.log(`  ok         ${String(loc).padStart(4)} / ${allowed}  ${relPath}`);
    }
  }
  if (godFileFailures === 0) {
    console.log('  (no new or growing god files)');
  }

  const fixed = Object.keys(baselinedGodFiles).filter((key) => !(key in current.godFiles));
  if (fixed.length > 0) {
    console.log(`\nFixed (now under ${MAX_FILE_LINES} lines; run \`npm run arch:baseline\`):`);
    fixed.forEach((key) => console.log(`  - ${key}`));
  }

  return failures;
}

function main() {
  const current = collect();

  if (process.argv.includes('--update-baseline')) {
    writeBaseline(current);
    return;
  }

  const baseline = loadBaseline();
  if (!baseline) {
    console.error(
      'No baseline found. Generate it with `npm run arch:baseline` and commit the result.'
    );
    process.exit(1);
  }

  console.log('Architecture check\n==================');
  const failures = report(current, baseline);

  if (failures.length > 0) {
    console.error(`\nAt least one architecture rule regressed (${failures.length}):`);
    failures.forEach((failure) => console.error(`  - ${failure}`));
    console.error(
      '\nFix the code, or (if the debt is intentional and reviewed) run `npm run arch:baseline`.'
    );
    process.exit(1);
  }

  console.log('\nArchitecture check passed.');
}

main();
