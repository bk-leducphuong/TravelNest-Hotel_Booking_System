#!/usr/bin/env node
/**
 * Run the lab payment-provider simulator.
 *
 *   PROVIDER_SIM_ALLOW=1 node loadtest/provider-sim/server.mjs \
 *     --state-dir /tmp/tn-provider --port 4242 --scenario loadtest/provider-sim/scenarios/healthy.json
 *
 * It binds 127.0.0.1 by default and refuses to start without the explicit
 * `PROVIDER_SIM_ALLOW=1` (or `--allow-lab`) opt-in. Point the application at it
 * with STRIPE_API_BASE + STRIPE_SIMULATOR_ALLOW=1; the config seam refuses
 * simulator mode when NODE_ENV=production.
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createProviderSimulator, SIM_VERSION } from "./create-server.mjs";
import { parseFlags } from "../lib/runtime.mjs";

function usage(message) {
  if (message) process.stderr.write(`provider-sim: ${message}\n`);
  process.stderr.write(
    "usage: server.mjs --state-dir <dir> [--port 4242] [--host 127.0.0.1]\n" +
      "         [--scenario <json>] [--allow-lab]\n",
  );
  process.exitCode = 2;
  return 2;
}

const { flags, error } = parseFlags(process.argv.slice(2), {
  booleans: ["allow-lab", "help"],
});
if (error) {
  usage(error);
  process.exit(2);
}
if (flags.help) {
  usage();
  process.exit(0);
}
if (!flags["state-dir"]) {
  usage("--state-dir is required");
  process.exit(2);
}
if (process.env.PROVIDER_SIM_ALLOW !== "1" && flags["allow-lab"] !== true) {
  process.stderr.write(
    "provider-sim: refusing to start without PROVIDER_SIM_ALLOW=1 or --allow-lab; this is a lab-only service\n",
  );
  process.exit(2);
}

let scenario = {};
if (flags.scenario) {
  const file = path.resolve(flags.scenario);
  if (!existsSync(file)) {
    usage(`scenario file not found: ${file}`);
    process.exit(2);
  }
  try {
    scenario = JSON.parse(readFileSync(file, "utf8"));
  } catch (parseError) {
    usage(`scenario is not valid JSON: ${parseError.message}`);
    process.exit(2);
  }
}

const port = flags.port === undefined ? 4242 : Number(flags.port);
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  usage(`--port must be an integer between 0 and 65535`);
  process.exit(2);
}

const simulator = createProviderSimulator({
  stateDir: path.resolve(flags["state-dir"]),
  scenario,
  host: flags.host ?? "127.0.0.1",
  port,
});

const url = await simulator.listen();
process.stdout.write(
  `provider-sim ${SIM_VERSION} listening on ${url}\n` +
    `  state   ${simulator.store.statePath}\n` +
    `  journal ${simulator.store.journalPath}\n` +
    `  webhook ${simulator.webhooks.enabled ? simulator.webhooks.url : "disabled"}\n`,
);

let closing = false;
async function shutdown(signal) {
  if (closing) return;
  closing = true;
  process.stdout.write(`provider-sim: ${signal}, closing\n`);
  await simulator.close();
  process.exit(0);
}
["SIGTERM", "SIGINT"].forEach((signal) => {
  process.once(signal, () => shutdown(signal));
});
