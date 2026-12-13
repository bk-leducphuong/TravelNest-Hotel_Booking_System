#!/usr/bin/env node
/**
 * Prepare the untimed part of a contention case.
 *
 * Outside the measured window this script:
 *   1. mints an access token per fixture identity (verified password grant);
 *   2. for `duplicate-booking`, creates the hold that the concurrent requests
 *      will all try to convert;
 *   3. for `cancellation-retry`, creates the hold, the pending booking and a
 *      cancellation quote that the concurrent requests will all use.
 *
 * It writes a 0600 context file (tokens included) and, optionally, the complete
 * docker env file for the k6 run. Nothing here is timed; the k6 suite receives
 * the prepared state and only fires the competing requests.
 *
 *   node scripts/fixtures/contention-prepare.mjs --fixture FILE --case last-room \
 *     --run-id contention-... --out /tmp/ctx.json
 */

import path from 'node:path';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { createHmac, randomUUID } from 'node:crypto';
import {
  parseFlags,
  printAndExit,
  readJson,
  requireFlag,
  writeJson,
} from '../../lib/runtime.mjs';
import { validateFixture, fixtureNights } from '../../lib/fixtures/fixture.mjs';
import { casePlan, identitiesNeeded } from '../../lib/fixtures/contention.mjs';
import { audienceList, decodeJwt, mintToken } from '../../lib/keycloak.mjs';
import { parseEnvFile } from '../../lib/config/config.mjs';

const BOOLEANS = ['dry-run', 'help'];

function usage() {
  printAndExit(
    [
      'usage: contention-prepare.mjs --fixture FILE --case NAME --run-id ID --out FILE',
      '       [--k6-env-file FILE --resolved FILE] [--stripe-env-file FILE] [--dry-run]',
    ].join('\n')
  );
}

/** Stripe test credentials: environment first, then the API's env file. */
function stripeCredentials(envFile) {
  let fileEnv = {};
  try {
    fileEnv = parseEnvFile(readFileSync(envFile, 'utf8'));
  } catch {
    fileEnv = {};
  }

  const secretKey = process.env.STRIPE_SECRET_KEY ?? fileEnv.STRIPE_SECRET_KEY ?? '';
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET ?? fileEnv.STRIPE_WEBHOOK_SECRET ?? '';

  if (!secretKey.startsWith('sk_test_')) {
    throw new Error(
      'duplicate-payment-event needs a Stripe test secret key (sk_test_...): ' +
        'set STRIPE_SECRET_KEY in the environment or in the API env file'
    );
  }
  if (!webhookSecret.startsWith('whsec_')) {
    throw new Error(
      'duplicate-payment-event needs the webhook signing secret (whsec_...): ' +
        'set STRIPE_WEBHOOK_SECRET in the environment or in the API env file'
    );
  }

  return { secretKey, webhookSecret };
}

async function stripeRequest(secretKey, method, route, params) {
  const headers = { Authorization: `Bearer ${secretKey}` };
  let body;
  if (params) {
    headers['content-type'] = 'application/x-www-form-urlencoded';
    body = new URLSearchParams(params).toString();
  }

  const response = await fetch(`https://api.stripe.com/v1${route}`, { method, headers, body });
  const text = await response.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  if (!response.ok) {
    const detail = parsed?.error?.message ?? text.slice(0, 200);
    throw new Error(`Stripe ${method} ${route} failed: HTTP ${response.status} ${detail}`);
  }
  return parsed;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** The Stripe signature scheme: `t=<ts>,v1=<hmac-sha256(secret, "<ts>.<body>")>`. */
function signPayload(webhookSecret, rawBody, timestampSeconds = Math.floor(Date.now() / 1000)) {
  const signature = createHmac('sha256', webhookSecret)
    .update(`${timestampSeconds}.${rawBody}`)
    .digest('hex');
  return `t=${timestampSeconds},v1=${signature}`;
}

function pick(body, paths) {
  for (const candidate of paths) {
    const value = candidate.split('.').reduce((acc, key) => (acc == null ? acc : acc[key]), body);
    if (value) return value;
  }
  return null;
}

async function apiRequest({ baseUrl, path: route, method = 'GET', token, body, headers = {} }) {
  const response = await fetch(`${baseUrl}/api/v1${route}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  return { status: response.status, body: parsed };
}

function holdBody(fixture) {
  return {
    hotelId: fixture.hotelId,
    checkInDate: fixture.checkIn,
    checkOutDate: fixture.checkOut,
    numberOfGuests: 1,
    rooms: [{ roomId: fixture.roomId, quantity: 1 }],
    currency: 'USD',
  };
}

function bookingBody(fixture, holdId) {
  return {
    holdId,
    guestDetails: {
      fullName: 'Load Test Guest',
      email: fixture.identities[0].username,
      phoneNumber: '+10000000000',
      country: 'VN',
      bookingFor: 'self',
      travellingForWork: false,
    },
    specialRequests: `k6 load test ${fixture.runId} — safe to cancel`,
  };
}

function writeEnvFile(filePath, config, fixture, tokens, context) {
  const lines = [];
  for (const [key, value] of Object.entries(config.k6Env ?? {})) {
    lines.push(`${key}=${value}`);
  }
  lines.push('RESULT_DIR=/out');
  lines.push(`FIXTURE_JSON=${JSON.stringify(fixture)}`);
  lines.push(`AUTH_TOKENS_JSON=${JSON.stringify(tokens)}`);
  lines.push(`CASE_CONTEXT_JSON=${JSON.stringify(context)}`);

  writeFileSync(path.resolve(filePath), `${lines.join('\n')}\n`, { mode: 0o600 });
  chmodSync(path.resolve(filePath), 0o600);
}

async function main(argv) {
  const { flags, error } = parseFlags(argv, { booleans: BOOLEANS });
  if (error) return printAndExit([`error: ${error}`], 2);
  if (flags.help) return usage();

  const fixtureFile = requireFlag(flags, 'fixture', '--fixture is required');
  const caseName = requireFlag(flags, 'case', '--case is required');
  const runId = requireFlag(flags, 'run-id', '--run-id is required (used for idempotency keys)');
  const out = requireFlag(flags, 'out', '--out is required');

  const validated = validateFixture(readJson(fixtureFile));
  if (!validated.ok) {
    return printAndExit(
      ['error: invalid fixture', ...validated.errors.map((e) => `  - ${e.message}`)],
      2
    );
  }
  const fixture = validated.fixture;
  const plan = casePlan(caseName, { identities: fixture.identities.length });
  const actors = fixture.identities.slice(
    0,
    identitiesNeeded(caseName, { identities: fixture.identities.length })
  );

  const operations = [`mint ${actors.length} identity token(s) against ${fixture.keycloak?.url}`];
  if (caseName === 'duplicate-booking') {
    operations.push(`create one hold as ${actors[0].username} (the shared target)`);
  }
  if (caseName === 'cancellation-retry') {
    operations.push(
      `create one hold, one pending booking and one cancellation quote as ${actors[0].username}`
    );
  }
  if (caseName === 'hold-expiry') {
    operations.push(`create one hold as ${actors[0].username}, then force it past expires_at`);
    operations.push('wait for the BullMQ hold-expiry worker to release it');
  }
  if (caseName === 'duplicate-payment-event') {
    operations.push(
      'create one hold + pending booking + Stripe test PaymentIntent, and confirm it with pm_card_visa'
    );
    operations.push('capture/synthesize the payment_intent.succeeded event and sign it');
  }

  if (flags['dry-run']) {
    return printAndExit([
      `case:   ${caseName} (${plan.description})`,
      `window: ${fixture.checkIn}..${fixture.checkOut} (${fixtureNights(fixture).length} night(s))`,
      `vus:    ${plan.vuCount}${plan.expectedAccepted === null ? '' : `, expected accepted ${plan.expectedAccepted}`}`,
      '',
      'planned operations:',
      ...operations.map((op) => `  - ${op}`),
      '',
      'dry run: no tokens minted, no holds created, nothing written',
    ]);
  }

  const tokenResults = [];
  for (const identity of actors) {
    const token = await mintToken(fixture.keycloak, identity.username, identity.password);
    if (!token) throw new Error(`identity ${identity.index} could not authenticate`);
    const claims = decodeJwt(token);
    const audiences = audienceList(claims);
    if (claims.email_verified !== true) {
      throw new Error(`identity ${identity.index} is missing email_verified`);
    }
    if (fixture.keycloak.audience && !audiences.includes(fixture.keycloak.audience)) {
      throw new Error(
        `identity ${identity.index} audience is ${audiences.join(',')} (expected ${fixture.keycloak.audience})`
      );
    }
    tokenResults.push(token);
  }

  const context = { ready: true, case: caseName };
  const primaryToken = tokenResults[0];

  const needsPreparedHold = [
    'duplicate-booking',
    'cancellation-retry',
    'hold-expiry',
    'duplicate-payment-event',
  ].includes(caseName);

  if (needsPreparedHold) {
    const hold = await apiRequest({
      baseUrl: fixture.apiBaseUrl,
      path: '/hold',
      method: 'POST',
      token: primaryToken,
      body: holdBody(fixture),
    });
    if (hold.status !== 201) {
      throw new Error(`prepared hold failed: HTTP ${hold.status} ${JSON.stringify(hold.body)}`);
    }
    context.holdId = pick(hold.body, ['data.holdId', 'data.hold.id', 'data.id']);
    context.idempotencyKey = `k6-contention:${runId}:${caseName}`;
  }

  if (caseName === 'cancellation-retry') {
    const booking = await apiRequest({
      baseUrl: fixture.apiBaseUrl,
      path: '/bookings',
      method: 'POST',
      token: primaryToken,
      body: bookingBody(fixture, context.holdId),
      headers: { 'Idempotency-Key': context.idempotencyKey },
    });
    if (booking.status !== 201) {
      throw new Error(`prepared booking failed: HTTP ${booking.status} ${JSON.stringify(booking.body)}`);
    }
    context.bookingId = pick(booking.body, [
      'data.bookingId',
      'data.booking.id',
      'data.id',
    ]);
    const quote = await apiRequest({
      baseUrl: fixture.apiBaseUrl,
      path: `/bookings/${context.bookingId}/cancellation-quote`,
      token: primaryToken,
    });
    if (quote.status !== 200) {
      throw new Error(`cancellation quote failed: HTTP ${quote.status} ${JSON.stringify(quote.body)}`);
    }
    context.quoteId = pick(quote.body, ['data.quoteId', 'data.cancellationPolicy.quoteId']);
  }

  // One signed payment_intent.succeeded event, prepared (not delivered) here.
  if (caseName === 'duplicate-payment-event') {
    const booking = await apiRequest({
      baseUrl: fixture.apiBaseUrl,
      path: '/bookings',
      method: 'POST',
      token: primaryToken,
      body: bookingBody(fixture, context.holdId),
      headers: { 'Idempotency-Key': context.idempotencyKey },
    });
    if (booking.status !== 201) {
      throw new Error(`prepared booking failed: HTTP ${booking.status} ${JSON.stringify(booking.body)}`);
    }
    context.bookingId = pick(booking.body, ['data.bookingId', 'data.booking.id', 'data.id']);

    const intentResponse = await apiRequest({
      baseUrl: fixture.apiBaseUrl,
      path: `/bookings/${context.bookingId}/payment-intent`,
      method: 'POST',
      token: primaryToken,
      body: {},
    });
    if (intentResponse.status !== 201) {
      throw new Error(
        `payment intent failed: HTTP ${intentResponse.status} ${JSON.stringify(intentResponse.body)}`
      );
    }
    context.paymentIntentId = pick(intentResponse.body, ['data.paymentIntentId']);
    if (!context.paymentIntentId) throw new Error('payment intent response has no paymentIntentId');

    const stripeEnvFile = flags['stripe-env-file'] ?? 'server/.env.development';
    const { secretKey, webhookSecret } = stripeCredentials(stripeEnvFile);

    process.stdout.write(`confirming ${context.paymentIntentId} with a Stripe test card...\n`);
    await stripeRequest(secretKey, 'POST', `/payment_intents/${context.paymentIntentId}/confirm`, {
      payment_method: 'pm_card_visa',
    });

    let intent = null;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      intent = await stripeRequest(secretKey, 'GET', `/payment_intents/${context.paymentIntentId}`);
      if (intent.status === 'succeeded') break;
      await sleep(500);
    }
    if (intent?.status !== 'succeeded') {
      throw new Error(`payment intent did not succeed (status: ${intent?.status ?? 'unknown'})`);
    }

    // Prefer the provider's own event; fall back to a signed event built from the
    // real succeeded intent if the Events API has not surfaced it yet.
    let event = null;
    for (let attempt = 0; attempt < 10 && !event; attempt += 1) {
      const events = await stripeRequest(
        secretKey,
        'GET',
        '/events?type=payment_intent.succeeded&limit=20'
      );
      event =
        events?.data?.find(
          (candidate) => candidate?.data?.object?.id === context.paymentIntentId
        ) ?? null;
      if (!event) await sleep(500);
    }

    if (event) {
      context.paymentEventSource = 'stripe-event';
    } else {
      context.paymentEventSource = 'signed-intent';
      event = {
        id: `evt_loadtest_${randomUUID().replace(/-/g, '')}`,
        object: 'event',
        api_version: '2024-12-18.acacia',
        created: Math.floor(Date.now() / 1000),
        type: 'payment_intent.succeeded',
        livemode: false,
        pending_webhooks: 0,
        request: { id: null, idempotency_key: null },
        data: { object: intent },
      };
    }

    context.eventId = event.id;
    context.eventJson = JSON.stringify(event);
    context.signature = signPayload(webhookSecret, context.eventJson);
  }

  writeJson(path.resolve(out), {
    schemaVersion: 1,
    case: caseName,
    runId,
    plan,
    tokens: tokenResults,
    context,
  }, { mode: 0o600 });

  if (flags['k6-env-file']) {
    const resolved = readJson(requireFlag(flags, 'resolved', '--resolved is required with --k6-env-file'));
    writeEnvFile(flags['k6-env-file'], resolved, fixture, tokenResults, context);
  }

  return printAndExit([
    `prepared ${caseName}: vus=${plan.vuCount}` +
      (plan.expectedAccepted === null ? '' : `, expected accepted=${plan.expectedAccepted}`) +
      (context.holdId ? `, hold=${context.holdId}` : '') +
      (context.bookingId ? `, booking=${context.bookingId}` : '') +
      (context.quoteId ? `, quote=${context.quoteId}` : ''),
  ]);
}

main(process.argv.slice(2)).catch((error) => {
  process.stderr.write(`error: ${error.message}\n`);
  process.exitCode = 1;
});
