/**
 * Lab-only payment-provider simulator.
 *
 * It speaks the small Stripe REST surface TravelNest uses (payment intents,
 * refunds, customers, payment methods, Connect accounts and transfers), keeps
 * durable idempotency keys, and signs webhooks with the same scheme the Stripe
 * SDK verifies. Faults are scenario inputs (`decline`, `throttle`, `slow`,
 * `fail-before-accept`, `accept-lost-response`) and every effect is journaled.
 *
 * It is never a production substitute: `server.mjs` refuses to start without an
 * explicit lab opt-in, and the Stripe config seam refuses simulator mode when
 * NODE_ENV=production.
 */

import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createStore } from "./state.mjs";
import { selectScenario, webhookConfig } from "./scenario.mjs";
import { signWebhookPayload } from "./signature.mjs";

const MAX_BODY_BYTES = 1024 * 1024;
const SIM_VERSION = "1.0.0";

function fingerprint(method, pathname, body, hint) {
  return createHash("sha256")
    .update(`${method}\n${pathname}\n${body}\n${hint ?? ""}`)
    .digest("hex")
    .slice(0, 32);
}

/** Parse `a[b]=c`, `a[]=c` and scalar form fields into a plain object. */
export function parseFormBody(text) {
  const result = {};
  const params = new URLSearchParams(text);
  for (const [rawKey, value] of params) {
    const keys = rawKey
      .replace(/\]/g, "")
      .split("[")
      .filter((key) => key !== "");
    if (keys.length === 0) continue;
    let cursor = result;
    for (let index = 0; index < keys.length; index += 1) {
      const key = keys[index];
      if (index === keys.length - 1) {
        if (key === "") {
          // `field[]=a&field[]=b`
          const parentKey = keys[index - 1];
          const parent =
            index >= 2 ? getParent(result, keys.slice(0, -1)) : result;
          if (parent && parentKey) {
            if (!Array.isArray(parent[parentKey])) parent[parentKey] = [];
            parent[parentKey].push(value);
          }
        } else if (cursor[key] === undefined) {
          cursor[key] = value;
        } else if (Array.isArray(cursor[key])) {
          cursor[key].push(value);
        } else {
          cursor[key] = [cursor[key], value];
        }
        break;
      }
      if (cursor[key] === undefined) cursor[key] = {};
      cursor = cursor[key];
    }
  }
  return result;
}

function getParent(object, keys) {
  let cursor = object;
  for (const key of keys) {
    if (!cursor || typeof cursor !== "object") return null;
    cursor = cursor[key];
  }
  return cursor ?? null;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function json(res, status, body, headers = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(payload),
    "Cache-Control": "no-store",
    ...headers,
  });
  res.end(payload);
  return true;
}

function stripeError(res, status, type, code, message, extra = {}) {
  return json(res, status, {
    error: {
      type,
      code,
      message,
      ...extra,
    },
  });
}

function listObject(url, data) {
  return {
    object: "list",
    url,
    has_more: false,
    data,
  };
}

function toMetadata(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [String(key), String(entry)]),
  );
}

/**
 * @param {object} options
 * @param {string} options.stateDir
 * @param {object} [options.scenario]
 * @param {string} [options.host] defaults to 127.0.0.1
 * @param {number} [options.port] 0 picks an ephemeral port
 */
export function createProviderSimulator({
  stateDir,
  scenario = {},
  host = "127.0.0.1",
  port = 0,
  now = () => new Date(),
} = {}) {
  if (!stateDir) throw new Error("stateDir is required");
  const store = createStore({ stateDir });
  let webhooks = webhookConfig(scenario);
  const startedAt = now().toISOString();

  /**
   * Lab-only control: replace the active scenario and webhook config. Sequence
   * counters reset so a case can declare a deterministic first fault.
   */
  function setScenario(nextScenario = {}) {
    if (
      !nextScenario ||
      typeof nextScenario !== "object" ||
      Array.isArray(nextScenario)
    ) {
      throw new Error("scenario must be an object");
    }
    // Merge operation keys so a case can change only refunds and keep the
    // webhook target that the API/worker were started with.
    scenario = { ...scenario, ...nextScenario };
    webhooks = webhookConfig(scenario);
    store.state.sequence = {};
    store.commit();
    return { scenario, webhooks };
  }

  function newEvent(type, object) {
    const event = {
      id: store.nextId("evt"),
      object: "event",
      api_version: "2024-12-18.acacia",
      created: Math.floor(Date.now() / 1000),
      type,
      livemode: false,
      data: { object },
      pending_webhooks: webhooks.enabled ? 1 : 0,
      request: { id: null, idempotency_key: null },
    };
    store.put("events", event);
    return event;
  }

  async function deliver(event) {
    if (!webhooks.enabled) return [];
    const payload = JSON.stringify(event);
    const headers = { "Content-Type": "application/json" };
    if (webhooks.secret) {
      headers["Stripe-Signature"] = signWebhookPayload(
        webhooks.secret,
        payload,
      );
    }
    const attempts = webhooks.duplicate + 1;
    const results = [];
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if (webhooks.delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, webhooks.delayMs));
      }
      try {
        const response = await fetch(webhooks.url, {
          method: "POST",
          headers,
          body: payload,
        });
        results.push({ eventId: event.id, attempt, status: response.status });
        store.appendJournal({
          kind: "webhook_delivery",
          eventId: event.id,
          eventType: event.type,
          attempt,
          status: response.status,
          signed: Boolean(webhooks.secret),
        });
      } catch (error) {
        results.push({ eventId: event.id, attempt, error: error.message });
        store.appendJournal({
          kind: "webhook_delivery",
          eventId: event.id,
          eventType: event.type,
          attempt,
          error: error.message,
          signed: Boolean(webhooks.secret),
        });
      }
    }
    return results;
  }

  function emit(type, object) {
    const event = newEvent(type, object);
    const delivery = deliver(event);
    if (scenario.webhooks?.sync === true) return delivery;
    delivery.catch(() => {});
    return null;
  }

  function scenarioFor(operation, params) {
    const hint =
      params?.metadata?.sim_scenario ?? params?.metadata?.scenario ?? null;
    return selectScenario({
      scenario,
      operationConfig: scenario[operation] ?? {},
      hint,
      operation,
      store,
    });
  }

  function paymentMethodFor(customerId, paymentMethodId) {
    if (!paymentMethodId) return null;
    let paymentMethod = store.get("payment_methods", paymentMethodId);
    if (!paymentMethod) {
      paymentMethod = {
        id: paymentMethodId,
        object: "payment_method",
        type: "card",
        customer: customerId ?? null,
        billing_details: {},
        card: {
          brand: "visa",
          last4: "4242",
          exp_month: 12,
          exp_year: 2030,
          checks: { cvc_check: "pass" },
        },
        created: Math.floor(Date.now() / 1000),
      };
      store.put("payment_methods", paymentMethod);
    } else if (customerId && !paymentMethod.customer) {
      paymentMethod.customer = customerId;
    }
    return paymentMethod;
  }

  function succeedPaymentIntent(intent) {
    if (intent.status === "succeeded") return intent;
    const paymentMethod = paymentMethodFor(
      intent.customer,
      intent.payment_method,
    );
    const charge = {
      id: store.nextId("ch"),
      object: "charge",
      amount: intent.amount,
      amount_captured: intent.amount,
      amount_refunded: 0,
      currency: intent.currency,
      customer: intent.customer ?? null,
      payment_intent: intent.id,
      payment_method: paymentMethod?.id ?? null,
      paid: true,
      refunded: false,
      status: "succeeded",
      metadata: intent.metadata ?? {},
      created: Math.floor(Date.now() / 1000),
    };
    store.put("charges", charge);
    intent.status = "succeeded";
    intent.latest_charge = charge.id;
    intent.payment_method = paymentMethod?.id ?? intent.payment_method ?? null;
    intent.amount_received = intent.amount;
    intent.charges = { object: "list", data: [charge] };
    return intent;
  }

  function failPaymentIntent(intent) {
    intent.status = "requires_payment_method";
    intent.last_payment_error = {
      code: "card_declined",
      decline_code: "generic_decline",
      message: "Your card was declined. (simulator)",
      type: "card_error",
    };
    return intent;
  }

  function requestRecord({
    requestId,
    operation,
    idempotencyKey,
    fingerprintValue,
    outcome,
    objectType = null,
    objectId = null,
    amount = null,
    currency = null,
    metadata = {},
    scenarioSelection = null,
    statusCode = null,
    replayed = false,
  }) {
    store.appendJournal({
      kind: "effect",
      requestId,
      operation,
      idempotencyKey: idempotencyKey ?? null,
      fingerprint: fingerprintValue,
      outcome,
      objectType,
      objectId,
      amount,
      currency,
      metadata: toMetadata(metadata),
      scenario: scenarioSelection
        ? { fault: scenarioSelection.fault, source: scenarioSelection.source }
        : null,
      statusCode,
      replayed,
    });
  }

  async function handleIntent(method, id, action, params, context) {
    if (method === "POST" && !id) {
      const intent = {
        id: store.nextId("pi"),
        object: "payment_intent",
        amount: Number(params.amount ?? 0),
        currency: String(params.currency ?? "usd").toLowerCase(),
        customer: params.customer ?? null,
        payment_method: params.payment_method ?? null,
        description: params.description ?? null,
        metadata: toMetadata(params.metadata),
        status: "requires_payment_method",
        client_secret: null,
        latest_charge: null,
        created: Math.floor(Date.now() / 1000),
      };
      intent.client_secret = `${intent.id}_secret_sim`;
      const selection = scenarioFor("payments", intent);
      context.scenario = selection;

      if (selection.fault === "decline") {
        return stripeError(
          context.res,
          402,
          "card_error",
          "card_declined",
          "Your card was declined. (simulator)",
        );
      }
      if (selection.fault === "throttle") {
        return stripeError(
          context.res,
          429,
          "rate_limit_error",
          "rate_limit",
          "Too many requests. (simulator)",
          { retry_after: selection.throttleRetryAfterSeconds },
        );
      }
      if (selection.fault === "fail-before-accept") {
        return stripeError(
          context.res,
          500,
          "api_error",
          "simulated_failure",
          "Simulated failure before acceptance.",
        );
      }

      if (params.confirm === "true" || params.confirm === true) {
        succeedPaymentIntent(intent);
      }
      store.put("payment_intents", intent);
      store.commit();
      requestRecord({
        ...context,
        operation: "payment_intent.create",
        outcome:
          selection.fault === "accept-lost-response"
            ? "accepted-lost-response"
            : "created",
        objectType: "payment_intent",
        objectId: intent.id,
        amount: intent.amount,
        currency: intent.currency,
        metadata: intent.metadata,
        scenarioSelection: selection,
      });
      if (intent.status === "succeeded") {
        await emit("payment_intent.succeeded", intent);
      }
      if (selection.fault === "slow") await sleep(selection.slowMs);
      if (selection.fault === "accept-lost-response") {
        context.remember(200, intent);
        context.res.destroy();
        return null;
      }
      return context.json(200, intent);
    }

    const intent = store.get("payment_intents", id);
    if (!intent) {
      return stripeError(
        context.res,
        404,
        "invalid_request_error",
        "resource_missing",
        "No such payment_intent",
      );
    }

    if (method === "GET") return context.json(200, intent);

    if (action === "cancel") {
      intent.status = "canceled";
      store.commit();
      requestRecord({
        ...context,
        operation: "payment_intent.cancel",
        outcome: "updated",
        objectType: "payment_intent",
        objectId: intent.id,
        amount: intent.amount,
        currency: intent.currency,
        metadata: intent.metadata,
      });
      return context.json(200, intent);
    }

    if (action === "confirm") {
      if (params.payment_method) intent.payment_method = params.payment_method;
      const selection = scenarioFor("payments", intent);
      context.scenario = selection;
      if (selection.fault === "decline") {
        failPaymentIntent(intent);
        store.commit();
        requestRecord({
          ...context,
          operation: "payment_intent.confirm",
          outcome: "declined",
          objectType: "payment_intent",
          objectId: intent.id,
          amount: intent.amount,
          currency: intent.currency,
          metadata: intent.metadata,
          scenarioSelection: selection,
          statusCode: 402,
        });
        return stripeError(
          context.res,
          402,
          "card_error",
          "card_declined",
          "Your card was declined. (simulator)",
        );
      }
      if (selection.fault === "throttle") {
        return stripeError(
          context.res,
          429,
          "rate_limit_error",
          "rate_limit",
          "Too many requests. (simulator)",
        );
      }
      if (selection.fault === "fail-before-accept") {
        return stripeError(
          context.res,
          500,
          "api_error",
          "simulated_failure",
          "Simulated failure before acceptance.",
        );
      }
      succeedPaymentIntent(intent);
      store.commit();
      requestRecord({
        ...context,
        operation: "payment_intent.confirm",
        outcome:
          selection.fault === "accept-lost-response"
            ? "accepted-lost-response"
            : "created",
        objectType: "payment_intent",
        objectId: intent.id,
        amount: intent.amount,
        currency: intent.currency,
        metadata: intent.metadata,
        scenarioSelection: selection,
      });
      await emit("payment_intent.succeeded", intent);
      if (selection.fault === "slow") await sleep(selection.slowMs);
      if (selection.fault === "accept-lost-response") {
        context.remember(200, intent);
        context.res.destroy();
        return null;
      }
      return context.json(200, intent);
    }

    return stripeError(
      context.res,
      404,
      "invalid_request_error",
      "resource_missing",
      "Unknown payment_intent action",
    );
  }

  async function handleRefund(method, id, params, context) {
    if (method === "POST" && !id) {
      const charge =
        store.get("charges", params.charge) ??
        store.findByName("charges", "payment_intent", params.charge);
      if (!charge) {
        return stripeError(
          context.res,
          404,
          "invalid_request_error",
          "resource_missing",
          "No such charge",
        );
      }
      const amount = Number(
        params.amount ?? charge.amount - charge.amount_refunded,
      );
      if (
        !Number.isFinite(amount) ||
        amount <= 0 ||
        amount > charge.amount - charge.amount_refunded
      ) {
        return stripeError(
          context.res,
          400,
          "invalid_request_error",
          "amount_too_large",
          "Refund amount exceeds the refundable balance.",
        );
      }
      if (charge.refunded) {
        return stripeError(
          context.res,
          400,
          "invalid_request_error",
          "charge_already_refunded",
          "Charge has already been refunded.",
        );
      }
      const selection = scenarioFor("refunds", params);
      context.scenario = selection;
      if (selection.fault === "decline") {
        return stripeError(
          context.res,
          402,
          "card_error",
          "charge_refund_failed",
          "Refund declined. (simulator)",
        );
      }
      if (selection.fault === "throttle") {
        return stripeError(
          context.res,
          429,
          "rate_limit_error",
          "rate_limit",
          "Too many requests. (simulator)",
        );
      }
      if (selection.fault === "fail-before-accept") {
        return stripeError(
          context.res,
          500,
          "api_error",
          "simulated_failure",
          "Simulated failure before acceptance.",
        );
      }
      const refund = {
        id: store.nextId("re"),
        object: "refund",
        charge: charge.id,
        payment_intent: charge.payment_intent,
        amount,
        currency: charge.currency,
        reason: params.reason ?? null,
        status: "succeeded",
        metadata: toMetadata(params.metadata),
        created: Math.floor(Date.now() / 1000),
      };
      store.put("refunds", refund);
      charge.amount_refunded += amount;
      charge.refunded = charge.amount_refunded >= charge.amount;
      store.commit();
      requestRecord({
        ...context,
        operation: "refund.create",
        outcome:
          selection.fault === "accept-lost-response"
            ? "accepted-lost-response"
            : "created",
        objectType: "refund",
        objectId: refund.id,
        amount: refund.amount,
        currency: refund.currency,
        metadata: refund.metadata,
        scenarioSelection: selection,
      });
      await emit("refund.updated", refund);
      if (selection.fault === "slow") await sleep(selection.slowMs);
      if (selection.fault === "accept-lost-response") {
        context.remember(200, refund);
        context.res.destroy();
        return null;
      }
      return context.json(200, refund);
    }

    if (method === "GET" && id) {
      const refund = store.get("refunds", id);
      if (!refund) {
        return stripeError(
          context.res,
          404,
          "invalid_request_error",
          "resource_missing",
          "No such refund",
        );
      }
      return context.json(200, refund);
    }

    if (method === "GET") {
      const charge = context.url.searchParams.get("charge");
      const paymentIntent = context.url.searchParams.get("payment_intent");
      const refunds = store
        .list("refunds")
        .filter((refund) => !charge || refund.charge === charge)
        .filter(
          (refund) => !paymentIntent || refund.payment_intent === paymentIntent,
        );
      return context.json(200, listObject(context.url.pathname, refunds));
    }

    return stripeError(
      context.res,
      404,
      "invalid_request_error",
      "resource_missing",
      "Unknown refund route",
    );
  }

  function handleCustomer(method, id, params, context) {
    if (method === "POST" && !id) {
      const customer = {
        id: store.nextId("cus"),
        object: "customer",
        email: params.email ?? null,
        name: params.name ?? null,
        metadata: toMetadata(params.metadata),
        invoice_settings: {
          default_payment_method:
            params.invoice_settings?.default_payment_method ?? null,
        },
        created: Math.floor(Date.now() / 1000),
      };
      store.put("customers", customer);
      store.commit();
      requestRecord({
        ...context,
        operation: "customer.create",
        outcome: "created",
        objectType: "customer",
        objectId: customer.id,
        metadata: customer.metadata,
      });
      return context.json(200, customer);
    }
    if (!id) return null;
    const customer = store.get("customers", id);
    if (!customer) {
      return stripeError(
        context.res,
        404,
        "invalid_request_error",
        "resource_missing",
        "No such customer",
      );
    }
    if (method === "GET") return context.json(200, customer);
    if (method === "POST") {
      if (params.email !== undefined) customer.email = params.email;
      if (params.name !== undefined) customer.name = params.name;
      if (params.invoice_settings?.default_payment_method !== undefined) {
        customer.invoice_settings.default_payment_method =
          params.invoice_settings.default_payment_method;
      }
      if (params.metadata)
        customer.metadata = {
          ...customer.metadata,
          ...toMetadata(params.metadata),
        };
      store.commit();
      requestRecord({
        ...context,
        operation: "customer.update",
        outcome: "updated",
        objectType: "customer",
        objectId: customer.id,
        metadata: customer.metadata,
      });
      return context.json(200, customer);
    }
    return null;
  }

  function handlePaymentMethod(method, id, action, params, context) {
    if (method === "GET" && id && !action) {
      const paymentMethod = paymentMethodFor(params.customer ?? null, id);
      return context.json(200, paymentMethod);
    }
    if (method === "GET") {
      const customer = context.url.searchParams.get("customer");
      const methods = store
        .list("payment_methods")
        .filter((method) => !customer || method.customer === customer);
      return context.json(200, listObject(context.url.pathname, methods));
    }
    if (method === "POST" && action === "attach" && id) {
      const paymentMethod = paymentMethodFor(params.customer ?? null, id);
      store.commit();
      return context.json(200, paymentMethod);
    }
    if (method === "POST" && action === "detach" && id) {
      const paymentMethod = store.get("payment_methods", id);
      if (!paymentMethod) {
        return stripeError(
          context.res,
          404,
          "invalid_request_error",
          "resource_missing",
          "No such payment_method",
        );
      }
      paymentMethod.customer = null;
      store.commit();
      return context.json(200, paymentMethod);
    }
    return null;
  }

  function handleSetupIntent(method, id, action, params, context) {
    if (method === "POST" && !id) {
      const setupIntent = {
        id: store.nextId("seti"),
        object: "setup_intent",
        customer: params.customer ?? null,
        payment_method: params.payment_method ?? null,
        status: "requires_payment_method",
        usage: params.usage ?? "off_session",
        metadata: toMetadata(params.metadata),
        client_secret: null,
        created: Math.floor(Date.now() / 1000),
      };
      setupIntent.client_secret = `${setupIntent.id}_secret_sim`;
      store.put("setup_intents", setupIntent);
      store.commit();
      return context.json(200, setupIntent);
    }
    const setupIntent = store.get("setup_intents", id);
    if (!setupIntent) {
      return stripeError(
        context.res,
        404,
        "invalid_request_error",
        "resource_missing",
        "No such setup_intent",
      );
    }
    if (method === "GET") return context.json(200, setupIntent);
    if (method === "POST" && action === "confirm") {
      if (params.payment_method)
        setupIntent.payment_method = params.payment_method;
      setupIntent.status = "succeeded";
      paymentMethodFor(setupIntent.customer, setupIntent.payment_method);
      store.commit();
      return context.json(200, setupIntent);
    }
    return null;
  }

  function handleCharge(method, id, context) {
    if (method === "GET" && id) {
      const charge = store.get("charges", id);
      if (!charge) {
        return stripeError(
          context.res,
          404,
          "invalid_request_error",
          "resource_missing",
          "No such charge",
        );
      }
      return context.json(200, charge);
    }
    return null;
  }

  function handleAccount(method, id, params, context) {
    if (method === "POST" && !id) {
      const account = {
        id: store.nextId("acct"),
        object: "account",
        type: params.type ?? "express",
        country: params.country ?? "US",
        email: params.email ?? null,
        default_currency: "usd",
        charges_enabled: true,
        payouts_enabled: true,
        details_submitted: true,
        capabilities: {
          transfers: { requested: true, status: "active" },
        },
        metadata: toMetadata(params.metadata),
        created: Math.floor(Date.now() / 1000),
      };
      store.put("accounts", account);
      store.commit();
      requestRecord({
        ...context,
        operation: "account.create",
        outcome: "created",
        objectType: "account",
        objectId: account.id,
        metadata: account.metadata,
      });
      return context.json(200, account);
    }
    const account = store.get("accounts", id);
    if (!account) {
      return stripeError(
        context.res,
        404,
        "invalid_request_error",
        "resource_missing",
        "No such account",
      );
    }
    if (method === "GET") return context.json(200, account);
    if (method === "POST") {
      if (params.metadata)
        account.metadata = {
          ...account.metadata,
          ...toMetadata(params.metadata),
        };
      store.commit();
      return context.json(200, account);
    }
    return null;
  }

  function handleAccountLink(method, params, context) {
    if (method !== "POST") return null;
    const account = params.account
      ? store.get("accounts", params.account)
      : null;
    if (!account) {
      return stripeError(
        context.res,
        404,
        "invalid_request_error",
        "resource_missing",
        "No such account",
      );
    }
    return context.json(200, {
      object: "account_link",
      url: `http://${host}:${context.port}/__onboard/${account.id}`,
      expires_at: Math.floor(Date.now() / 1000) + 300,
    });
  }

  async function handleTransfer(method, id, params, context) {
    if (method === "POST" && !id) {
      const selection = scenarioFor("transfers", params);
      context.scenario = selection;
      if (selection.fault === "decline") {
        return stripeError(
          context.res,
          402,
          "card_error",
          "insufficient_funds",
          "Insufficient funds. (simulator)",
        );
      }
      if (selection.fault === "throttle") {
        return stripeError(
          context.res,
          429,
          "rate_limit_error",
          "rate_limit",
          "Too many requests. (simulator)",
        );
      }
      if (selection.fault === "fail-before-accept") {
        return stripeError(
          context.res,
          500,
          "api_error",
          "simulated_failure",
          "Simulated failure before acceptance.",
        );
      }
      const destination = params.destination;
      const account = destination ? store.get("accounts", destination) : null;
      if (!account) {
        return stripeError(
          context.res,
          404,
          "invalid_request_error",
          "resource_missing",
          "No such destination account",
        );
      }
      const transfer = {
        id: store.nextId("tr"),
        object: "transfer",
        amount: Number(params.amount ?? 0),
        currency: String(params.currency ?? "usd").toLowerCase(),
        destination,
        metadata: toMetadata(params.metadata),
        reversed: false,
        created: Math.floor(Date.now() / 1000),
      };
      store.put("transfers", transfer);
      store.commit();
      requestRecord({
        ...context,
        operation: "transfer.create",
        outcome:
          selection.fault === "accept-lost-response" ||
          selection.fault === "accept-then-error"
            ? "accepted-lost-response"
            : "created",
        objectType: "transfer",
        objectId: transfer.id,
        amount: transfer.amount,
        currency: transfer.currency,
        metadata: transfer.metadata,
        scenarioSelection: selection,
      });
      await emit("transfer.created", transfer);
      if (selection.fault === "slow") await sleep(selection.slowMs);
      if (selection.fault === "accept-lost-response") {
        context.remember(200, transfer);
        context.res.destroy();
        return null;
      }
      if (selection.fault === "accept-then-error") {
        // The effect exists and is retrievable, but the caller sees a 500.
        // Unlike a socket drop this is not retried by the Stripe SDK, so it
        // deterministically exercises the application's recovery path.
        context.remember(200, transfer);
        return stripeError(
          context.res,
          500,
          "api_error",
          "simulated_lost_response",
          "Transfer accepted; response simulated as lost.",
        );
      }
      return context.json(200, transfer);
    }
    if (method === "GET" && id) {
      const transfer = store.get("transfers", id);
      if (!transfer) {
        return stripeError(
          context.res,
          404,
          "invalid_request_error",
          "resource_missing",
          "No such transfer",
        );
      }
      return context.json(200, transfer);
    }
    if (method === "GET") {
      const destination = context.url.searchParams.get("destination");
      const transfers = store
        .list("transfers")
        .filter(
          (transfer) => !destination || transfer.destination === destination,
        );
      return context.json(200, listObject(context.url.pathname, transfers));
    }
    return null;
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function route(req, res) {
    const url = new URL(
      req.url ?? "/",
      `http://${req.headers.host ?? `${host}:${port}`}`,
    );
    const pathname = url.pathname.replace(/\/+$/, "") || "/";

    if (pathname === "/__health") {
      return json(res, 200, {
        status: "ok",
        simulator: SIM_VERSION,
        startedAt,
        provider: "simulator",
        stateDir: path.basename(store.dir),
        webhooks: webhooks.enabled,
      });
    }
    if (pathname === "/__journal" && req.method === "GET") {
      const since = url.searchParams.get("since");
      const lines = readFileSyncSafe(store.journalPath)
        .split("\n")
        .filter((line) => line.trim() !== "")
        .map((line) => {
          try {
            return JSON.parse(line);
          } catch {
            return null;
          }
        })
        .filter(Boolean)
        .filter((entry) => !since || Date.parse(entry.ts) >= Date.parse(since));
      return json(res, 200, { object: "list", data: lines });
    }
    if (pathname.startsWith("/__onboard/")) {
      res.writeHead(200, { "Content-Type": "text/html" });
      return res.end(
        "<html><body><h1>Simulated onboarding complete</h1></body></html>",
      );
    }

    const method = req.method ?? "GET";
    const body =
      method === "GET" || method === "DELETE" ? "" : await readBody(req);
    const contentType = String(req.headers["content-type"] ?? "");
    let params = {};
    if (body) {
      try {
        params = contentType.includes("application/json")
          ? JSON.parse(body)
          : parseFormBody(body);
      } catch {
        return stripeError(
          res,
          400,
          "invalid_request_error",
          "invalid_json",
          "Could not parse request body.",
        );
      }
    }
    const queryParams = Object.fromEntries(url.searchParams.entries());
    if (method === "GET") params = { ...queryParams };

    // Lab-only controls. The simulator only starts behind an explicit lab
    // opt-in, so these cannot be reached in production.
    if (pathname === "/__scenario" && method === "POST") {
      try {
        const updated = setScenario(params);
        return json(res, 200, {
          status: "ok",
          scenario: updated.scenario,
          webhooks: updated.webhooks,
        });
      } catch (controlError) {
        return stripeError(
          res,
          400,
          "invalid_request_error",
          "invalid_scenario",
          controlError.message,
        );
      }
    }

    if (pathname === "/__webhook" && method === "POST") {
      if (typeof params.type !== "string" || !params.object) {
        return stripeError(
          res,
          400,
          "invalid_request_error",
          "invalid_webhook",
          "type and object are required",
        );
      }
      const repeat = Math.max(1, Math.min(10, Number(params.repeat ?? 1)));
      const delayMs = Math.max(0, Number(params.delayMs ?? 0));
      const deliveries = [];
      for (let index = 0; index < repeat; index += 1) {
        if (delayMs > 0) await sleep(delayMs);
        const event = params.id
          ? {
              id: params.id,
              object: "event",
              created: Math.floor(Date.now() / 1000),
              type: params.type,
              livemode: false,
              data: { object: params.object },
              pending_webhooks: 1,
            }
          : newEvent(params.type, params.object);
        deliveries.push(await deliver(event));
      }
      return json(res, 200, { status: "ok", deliveries });
    }

    const idempotencyKey = String(req.headers["idempotency-key"] ?? "") || null;
    const hint = String(req.headers["x-sim-scenario"] ?? "") || null;
    if (hint)
      params = {
        ...params,
        metadata: { ...(params.metadata ?? {}), sim_scenario: hint },
      };
    const fingerprintValue = fingerprint(method, pathname, body, hint);

    if (idempotencyKey) {
      const existing = store.getIdempotency(idempotencyKey);
      if (existing) {
        if (existing.fingerprint !== fingerprintValue) {
          requestRecord({
            requestId: contextId(),
            operation: "idempotency",
            idempotencyKey,
            fingerprintValue,
            outcome: "idempotency-conflict",
            statusCode: 400,
          });
          return stripeError(
            res,
            400,
            "idempotency_error",
            "idempotency_key_in_use",
            "Keys for idempotent requests can only be used with the same parameters.",
          );
        }
        store.appendJournal({
          kind: "replay",
          requestId: contextId(),
          operation: "idempotent-replay",
          idempotencyKey,
          fingerprint: fingerprintValue,
          objectType: existing.objectType ?? null,
          objectId: existing.objectId ?? null,
          statusCode: existing.status,
        });
        return json(res, existing.status, existing.body, {
          "Idempotent-Replayed": "true",
        });
      }
    }

    const context = {
      res,
      url,
      port,
      requestId: contextId(),
      idempotencyKey,
      fingerprintValue,
      remember: (status, payload) => {
        if (!idempotencyKey) return;
        store.setIdempotency(idempotencyKey, {
          fingerprint: fingerprintValue,
          status,
          body: payload,
          objectType: payload?.object ?? null,
          objectId: payload?.id ?? null,
          createdAt: new Date().toISOString(),
        });
        store.commit();
      },
      json: (status, payload) => {
        context.remember(status, payload);
        return json(res, status, payload);
      },
    };

    const routes = [
      {
        match: /^\/v1\/payment_intents(?:\/([^/]+))?(?:\/(confirm|cancel))?$/,
        handler: (match) =>
          handleIntent(
            method,
            match[1] ?? null,
            match[2] ?? null,
            params,
            context,
          ),
      },
      {
        match: /^\/v1\/refunds(?:\/([^/]+))?$/,
        handler: (match) =>
          handleRefund(method, match[1] ?? null, params, context),
      },
      {
        match: /^\/v1\/customers(?:\/([^/]+))?$/,
        handler: (match) =>
          handleCustomer(method, match[1] ?? null, params, context),
      },
      {
        match: /^\/v1\/payment_methods(?:\/([^/]+))?(?:\/(attach|detach))?$/,
        handler: (match) =>
          handlePaymentMethod(
            method,
            match[1] ?? null,
            match[2] ?? null,
            params,
            context,
          ),
      },
      {
        match: /^\/v1\/setup_intents(?:\/([^/]+))?(?:\/(confirm))?$/,
        handler: (match) =>
          handleSetupIntent(
            method,
            match[1] ?? null,
            match[2] ?? null,
            params,
            context,
          ),
      },
      {
        match: /^\/v1\/charges(?:\/([^/]+))?$/,
        handler: (match) => handleCharge(method, match[1] ?? null, context),
      },
      {
        match: /^\/v1\/accounts(?:\/([^/]+))?$/,
        handler: (match) =>
          handleAccount(method, match[1] ?? null, params, context),
      },
      {
        match: /^\/v1\/account_links$/,
        handler: () => handleAccountLink(method, params, context),
      },
      {
        match: /^\/v1\/transfers(?:\/([^/]+))?$/,
        handler: (match) =>
          handleTransfer(method, match[1] ?? null, params, context),
      },
    ];

    for (const routeEntry of routes) {
      const match = pathname.match(routeEntry.match);
      if (!match) continue;
      const result = await routeEntry.handler(match);
      if (result !== null && result !== undefined) return result;
      return stripeError(
        res,
        404,
        "invalid_request_error",
        "resource_missing",
        "Unknown action for this resource",
      );
    }

    return stripeError(
      res,
      404,
      "invalid_request_error",
      "resource_missing",
      `No such route: ${method} ${pathname}`,
    );
  }

  let requestCounter = 0;
  function contextId() {
    requestCounter += 1;
    return `req_${Date.now()}_${requestCounter}`;
  }

  const server = createServer((req, res) => {
    route(req, res).catch((error) => {
      if (!res.headersSent && !res.destroyed) {
        stripeError(res, 500, "api_error", "simulator_error", error.message);
      }
    });
  });

  return {
    server,
    store,
    get webhooks() {
      return webhooks;
    },
    get scenario() {
      return scenario;
    },
    setScenario,
    host,
    get port() {
      const address = server.address();
      return address && typeof address === "object" ? address.port : port;
    },
    async listen() {
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, host, () => {
          server.removeListener("error", reject);
          resolve();
        });
      });
      return `http://${host}:${this.port}`;
    },
    async close() {
      if (!server.listening) return;
      await new Promise((resolve) => {
        server.close(resolve);
        if (typeof server.closeAllConnections === "function") {
          server.closeAllConnections();
        }
      });
    },
  };
}

function readFileSyncSafe(file) {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

export { SIM_VERSION };
