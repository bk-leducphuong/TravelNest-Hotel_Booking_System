#!/usr/bin/env node
/**
 * Low-volume real Stripe **test-mode** contract check (P3).
 *
 *   LOADTEST_STRIPE_TEST_MODE=1 node loadtest/scripts/verify/check-stripe-test-mode.mjs \
 *     --out-dir loadtest/results/stripe-test-mode
 *
 * This is deliberately not a load test: it makes one confirmed $1.00 test
 * PaymentIntent, replays the create with the same idempotency key, refunds it
 * with a second idempotency key, replays the refund, and retrieves both. It
 * validates the real API request shapes and idempotency contract without
 * touching a simulator.
 *
 * Safety:
 *   - explicit LOADTEST_STRIPE_TEST_MODE=1 opt-in;
 *   - NODE_ENV=production is refused;
 *   - STRIPE_SECRET_KEY must be sk_test_*;
 *   - STRIPE_API_BASE must be unset (never point this at the simulator);
 *   - maximum amount is 100 minor units.
 *
 * The webhook signature check is local: it generates and verifies a signed
 * payload with the configured webhook secret and proves a tampered payload is
 * rejected. Real delivery acknowledgement remains covered by the simulator and
 * the application's webhook integration tests.
 */

import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { parseFlags, printAndExit, REPO_ROOT, writeJson } from "../../lib/runtime.mjs";

const require = createRequire(path.join(REPO_ROOT, "server/package.json"));
const BOOLEANS = ["help", "dry-run"];
const MAX_AMOUNT = 100;

await (async () => {
const { flags, error } = parseFlags(process.argv.slice(2), { booleans: BOOLEANS });
if (error) return usage(error);
if (flags.help) return usage();

const outDir = path.resolve(
  flags["out-dir"] ??
    path.join(REPO_ROOT, "loadtest", "results", `stripe-test-mode-${Date.now()}`),
);

if (flags["dry-run"]) {
  return printAndExit([
    "stripe test-mode plan:",
    `  payment intent  $1.00 USD, confirmed with pm_card_visa, then refunded`,
    `  idempotency     create replay + refund replay with the same keys`,
    `  webhook         local sign/verify and tamper rejection`,
    `  artifacts       ${outDir}/`,
    "dry run: nothing was sent.",
  ]);
}

if (process.env.LOADTEST_STRIPE_TEST_MODE !== "1") {
  return printAndExit(
    [
      "error: this check talks to the real Stripe test API.",
      "set LOADTEST_STRIPE_TEST_MODE=1 to opt in explicitly.",
    ],
    2,
  );
}
if (process.env.NODE_ENV === "production") {
  return printAndExit(["error: refusing to run with NODE_ENV=production"], 2);
}
if (process.env.STRIPE_API_BASE) {
  return printAndExit(
    [
      "error: STRIPE_API_BASE is set; this check must use real Stripe test mode, not the lab simulator.",
      "unset STRIPE_API_BASE and rerun.",
    ],
    2,
  );
}
if (process.env.STRIPE_SECRET_KEY && !process.env.STRIPE_SECRET_KEY.startsWith("sk_test_")) {
  return printAndExit(
    ["error: STRIPE_SECRET_KEY is not a test key; refusing to move real money"],
    2,
  );
}
if (!process.env.STRIPE_SECRET_KEY) {
  require("dotenv").config({ path: path.join(REPO_ROOT, "server/.env.development") });
}
if (!process.env.STRIPE_SECRET_KEY?.startsWith("sk_test_")) {
  return printAndExit(
    ["error: a Stripe sk_test_ key is required (STRIPE_SECRET_KEY or server/.env.development)"],
    2,
  );
}

const stripe = require("stripe")(process.env.STRIPE_SECRET_KEY, {
  apiVersion: "2024-12-18.acacia",
  maxNetworkRetries: 0,
  timeout: 30000,
});

const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const piKey = `travelnest-loadtest-pi-${stamp}`;
const refundKey = `travelnest-loadtest-refund-${stamp}`;
const startedAt = new Date();
const checks = [];

function check(id, ok, message = null) {
  checks.push({ id, ok: ok === true, message: ok === true ? null : message });
}

try {
  const paymentIntent = await stripe.paymentIntents.create(
    {
      amount: MAX_AMOUNT,
      currency: "usd",
      payment_method: "pm_card_visa",
      confirm: true,
      automatic_payment_methods: { enabled: true, allow_redirects: "never" },
      description: "TravelNest load-test request-shape check",
      metadata: { source: "loadtest", purpose: "p3-test-mode" },
    },
    { idempotencyKey: piKey },
  );
  check(
    "payment-intent-succeeded",
    paymentIntent.status === "succeeded",
    `status ${paymentIntent.status}`,
  );
  check(
    "payment-intent-amount",
    paymentIntent.amount === MAX_AMOUNT && paymentIntent.currency === "usd",
    `${paymentIntent.amount} ${paymentIntent.currency}`,
  );

  const replay = await stripe.paymentIntents.create(
    {
      amount: MAX_AMOUNT,
      currency: "usd",
      payment_method: "pm_card_visa",
      confirm: true,
      automatic_payment_methods: { enabled: true, allow_redirects: "never" },
      description: "TravelNest load-test request-shape check",
      metadata: { source: "loadtest", purpose: "p3-test-mode" },
    },
    { idempotencyKey: piKey },
  );
  check(
    "payment-intent-idempotent-replay",
    replay.id === paymentIntent.id,
    `replay returned ${replay.id}, original ${paymentIntent.id}`,
  );

  const refund = await stripe.refunds.create(
    {
      payment_intent: paymentIntent.id,
      amount: MAX_AMOUNT,
      reason: "requested_by_customer",
      metadata: { source: "loadtest", purpose: "p3-test-mode" },
    },
    { idempotencyKey: refundKey },
  );
  check(
    "refund-created",
    refund.amount === MAX_AMOUNT &&
      refund.currency === "usd" &&
      refund.payment_intent === paymentIntent.id,
    `${refund.amount} ${refund.currency} for ${refund.payment_intent}`,
  );

  const refundReplay = await stripe.refunds.create(
    {
      payment_intent: paymentIntent.id,
      amount: MAX_AMOUNT,
      reason: "requested_by_customer",
      metadata: { source: "loadtest", purpose: "p3-test-mode" },
    },
    { idempotencyKey: refundKey },
  );
  check(
    "refund-idempotent-replay",
    refundReplay.id === refund.id,
    `replay returned ${refundReplay.id}, original ${refund.id}`,
  );

  const fetchedPi = await stripe.paymentIntents.retrieve(paymentIntent.id);
  const fetchedRefund = await stripe.refunds.retrieve(refund.id);
  check("payment-intent-retrievable", fetchedPi.id === paymentIntent.id, "retrieve mismatch");
  check(
    "refund-retrievable",
    fetchedRefund.id === refund.id && fetchedRefund.amount === MAX_AMOUNT,
    "retrieve mismatch",
  );

  if (process.env.STRIPE_WEBHOOK_SECRET) {
    const payload = JSON.stringify({
      id: `evt_loadtest_${stamp}`,
      object: "event",
      type: "payment_intent.succeeded",
      data: { object: { id: paymentIntent.id, object: "payment_intent" } },
    });
    const header = stripe.webhooks.generateTestHeaderString({
      payload,
      secret: process.env.STRIPE_WEBHOOK_SECRET,
    });
    let verified = null;
    try {
      verified = stripe.webhooks.constructEvent(
        payload,
        header,
        process.env.STRIPE_WEBHOOK_SECRET,
      );
    } catch {
      verified = null;
    }
    check(
      "webhook-signature-verifies",
      verified?.type === "payment_intent.succeeded",
      "signed payload did not verify",
    );
    let tamperedRejected = false;
    try {
      stripe.webhooks.constructEvent(
        `${payload} `,
        header,
        process.env.STRIPE_WEBHOOK_SECRET,
      );
    } catch {
      tamperedRejected = true;
    }
    check(
      "webhook-tamper-rejected",
      tamperedRejected,
      "a tampered payload was accepted",
    );
  } else {
    check(
      "webhook-secret-present",
      false,
      "STRIPE_WEBHOOK_SECRET is not set; signature contract was not checked",
    );
  }

  const ok = checks.every((entry) => entry.ok);
  mkdirSync(outDir, { recursive: true });
  writeJson(path.join(outDir, "summary.json"), {
    schemaVersion: 1,
    suite: "stripe-test-mode",
    mode: "stripe-test",
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    offered: { paymentIntents: 1, refunds: 1, maxAmountMinor: MAX_AMOUNT },
    observed: {
      paymentIntentId: paymentIntent.id,
      paymentIntentStatus: paymentIntent.status,
      idempotentCreateReplay: replay.id === paymentIntent.id,
      refundId: refund.id,
      refundStatus: refund.status,
      idempotentRefundReplay: refundReplay.id === refund.id,
    },
    checks,
    ok,
  });
  process.stdout.write(
    `stripe test mode: ${ok ? "PASS" : "FAIL"} ` +
      `(pi ${paymentIntent.id}, refund ${refund.id}) -> ${outDir}/summary.json\n`,
  );
  process.exit(ok ? 0 : 1);
} catch (stripeError) {
  mkdirSync(outDir, { recursive: true });
  writeJson(path.join(outDir, "summary.json"), {
    schemaVersion: 1,
    suite: "stripe-test-mode",
    mode: "stripe-test",
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    checks,
    ok: false,
    error: {
      type: stripeError.type ?? null,
      code: stripeError.code ?? null,
      statusCode: stripeError.statusCode ?? null,
      message: stripeError.message,
    },
  });
  process.stderr.write(`stripe test mode: FAIL (${stripeError.message})\n`);
  process.exit(1);
}
})();

function usage(message) {
  if (message) process.stderr.write(`check-stripe-test-mode: ${message}\n`);
  process.stderr.write(
    "usage: check-stripe-test-mode.mjs [--out-dir DIR] [--dry-run]\n" +
      "requires LOADTEST_STRIPE_TEST_MODE=1 and a sk_test_ key\n",
  );
  process.exitCode = 2;
  return 2;
}
