/**
 * The anonymous browsing iteration.
 *
 * One iteration = one measured API request. Think time is the profile's choice:
 * the ramping-VU baseline keeps it (humans pause between pages), while the
 * arrival-rate capacity profile drops it so the executor, not a sleep, decides
 * the request rate.
 */

import { sleep } from 'k6';
import exec from 'k6/execution';
import { selectBrowsingRequest } from '../../lib/mix.mjs';
import { expectRead } from '../lib/http.js';

export function runBrowsingIteration({ client, targets, windows, thinkTime = true }) {
  const iteration = exec.scenario.iterationInTest;
  const request = selectBrowsingRequest({ iteration, targets, windows });

  expectRead(client.get(request.path, request.name), request.name);

  if (thinkTime) {
    // Keeps VUs from hammering in lockstep, which would inflate the tail with
    // thundering-herd artefacts rather than server cost.
    sleep(0.5 + Math.random() * 1.5);
  }
}
