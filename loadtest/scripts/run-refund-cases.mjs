#!/usr/bin/env node
/**
 * Focused P5 financial cases.
 *
 *   node loadtest/scripts/run-refund-cases.mjs --case duplicate-cancel \
 *     --fixture financial-<id>.json --base-url http://localhost:3200 \
 *     --mysql-env-file /tmp/isolated.env
 *
 * The suite is intentionally separate from the k6 independent-cancellation run:
 * these cases need controlled concurrency or timing, not a rate sweep. Each case
 * uses one prepared paid booking and the independent refund verifier.
 */

import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  parseFlags,
  printAndExit,
  readJson,
  requireFlag,
  writeJson,
} from "../lib/runtime.mjs";
import { validateFinancialFixture } from "../lib/financial-fixture.mjs";
import { parseJournal } from "../lib/provider-journal.mjs";

const BOOLEANS = ["help", "dry-run"];
const CASES = ["duplicate-cancel", "lost-response"];

function usage(message) {
  if (message) process.stderr.write(`run-refund-cases: ${message}\n`);
  process.stderr.write(
    "usage: run-refund-cases.mjs --case duplicate-cancel --fixture FILE\n" +
      "         --base-url URL [--token TOKEN] [--mysql-env-file FILE]\n" +
      "         [--concurrency 5] [--out-dir DIR] [--dry-run]\n",
  );
  process.exitCode = 2;
  return 2;
}

function tokenFromEnvironment(fixture) {
  if (process.env.AUTH_TOKEN) return process.env.AUTH_TOKEN;
  const identity = fixture.identities?.[0];
  const username = identity?.username ?? process.env.LOADTEST_USERNAME;
  const password = identity?.password ?? process.env.LOADTEST_PASSWORD;
  if (!username || !password) return null;
  const keycloak = fixture.keycloak ?? {};
  return execFileSync(path.resolve(import.meta.dirname, "get-token.sh"), [], {
    encoding: "utf8",
    env: {
      ...process.env,
      KEYCLOAK_URL: keycloak.url ?? "http://localhost:8080",
      KEYCLOAK_REALM: keycloak.realm ?? "travelnest",
      CLIENT_ID: keycloak.clientId ?? "travelnest-loadtest",
      LOADTEST_USERNAME: username,
      LOADTEST_PASSWORD: password,
    },
  }).trim();
}

function apiClient({ baseUrl, token }) {
  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`,
  };
  return async (method, route, body) => {
    const response = await fetch(`${baseUrl}${route}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const parsed = await response.json().catch(() => null);
    return { status: response.status, body: parsed };
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForRefund(api, bookingId, deadlineMs) {
  let latest = null;
  while (Date.now() < deadlineMs) {
    const response = await api("GET", `/api/v1/bookings/${bookingId}/refund`);
    latest = response.body?.data ?? null;
    const status = latest?.refund?.status;
    if (status === "succeeded" || status === "failed") return latest;
    await sleep(2000);
  }
  return latest;
}

async function duplicateCancel({ api, booking, concurrency }) {
  const quote = await api(
    "GET",
    `/api/v1/bookings/${booking.id}/cancellation-quote`,
  );
  if (quote.status !== 200 || !quote.body?.data?.quoteId) {
    throw new Error(
      `cancellation quote failed (${quote.status}): ${quote.body?.error?.message ?? "no quote"}`,
    );
  }
  const quoteBody = quote.body.data;
  if (
    quoteBody.eligibility !== "eligible" ||
    !(Number(quoteBody.refundAmount) > 0)
  ) {
    throw new Error(
      `duplicate-cancel needs an eligible refund; quote is ${quoteBody.eligibility} with amount ${quoteBody.refundAmount}`,
    );
  }

  const responses = await Promise.all(
    Array.from({ length: concurrency }, () =>
      api("DELETE", `/api/v1/bookings/${booking.id}`, {
        quoteId: quoteBody.quoteId,
      }),
    ),
  );

  const outcomes = responses.map((response) => ({
    status: response.status,
    code: response.body?.error?.code ?? null,
    idempotentReplay: response.body?.data?.idempotentReplay === true,
    hasDecision: Boolean(response.body?.data?.decision),
  }));
  const unexpected = outcomes.filter((outcome) => {
    if (outcome.status === 200) return false;
    if (outcome.status === 409) {
      return !["BOOKING_STATUS_CHANGED", "BOOKING_ALREADY_CANCELLED"].includes(
        outcome.code,
      );
    }
    return true;
  });
  const initialSuccesses = outcomes.filter(
    (outcome) => outcome.status === 200 && !outcome.idempotentReplay,
  ).length;
  if (initialSuccesses !== 1) {
    unexpected.push({
      status: "concurrency",
      code: "EXPECTED_ONE_INITIAL_CANCELLATION",
      detail: `${initialSuccesses} non-replay successes`,
    });
  }

  const refund = await waitForRefund(api, booking.id, Date.now() + 60000);

  return {
    case: "duplicate-cancel",
    bookingId: booking.id,
    quote: {
      quoteId: quoteBody.quoteId,
      eligibility: quoteBody.eligibility,
      refundAmount: quoteBody.refundAmount,
    },
    concurrency,
    outcomes,
    unexpected,
    refund,
    ok: unexpected.length === 0,
  };
}

async function lostResponse({ api, booking, fixture }) {
  const quote = await api(
    "GET",
    `/api/v1/bookings/${booking.id}/cancellation-quote`,
  );
  if (quote.status !== 200 || !quote.body?.data?.quoteId) {
    throw new Error(`cancellation quote failed (${quote.status})`);
  }
  const quoteBody = quote.body.data;
  const cancel = await api("DELETE", `/api/v1/bookings/${booking.id}`, {
    quoteId: quoteBody.quoteId,
  });
  if (cancel.status !== 200) {
    throw new Error(
      `cancellation failed (${cancel.status}): ${cancel.body?.error?.code ?? "unknown"}`,
    );
  }

  const refund = await waitForRefund(api, booking.id, Date.now() + 120000);

  let journal = [];
  try {
    journal = parseJournal(readFileSync(fixture.provider.journalPath, "utf8"));
  } catch {
    journal = [];
  }
  const lost = journal.filter(
    (entry) =>
      entry.kind === "effect" &&
      entry.objectType === "refund" &&
      entry.outcome === "accepted-lost-response" &&
      entry.metadata?.booking_id === String(booking.id),
  );
  const effects = journal.filter(
    (entry) =>
      entry.kind === "effect" &&
      entry.objectType === "refund" &&
      entry.metadata?.booking_id === String(booking.id),
  );

  return {
    case: "lost-response",
    bookingId: booking.id,
    quote: {
      eligibility: quoteBody.eligibility,
      refundAmount: quoteBody.refundAmount,
    },
    lostEffects: lost.length,
    providerEffects: effects.length,
    refund,
    ok:
      lost.length === 1 &&
      effects.length === 1 &&
      refund?.refund?.status === "succeeded",
  };
}

async function main(argv) {
  const { flags, error } = parseFlags(argv, { booleans: BOOLEANS });
  if (error) return usage(error);
  if (flags.help) return usage();

  const caseName = requireFlag(flags, "case", "--case is required");
  if (!CASES.includes(caseName)) {
    return usage(`unknown case "${caseName}"; use ${CASES.join(", ")}`);
  }
  const validated = validateFinancialFixture(
    readJson(requireFlag(flags, "fixture", "--fixture is required")),
  );
  if (!validated.ok) {
    process.stderr.write("run-refund-cases: invalid financial fixture\n");
    for (const entry of validated.errors)
      process.stderr.write(`  - ${entry.message}\n`);
    process.exit(2);
  }
  const fixture = validated.fixture;
  const booking = fixture.bookings[0];
  const baseUrl = (flags["base-url"] ?? "http://localhost:3000").replace(
    /\/+$/,
    "",
  );
  const concurrency = Math.max(2, Number(flags.concurrency ?? 5));
  const outDir = path.resolve(
    flags["out-dir"] ??
      path.resolve(
        import.meta.dirname,
        "..",
        "results",
        `refund-case-${caseName}-${Date.now()}`,
      ),
  );
  const token = flags.token ?? tokenFromEnvironment(fixture);

  if (flags["dry-run"]) {
    return printAndExit([
      `refund case plan: ${caseName}`,
      `  fixture     ${fixture.runId} (${fixture.bookings.length} booking(s))`,
      `  booking     ${booking.id}`,
      `  concurrency ${concurrency}`,
      `  artifacts   ${outDir}/`,
      `  token       ${token ? "available" : "MISSING"}`,
    ]);
  }
  if (!token)
    return usage("no token; set AUTH_TOKEN or use a fixture identity");

  const api = apiClient({ baseUrl, token });
  const result =
    caseName === "duplicate-cancel"
      ? await duplicateCancel({ api, booking, concurrency })
      : caseName === "lost-response"
        ? await lostResponse({ api, booking, fixture })
        : null;

  mkdirSync(outDir, { recursive: true });
  writeJson(path.join(outDir, "case.json"), {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    fixtureRunId: fixture.runId,
    ...result,
  });

  const verify = execFileSync(
    process.execPath,
    [
      path.join(import.meta.dirname, "verify-refunds.mjs"),
      "--run-dir",
      outDir,
      "--fixture",
      flags.fixture,
      ...(flags["mysql-env-file"]
        ? ["--mysql-env-file", flags["mysql-env-file"]]
        : []),
    ],
    { encoding: "utf8" },
  );
  process.stdout.write(verify);

  const verification = readJson(path.join(outDir, "verification.json"));
  const passed = result.ok && verification?.ok === true;
  process.stdout.write(
    `case ${caseName}: ${passed ? "PASS" : "FAIL"} -> ${outDir}/case.json\n`,
  );
  process.exit(passed ? 0 : 1);
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`run-refund-cases: ${error.message}\n`);
  process.exitCode = 1;
}
