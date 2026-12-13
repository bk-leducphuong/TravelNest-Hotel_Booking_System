#!/usr/bin/env node
/**
 * Lab trigger for the real hold-expiry scan handler.
 *
 *   node loadtest/scripts/verify/trigger-hold-scan.mjs --count 3 \
 *     --env-file /tmp/opencode/p4.env
 *
 * This adds N `scan-expired-holds` jobs to the same BullMQ queue the worker
 * consumes. It is used to create genuinely competing scans against one due
 * cohort; it does not call the handler directly and does not release holds
 * itself. Completion is still measured from MySQL by run-hold-expiry.mjs.
 */

import { createRequire } from "node:module";
import path from "node:path";
import { parseFlags, printAndExit, REPO_ROOT } from "../../lib/runtime.mjs";

const require = createRequire(import.meta.url);

const BOOLEANS = ["help", "dry-run"];
const { flags, error } = parseFlags(process.argv.slice(2), { booleans: BOOLEANS });
if (error) {
  printAndExit([`error: ${error}`], 2);
} else if (flags.help) {
  printAndExit([
    "usage: trigger-hold-scan.mjs [--count 2] [--env-file FILE] [--dry-run]",
    "adds real scan-expired-holds jobs to the holdExpiry queue",
  ]);
} else {
  const count = Number(flags.count ?? 2);
  if (!Number.isInteger(count) || count < 1 || count > 20) {
    printAndExit(["error: --count must be an integer 1..20"], 2);
  }

  const envFile = flags["env-file"] ?? process.env.LOADTEST_ENV_FILE;
  if (flags["dry-run"]) {
    printAndExit([
      `hold-scan trigger plan: ${count} job(s)`,
      `  queue   holdExpiry / scan-expired-holds`,
      `  env     ${envFile ?? "server/.env.development"}`,
      "dry run: nothing was enqueued.",
    ]);
  }

  if (envFile) {
    require("dotenv").config({ path: path.resolve(envFile) });
  }
  process.env.NODE_ENV = process.env.NODE_ENV || "development";
  require(path.join(REPO_ROOT, "server/register-aliases"));
  const { Queue } = require("bullmq");
  const config = require("@platform/queues");

  const queue = new Queue("holdExpiry", { connection: config.connection });
  const stamp = Date.now();
  const jobs = [];
  for (let index = 0; index < count; index += 1) {
    const job = await queue.add(
      "scan-expired-holds",
      {},
      {
        jobId: `manual-scan-${stamp}-${index}`,
        removeOnComplete: true,
        removeOnFail: { age: 3600 },
      },
    );
    jobs.push(job.id);
  }
  await queue.close();
  process.stdout.write(
    `enqueued ${jobs.length} scan job(s): ${jobs.join(", ")}\n`,
  );
}
