#!/usr/bin/env node
/**
 * Extract phase markers from a run's console.log into `phases.json`.
 *
 *   node scripts/analysis/extract-phases.mjs --console results/<id>/console.log \
 *     --out results/<id>/phases.json
 *
 * Always exits 0: a run without markers (capacity, baseline) simply produces an
 * empty phase list, and a missing console file is not a run failure.
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parsePhaseMarkers } from '../../lib/analysis/phases.mjs';
import { parseFlags, printAndExit, requireFlag, writeJson } from '../../lib/runtime.mjs';

const { flags, error } = parseFlags(process.argv.slice(2), { booleans: ['help'] });
if (error) {
  process.stderr.write(`extract-phases: ${error}\n`);
  process.exitCode = 2;
} else if (flags.help) {
  printAndExit('usage: extract-phases.mjs --console FILE --out FILE');
} else {
  const consoleFile = requireFlag(flags, 'console', '--console is required');
  const out = requireFlag(flags, 'out', '--out is required');

  const text = existsSync(consoleFile) ? readFileSync(consoleFile, 'utf8') : '';
  const phases = parsePhaseMarkers(text);

  writeJson(path.resolve(out), {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    source: path.basename(consoleFile),
    ...phases,
  });

  if (phases.count === 1) {
    process.stdout.write(`phase marker: ${phases.phases[0].name}\n`);
  } else if (phases.count > 1) {
    process.stdout.write(
      `phase markers: ${phases.count} (${phases.phases.map((phase) => phase.name).join(' → ')}, ` +
        `window ${phases.windowMs}ms)\n`
    );
  }
}
