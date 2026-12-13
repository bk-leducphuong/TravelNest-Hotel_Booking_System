import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createProviderSimulator } from "../provider-sim/create-server.mjs";
import { verifyWebhookSignature } from "../provider-sim/signature.mjs";
import {
  parseJournal,
  verifyProviderEffects,
} from "../lib/verify/provider-journal.mjs";

const require = createRequire(import.meta.url);

function stateDir() {
  return mkdtempSync(path.join(tmpdir(), "tn-provider-"));
}

const cleanup = new Set();
test.after(async () => {
  for (const simulator of cleanup) {
    await simulator.close();
  }
});

async function post(base, route, form, { key, hint, method = "POST" } = {}) {
  const headers = { "Content-Type": "application/x-www-form-urlencoded" };
  if (key) headers["Idempotency-Key"] = key;
  if (hint) headers["X-Sim-Scenario"] = hint;
  return fetch(`${base}${route}`, {
    method,
    headers,
    body: method === "GET" ? undefined : new URLSearchParams(form).toString(),
  });
}

async function start(options = {}) {
  const simulator = createProviderSimulator({
    stateDir: stateDir(),
    ...options,
  });
  cleanup.add(simulator);
  const base = await simulator.listen();
  return { simulator, base };
}

test("creates one effect for a retried idempotency key and journals the replay", async () => {
  const { simulator, base } = await start();
  const form = {
    amount: "2500",
    currency: "usd",
    "metadata[booking_id]": "booking-1",
  };

  const first = await post(base, "/v1/payment_intents", form, {
    key: "pi-key-1",
  });
  assert.equal(first.status, 200);
  const intent = await first.json();

  const second = await post(base, "/v1/payment_intents", form, {
    key: "pi-key-1",
  });
  assert.equal(second.status, 200);
  assert.equal(second.headers.get("idempotent-replayed"), "true");
  assert.equal((await second.json()).id, intent.id);
  assert.equal(simulator.store.list("payment_intents").length, 1);

  const journal = await (await fetch(`${base}/__journal`)).json();
  const effects = journal.data.filter((entry) => entry.kind === "effect");
  const replays = journal.data.filter((entry) => entry.kind === "replay");
  assert.equal(effects.length, 1);
  assert.equal(effects[0].objectId, intent.id);
  assert.equal(replays.length, 1);

  await simulator.close();
});

test("a contradictory idempotency key is rejected, not silently reused", async () => {
  const { simulator, base } = await start();
  await post(
    base,
    "/v1/payment_intents",
    { amount: "100", currency: "usd" },
    { key: "same" },
  );
  const conflict = await post(
    base,
    "/v1/payment_intents",
    { amount: "200", currency: "usd" },
    { key: "same" },
  );

  assert.equal(conflict.status, 400);
  assert.equal((await conflict.json()).error.type, "idempotency_error");
  assert.equal(simulator.store.list("payment_intents").length, 1);

  await simulator.close();
});

test("a lost acceptance remains durable and retrievable after a retry or restart", async () => {
  const dir = stateDir();
  const simulator = createProviderSimulator({
    stateDir: dir,
    scenario: {
      payments: {
        byScenario: { lost: "accept-lost-response" },
      },
    },
  });
  cleanup.add(simulator);
  const base = await simulator.listen();

  await assert.rejects(
    post(
      base,
      "/v1/payment_intents",
      {
        amount: "4200",
        currency: "usd",
        confirm: "true",
        "metadata[sim_scenario]": "lost",
        "metadata[booking_id]": "booking-lost",
      },
      { key: "lost-key" },
    ),
  );

  const effect = simulator.store.list("payment_intents");
  assert.equal(effect.length, 1);
  assert.equal(effect[0].status, "succeeded");
  assert.equal(simulator.store.list("charges").length, 1);

  const journalText = readFileSync(simulator.store.journalPath, "utf8");
  const journal = parseJournal(journalText);
  const lost = journal.find(
    (entry) => entry.outcome === "accepted-lost-response",
  );
  assert.equal(lost.objectId, effect[0].id);

  await simulator.close();

  const restarted = createProviderSimulator({ stateDir: dir });
  cleanup.add(restarted);
  const restartedBase = await restarted.listen();
  const retry = await post(
    restartedBase,
    "/v1/payment_intents",
    {
      amount: "4200",
      currency: "usd",
      confirm: "true",
      "metadata[sim_scenario]": "lost",
      "metadata[booking_id]": "booking-lost",
    },
    { key: "lost-key" },
  );
  assert.equal(retry.status, 200);
  assert.equal((await retry.json()).id, effect[0].id);
  assert.equal(restarted.store.list("charges").length, 1);

  const retrieved = await fetch(
    `${restartedBase}/v1/payment_intents/${effect[0].id}`,
  );
  assert.equal(retrieved.status, 200);
  assert.equal((await retrieved.json()).status, "succeeded");

  await restarted.close();
});

test("accept-then-error persists the effect and returns a non-retryable 500", async () => {
  const { simulator, base } = await start({
    scenario: {
      transfers: { byScenario: { lost: "accept-then-error" } },
    },
  });

  const account = await (
    await post(base, "/v1/accounts", { type: "express", country: "US" })
  ).json();
  const form = {
    amount: "100",
    currency: "usd",
    destination: account.id,
    "metadata[payout_id]": "payout-1",
    "metadata[sim_scenario]": "lost",
  };

  const first = await post(base, "/v1/transfers", form, { key: "payout-key" });
  assert.equal(first.status, 500);
  assert.equal((await first.json()).error.code, "simulated_lost_response");
  assert.equal(simulator.store.list("transfers").length, 1);

  const retry = await post(base, "/v1/transfers", form, { key: "payout-key" });
  assert.equal(retry.status, 200);
  assert.equal(
    (await retry.json()).id,
    simulator.store.list("transfers")[0].id,
  );

  const journal = await (await fetch(`${base}/__journal`)).json();
  const effect = journal.data.find(
    (entry) => entry.kind === "effect" && entry.objectType === "transfer",
  );
  assert.equal(effect.outcome, "accepted-lost-response");

  await simulator.close();
});

test("deterministic faults fail before acceptance without creating an effect", async () => {
  const { simulator, base } = await start({
    scenario: {
      payments: {
        byScenario: {
          decline: "decline",
          throttle: "throttle",
          fail: "fail-before-accept",
        },
      },
    },
  });

  const declined = await post(
    base,
    "/v1/payment_intents",
    { amount: "100", currency: "usd" },
    { hint: "decline" },
  );
  assert.equal(declined.status, 402);
  assert.equal((await declined.json()).error.code, "card_declined");

  const throttled = await post(
    base,
    "/v1/payment_intents",
    { amount: "100", currency: "usd" },
    { hint: "throttle" },
  );
  assert.equal(throttled.status, 429);

  const failed = await post(
    base,
    "/v1/payment_intents",
    { amount: "100", currency: "usd" },
    { hint: "fail" },
  );
  assert.equal(failed.status, 500);
  assert.equal(simulator.store.list("payment_intents").length, 0);

  await simulator.close();
});

test("refund creation is idempotent and updates the charge's refundable balance", async () => {
  const { simulator, base } = await start();
  const intent = await (
    await post(
      base,
      "/v1/payment_intents",
      { amount: "5000", currency: "usd", confirm: "true" },
      { key: "pay-1" },
    )
  ).json();

  const refundForm = {
    charge: intent.latest_charge,
    amount: "1500",
    "metadata[refund_record_id]": "refund-local-1",
  };
  const first = await post(base, "/v1/refunds", refundForm, {
    key: "refund-key-1",
  });
  assert.equal(first.status, 200);
  const refund = await first.json();
  assert.equal(refund.status, "succeeded");
  assert.equal(refund.amount, 1500);

  const second = await post(base, "/v1/refunds", refundForm, {
    key: "refund-key-1",
  });
  assert.equal((await second.json()).id, refund.id);
  assert.equal(simulator.store.list("refunds").length, 1);
  assert.equal(
    simulator.store.get("charges", intent.latest_charge).amount_refunded,
    1500,
  );

  const list = await (
    await fetch(`${base}/v1/refunds?charge=${intent.latest_charge}`)
  ).json();
  assert.equal(list.data.length, 1);

  const journal = parseJournal(
    readFileSync(simulator.store.journalPath, "utf8"),
  );
  const verification = verifyProviderEffects({
    journal,
    obligations: [{ id: "refund-local-1", amount: 1500, currency: "usd" }],
    defaultMatchKey: "refund_record_id",
    label: "refund",
    objectTypes: ["refund"],
  });
  assert.equal(verification.ok, true);
  assert.equal(verification.summary.effects, 1);

  await simulator.close();
});

test("webhooks are signed with the real verification scheme", async () => {
  const received = [];
  const receiver = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      received.push({
        body: Buffer.concat(chunks).toString("utf8"),
        signature: req.headers["stripe-signature"],
      });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end("{}");
    });
  });
  await new Promise((resolve) => receiver.listen(0, "127.0.0.1", resolve));
  const port = receiver.address().port;

  const { simulator, base } = await start({
    scenario: {
      webhooks: {
        enabled: true,
        url: `http://127.0.0.1:${port}/webhook`,
        secret: "whsec_test_sim",
        sync: true,
      },
    },
  });

  await post(
    base,
    "/v1/payment_intents",
    { amount: "900", currency: "usd", confirm: "true" },
    { key: "webhook-pay" },
  );

  assert.equal(received.length, 1);
  const event = JSON.parse(received[0].body);
  assert.equal(event.type, "payment_intent.succeeded");
  assert.equal(
    verifyWebhookSignature(
      "whsec_test_sim",
      received[0].body,
      received[0].signature,
    ),
    true,
  );
  assert.equal(
    verifyWebhookSignature("wrong", received[0].body, received[0].signature),
    false,
  );

  await simulator.close();
  await new Promise((resolve) => receiver.close(resolve));
});

test("the real Stripe SDK speaks to the simulator over HTTP", async () => {
  const { simulator, base } = await start();
  const stripe = require("stripe")("sk_test_simulator", {
    host: "127.0.0.1",
    port: simulator.port,
    protocol: "http",
    apiVersion: "2024-12-18.acacia",
    maxNetworkRetries: 0,
  });

  const customer = await stripe.customers.create({
    email: "loadtest@example.com",
    name: "Load Test",
    metadata: { fixture: "sdk" },
  });
  assert.match(customer.id, /^cus_sim_/);

  const intent = await stripe.paymentIntents.create(
    {
      amount: 2500,
      currency: "usd",
      customer: customer.id,
      metadata: { booking_id: "sdk-booking" },
    },
    { idempotencyKey: "sdk-pi-1" },
  );
  assert.equal(intent.status, "requires_payment_method");

  const confirmed = await stripe.paymentIntents.confirm(intent.id, {
    payment_method: "pm_card_visa",
  });
  assert.equal(confirmed.status, "succeeded");
  assert.match(confirmed.latest_charge, /^ch_sim_/);

  const refund = await stripe.refunds.create(
    { charge: confirmed.latest_charge, amount: 1000 },
    { idempotencyKey: "sdk-refund-1" },
  );
  assert.equal(refund.status, "succeeded");
  assert.equal((await stripe.refunds.retrieve(refund.id)).id, refund.id);

  const account = await stripe.accounts.create({
    type: "express",
    country: "US",
    metadata: { owner: "loadtest" },
  });
  assert.match(account.id, /^acct_sim_/);
  const transfer = await stripe.transfers.create(
    {
      amount: 900,
      currency: "usd",
      destination: account.id,
      metadata: { payout_id: "payout-sdk" },
    },
    { idempotencyKey: "sdk-transfer-1" },
  );
  assert.equal(transfer.destination, account.id);
  assert.equal((await stripe.transfers.retrieve(transfer.id)).id, transfer.id);

  const journal = parseJournal(
    readFileSync(simulator.store.journalPath, "utf8"),
  );
  assert.ok(journal.some((entry) => entry.operation === "refund.create"));
  assert.ok(journal.some((entry) => entry.operation === "transfer.create"));

  await simulator.close();
  assert.ok(base.startsWith("http://127.0.0.1:"));
});

test("the simulator exposes lab-only scenario and webhook controls", async () => {
  const { simulator, base } = await start();
  const control = await fetch(`${base}/__scenario`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      refunds: { sequence: ["decline"] },
      webhooks: { enabled: false },
    }),
  });
  assert.equal(control.status, 200);
  assert.equal((await control.json()).webhooks.enabled, false);

  const intent = await (
    await post(
      base,
      "/v1/payment_intents",
      { amount: "1000", currency: "usd", confirm: "true" },
      { key: "control-pay" },
    )
  ).json();
  const refund = await post(
    base,
    "/v1/refunds",
    { charge: intent.latest_charge, amount: "500" },
    { key: "control-refund" },
  );
  assert.equal(refund.status, 402);

  const webhook = await fetch(`${base}/__webhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      type: "refund.updated",
      object: { id: "re_control", object: "refund" },
      repeat: 2,
    }),
  });
  assert.equal(webhook.status, 200);
  assert.deepEqual((await webhook.json()).deliveries, [[], []]);

  await simulator.close();
});

test("the journal verifier fails duplicate, unmatched and mispriced effects", () => {
  const journal = [
    {
      kind: "effect",
      objectType: "refund",
      objectId: "re_1",
      idempotencyKey: "k1",
      amount: 1000,
      currency: "usd",
      metadata: { refund_record_id: "r1" },
      outcome: "created",
    },
    {
      kind: "effect",
      objectType: "refund",
      objectId: "re_1",
      idempotencyKey: "k1",
      amount: 1000,
      currency: "usd",
      metadata: { refund_record_id: "r1" },
      outcome: "created",
    },
    {
      kind: "effect",
      objectType: "refund",
      objectId: "re_2",
      idempotencyKey: "k2",
      amount: 900,
      currency: "usd",
      metadata: { refund_record_id: "r2" },
      outcome: "created",
    },
  ];

  const result = verifyProviderEffects({
    journal,
    obligations: [
      { id: "r1", amount: 1000, currency: "usd" },
      { id: "r2", amount: 1000, currency: "usd" },
    ],
    defaultMatchKey: "refund_record_id",
    label: "refund",
    objectTypes: ["refund"],
  });

  assert.equal(result.ok, false);
  assert.ok(result.checks.some((check) => check.id.includes("distinct")));
  assert.ok(result.checks.some((check) => check.id.includes("amount")));
  assert.ok(result.checks.some((check) => check.id.includes("unmatched")));
});
