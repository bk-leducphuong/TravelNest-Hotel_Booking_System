#!/usr/bin/env node
/**
 * Run one refund attempt against the configured isolated database/provider.
 *
 *   DB_NAME=... STRIPE_API_BASE=... node loadtest/scripts/verify/process-refund.mjs \
 *     --refund-id <uuid> --json
 *
 * Used by the lease-race case to invoke two attempts concurrently. It is a lab
 * tool, not a public endpoint: it calls the same application service the worker
 * calls and prints only the resulting status.
 */

import { createRequire } from "node:module";
import path from "node:path";
import { parseFlags, printAndExit, requireFlag } from "../../lib/runtime.mjs";

const require = createRequire(import.meta.url);
const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..", "..");
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const { flags, error } = parseFlags(process.argv.slice(2), {
  booleans: ["help", "json"],
});
if (error) {
  process.stderr.write(`process-refund: ${error}\n`);
  process.exit(2);
}
if (flags.help) {
  printAndExit("usage: process-refund.mjs --refund-id <uuid> [--json]");
  process.exit(0);
}
const refundId = requireFlag(flags, "refund-id", "--refund-id is required");
if (!UUID_RE.test(refundId)) {
  process.stderr.write("process-refund: --refund-id must be a UUID\n");
  process.exit(2);
}

process.env.NODE_ENV = process.env.NODE_ENV || "development";
require(path.join(REPO_ROOT, "server/register-aliases"));
const {
  processRefundAttempt,
} = require("@modules/payment/services/processRefundAttempt");
const sequelize = require("@platform/database/connection");

try {
  const result = await processRefundAttempt({ refundId });
  const output = {
    refundId,
    claimed: Boolean(result),
    status: result?.status ?? null,
    providerRefundId: result?.provider_refund_id ?? null,
  };
  if (flags.json) process.stdout.write(`${JSON.stringify(output)}\n`);
  else {
    process.stdout.write(
      `refund ${refundId}: claimed=${output.claimed} status=${output.status ?? "n/a"}\n`,
    );
  }
} catch (error) {
  process.stderr.write(
    `process-refund: ${error.code ?? error.name}: ${error.message}\n`,
  );
  process.exitCode = 1;
} finally {
  await sequelize.close().catch(() => {});
  process.exit(process.exitCode ?? 0);
}
