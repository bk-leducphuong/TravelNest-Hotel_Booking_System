#!/usr/bin/env node
/**
 * Validate an experiment definition and print the normalized JSON.
 *
 *   node scripts/run/validate-experiment.mjs experiments/capacity.json
 *
 * Exit 0 valid, 2 invalid. `scripts/run/run-matrix.sh` calls this before creating any
 * generator or sending any request.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { plannedRuns, validateExperiment } from '../../lib/config/experiment.mjs';

const file = process.argv[2];
if (!file) {
  process.stderr.write('usage: validate-experiment.mjs <experiment.json>\n');
  process.exitCode = 2;
} else {
  let raw;
  try {
    raw = JSON.parse(readFileSync(path.resolve(file), 'utf8'));
  } catch (error) {
    process.stderr.write(`cannot read ${file}: ${error.message}\n`);
    process.exitCode = 2;
    raw = null;
  }

  if (raw !== null) {
    const result = validateExperiment(raw);
    if (!result.ok) {
      for (const error of result.errors) process.stderr.write(`error: ${error.message}\n`);
      process.exitCode = 2;
    } else {
      process.stdout.write(
        JSON.stringify({ experiment: result.experiment, runs: plannedRuns(result.experiment) }, null, 2)
      );
    }
  }
}
