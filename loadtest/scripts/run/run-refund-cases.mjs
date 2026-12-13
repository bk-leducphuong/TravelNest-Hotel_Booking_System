#!/usr/bin/env node
/**
 * Focused P5 financial cases.
 *
 *   node loadtest/scripts/run/run-refund-cases.mjs --case duplicate-cancel \
 *     --fixture financial-<id>.json --base-url http://localhost:3200 \
 *     --mysql-env-file /tmp/isolated.env
 *
 * The suite is intentionally separate from the k6 independent-cancellation run:
 * these cases need controlled concurrency or timing, not a rate sweep. Each case
 * uses one prepared paid booking and the independent refund verifier.
 */

import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  parseFlags,
  printAndExit,
  readJson,
  requireFlag,
  writeJson,
} from "../../lib/runtime.mjs";
import { validateFinancialFixture } from "../../lib/fixtures/financial-fixture.mjs";
import { parseJournal } from "../../lib/verify/provider-journal.mjs";

const BOOLEANS = ["help", "dry-run"];
const CASES = [
  "duplicate-cancel",
  "lost-response",
  "duplicate-refund",
  "provider-decline",
  "duplicate-webhook",
  "worker-interruption",
  "partial-refund",
  "non-refundable",
];

function usage(message) {
  if (message) process.stderr.write(`run-refund-cases: ${message}\n`);
  process.stderr.write(
    "usage: run-refund-cases.mjs --case <case> --fixture FILE\n" +
      "         --base-url URL [--token TOKEN] [--mysql-env-file FILE]\n" +
      "         [--provider-url URL] [--worker-pid PID]\n" +
      "         [--concurrency 5] [--out-dir DIR] [--dry-run]\n" +
      `cases: ${CASES.join(", ")}\n`,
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
  return execFileSync(path.resolve(import.meta.dirname, "../infra/get-token.sh"), [], {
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

async function controlProvider(providerUrl, scenario) {
  const response = await fetch(`${providerUrl}/__scenario`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(scenario),
  });
  const body = await response.json().catch(() => null);
  if (response.status !== 200) {
    throw new Error(
      `provider scenario control failed (${response.status}): ${body?.error?.message ?? "unknown"}`,
    );
  }
  return body;
}

async function deliverWebhook(providerUrl, payload) {
  const response = await fetch(`${providerUrl}/__webhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const body = await response.json().catch(() => null);
  if (response.status !== 200) {
    throw new Error(
      `provider webhook control failed (${response.status}): ${body?.error?.message ?? "unknown"}`,
    );
  }
  return body;
}

function signalWorker(pid, signal) {
  if (!Number.isInteger(pid) || pid <= 0) {
    throw new Error("--worker-pid is required for this case");
  }
  process.kill(pid, signal);
}

function runProcessRefund(refundId) {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [
        path.join(import.meta.dirname, "../verify/process-refund.mjs"),
        "--refund-id",
        refundId,
        "--json",
      ],
      { env: process.env, cwd: path.resolve(import.meta.dirname, "..", "..", "..") },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("close", (code) =>
      resolve({ code, stdout: stdout.trim(), stderr: stderr.trim() }),
    );
  });
}

async function quoteAndCancel(api, booking) {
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
  return {
    quote: quoteBody,
    cancel,
    quoteStatus: quote.status,
    refundId:
      cancel.body?.data?.refund?.refundId ??
      cancel.body?.data?.decision?.refundId ??
      null,
  };
}

async function refundIdFor(api, bookingId, deadlineMs = 15000) {
  while (Date.now() < deadlineMs) {
    const response = await api("GET", `/api/v1/bookings/${bookingId}/refund`);
    const id = response.body?.data?.refund?.refundId;
    if (id) return id;
    await sleep(500);
  }
  return null;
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

async function simpleCancellation({
  api,
  booking,
  caseName,
  expectedRefundAmount,
}) {
  const { quote, cancel } = await quoteAndCancel(api, booking);
  if (cancel.status !== 200) {
    throw new Error(`cancellation failed (${cancel.status})`);
  }
  const refund = await waitForRefund(api, booking.id, Date.now() + 120000);
  const expected =
    expectedRefundAmount === undefined ? null : Number(expectedRefundAmount);
  const amountOk =
    expected === null || Number(quote.refundAmount ?? 0) === expected;
  return {
    case: caseName,
    bookingId: booking.id,
    quote: {
      eligibility: quote.eligibility,
      refundAmount: quote.refundAmount,
      expectedRefundAmount: expected,
    },
    refund,
    ok:
      amountOk &&
      (expected === null || expected === 0
        ? true
        : refund?.refund?.status === "succeeded"),
  };
}

async function providerDecline({ api, booking, providerUrl }) {
  await controlProvider(providerUrl, {
    refunds: { sequence: ["decline", "success"] },
  });
  const { quote, cancel } = await quoteAndCancel(api, booking);
  if (cancel.status !== 200) {
    throw new Error(`cancellation failed (${cancel.status})`);
  }
  const refund = await waitForRefund(api, booking.id, Date.now() + 180000);
  return {
    case: "provider-decline",
    bookingId: booking.id,
    quote: { eligibility: quote.eligibility, refundAmount: quote.refundAmount },
    refund,
    ok:
      refund?.refund?.status === "succeeded" &&
      refund?.refund?.providerRefundId !== null,
  };
}

async function duplicateWebhook({ api, booking, providerUrl }) {
  const { quote, cancel } = await quoteAndCancel(api, booking);
  if (cancel.status !== 200) {
    throw new Error(`cancellation failed (${cancel.status})`);
  }
  const refund = await waitForRefund(api, booking.id, Date.now() + 120000);
  const providerRefundId = refund?.refund?.providerRefundId;
  if (!providerRefundId) {
    return {
      case: "duplicate-webhook",
      bookingId: booking.id,
      quote,
      refund,
      ok: false,
      detail: "no provider refund id to replay",
    };
  }
  const providerRefund = await (
    await fetch(
      `${providerUrl}/v1/refunds/${encodeURIComponent(providerRefundId)}`,
    )
  ).json();
  const updated = await deliverWebhook(providerUrl, {
    type: "refund.updated",
    object: providerRefund,
    repeat: 2,
  });
  const staleCreated = await deliverWebhook(providerUrl, {
    type: "refund.created",
    object: providerRefund,
    repeat: 1,
  });
  await sleep(3000);
  const after = await api("GET", `/api/v1/bookings/${booking.id}/refund`);
  return {
    case: "duplicate-webhook",
    bookingId: booking.id,
    quote: { eligibility: quote.eligibility, refundAmount: quote.refundAmount },
    refund,
    deliveries: { updated, staleCreated },
    finalStatus: after.body?.data?.refund?.status ?? null,
    ok: after.body?.data?.refund?.status === "succeeded",
  };
}

async function duplicateRefund({ api, booking, workerPid }) {
  signalWorker(workerPid, "SIGSTOP");
  let resumed = false;
  try {
    const { quote, cancel } = await quoteAndCancel(api, booking);
    if (cancel.status !== 200) {
      throw new Error(`cancellation failed (${cancel.status})`);
    }
    const refundId =
      cancel.body?.data?.refund?.refundId ??
      (await refundIdFor(api, booking.id));
    if (!refundId) throw new Error("refund obligation was not created");
    const attempts = await Promise.all([
      runProcessRefund(refundId),
      runProcessRefund(refundId),
    ]);
    signalWorker(workerPid, "SIGCONT");
    resumed = true;
    const refund = await waitForRefund(api, booking.id, Date.now() + 120000);
    return {
      case: "duplicate-refund",
      bookingId: booking.id,
      quote: {
        eligibility: quote.eligibility,
        refundAmount: quote.refundAmount,
      },
      refundId,
      attempts,
      refund,
      ok:
        refund?.refund?.status === "succeeded" &&
        attempts.filter((attempt) => attempt.code === 0).length >= 1,
    };
  } finally {
    if (!resumed) signalWorker(workerPid, "SIGCONT");
  }
}

async function workerInterruption({ api, booking, workerPid }) {
  signalWorker(workerPid, "SIGSTOP");
  let resumed = false;
  try {
    const { quote, cancel } = await quoteAndCancel(api, booking);
    if (cancel.status !== 200) {
      throw new Error(`cancellation failed (${cancel.status})`);
    }
    const refundId =
      cancel.body?.data?.refund?.refundId ??
      (await refundIdFor(api, booking.id));
    await sleep(3000);
    const before = await api("GET", `/api/v1/bookings/${booking.id}/refund`);
    const beforeStatus = before.body?.data?.refund?.status ?? null;
    signalWorker(workerPid, "SIGCONT");
    resumed = true;
    const refund = await waitForRefund(api, booking.id, Date.now() + 120000);
    return {
      case: "worker-interruption",
      bookingId: booking.id,
      quote: {
        eligibility: quote.eligibility,
        refundAmount: quote.refundAmount,
      },
      refundId,
      statusWhileStopped: beforeStatus,
      refund,
      ok:
        ["pending", "processing"].includes(beforeStatus) &&
        refund?.refund?.status === "succeeded",
    };
  } finally {
    if (!resumed) signalWorker(workerPid, "SIGCONT");
  }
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
  const providerUrl = (
    flags["provider-url"] ?? fixture.provider.baseUrl
  ).replace(/\/+$/, "");
  const workerPid = Number(flags["worker-pid"] ?? 0);
  const expectedRefundAmount = flags["expected-refund-amount"];
  const outDir = path.resolve(
    flags["out-dir"] ??
      path.resolve(
        import.meta.dirname,
        "..", "..",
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
      `  provider    ${providerUrl}`,
      `  worker      ${workerPid || "not supplied"}`,
      `  artifacts   ${outDir}/`,
      `  token       ${token ? "available" : "MISSING"}`,
    ]);
  }
  if (!token)
    return usage("no token; set AUTH_TOKEN or use a fixture identity");
  if (
    ["duplicate-refund", "worker-interruption"].includes(caseName) &&
    workerPid <= 0
  ) {
    return usage(`--worker-pid is required for ${caseName}`);
  }

  const api = apiClient({ baseUrl, token });
  let result;
  if (caseName === "duplicate-cancel") {
    result = await duplicateCancel({ api, booking, concurrency });
  } else if (caseName === "lost-response") {
    result = await lostResponse({ api, booking, fixture });
  } else if (caseName === "provider-decline") {
    result = await providerDecline({ api, booking, providerUrl });
  } else if (caseName === "duplicate-webhook") {
    result = await duplicateWebhook({ api, booking, providerUrl });
  } else if (caseName === "duplicate-refund") {
    result = await duplicateRefund({ api, booking, workerPid });
  } else if (caseName === "worker-interruption") {
    result = await workerInterruption({ api, booking, workerPid });
  } else {
    result = await simpleCancellation({
      api,
      booking,
      caseName,
      expectedRefundAmount:
        expectedRefundAmount ?? (caseName === "non-refundable" ? 0 : undefined),
    });
  }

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
      path.join(import.meta.dirname, "../verify/verify-refunds.mjs"),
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
