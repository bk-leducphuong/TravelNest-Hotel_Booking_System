/**
 * TravelNest — concurrent booking correctness (contention) suite.
 *
 * WRITE-CAPABLE and fixture-driven. It does not search or pick hotels: every
 * competitor hits the same controlled room/date tuple from the fixture created by
 * `scripts/fixtures/prepare-fixtures.sh`, so the measured thing is the inventory
 * invariant, not dataset luck.
 *
 * Cases (`--case`):
 *
 *   last-room            10 guests, one room  → at most one active allocation
 *   limited-stock        20 guests, five rooms → at most five
 *   duplicate-booking    identical concurrent requests, one Idempotency-Key
 *   cancellation-retry   concurrent cancellations of one prepared booking
 *
 * Each case has documented expected outcomes, not "any 4xx is fine":
 *   - `201` hold/booking → accepted
 *   - `409 ROOMS_NOT_AVAILABLE` → sold out (a business outcome, not a failure)
 *   - `409 REQUEST_IN_PROGRESS` / `409 BOOKING_*` → documented replay/conflict
 * Everything else is counted as unexpected and fails the suite.
 *
 * Successful holds stay active until every competitor has finished: releasing
 * them would hide the oversell. The verifier reconciles the database state after
 * the run, and it runs even when k6 fails.
 *
 * Authentication, fixture discovery and the prepared hold/booking happen outside
 * the timed window (scripts/fixtures/contention-prepare.mjs). Attempts start on a shared
 * timestamp with a recorded window; k6 is not a distributed barrier.
 */

import { check, sleep } from 'k6';
import { Trend, Counter } from 'k6/metrics';
import exec from 'k6/execution';

import { cfg, guard } from './lib/config.js';
import { createClient, json } from './lib/http.js';
import { makeHandleSummary } from './lib/summary.js';
import { HOLD_CASES, casePlan } from '../lib/fixtures/contention.mjs';

guard();

const CASE = cfg.caseName;
const fixture = cfg.fixture;
const tokens = cfg.authTokens;

// `k6 inspect` loads the module without runtime env, so the plan falls back to a
// single-VU placeholder there. A real run always has CASE; setup() refuses to
// start without it, before any request is sent.
const plan = CASE
  ? casePlan(CASE, { identities: fixture?.identities?.length ?? 0 })
  : { case: '', capacity: 1, replicas: null, vuCount: 1, expectedAccepted: null };

const attempts = new Counter('contention_attempts');
const attemptAt = new Trend('contention_attempt_ms');
const accepted = new Counter('business_accepted');
const soldOut = new Counter('business_sold_out');
const inProgress = new Counter('business_in_progress');
const replay = new Counter('business_replay');
const conflict = new Counter('business_conflict');
const unexpected = new Counter('contention_unexpected');

const ENDPOINTS_BY_CASE = {
  'last-room': ['contention-hold'],
  'limited-stock': ['contention-hold'],
  'hold-expiry': ['contention-hold'],
  'duplicate-booking': ['contention-booking'],
  'cancellation-retry': ['contention-cancel'],
  'duplicate-payment-event': ['webhook-payment-event'],
};

const EXPECTED_ACCEPTED = HOLD_CASES.includes(CASE)
  ? plan.expectedAccepted
  : null;

export const options = {
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  scenarios: {
    contention: {
      executor: 'per-vu-iterations',
      vus: plan.vuCount,
      iterations: 1,
      maxDuration: cfg.duration,
      gracefulStop: '10s',
    },
  },
  hosts: cfg.hosts,
  thresholds: {
    checks: ['rate>0.99'],
    contention_unexpected: ['count<1'],
    ...(EXPECTED_ACCEPTED === null
      ? {}
      : { business_accepted: [`count==${EXPECTED_ACCEPTED}`] }),
  },
};

/**
 * A common attempt timestamp, set a few seconds ahead so every VU is initialized
 * and waiting when the window opens.
 */
export function setup() {
  if (!CASE) {
    exec.test.abort('CASE is required for the contention suite (run-contention.sh sets it).');
  }
  return { startAt: Date.now() + 3000 };
}

function waitForWindow(startAt) {
  const remaining = (startAt - Date.now()) / 1000;
  if (remaining > 0) sleep(remaining);
}

function tokenForVu() {
  // Limited-stock runs 20 competitors; the fixture carries one identity each.
  return tokens[(exec.vu.idInTest - 1) % tokens.length];
}

function clientForVu() {
  return createClient({ baseUrl: cfg.baseUrl, bypassToken: cfg.bypassToken });
}

function errorCode(response) {
  return json(response)?.error?.code ?? null;
}

function mark(name, outcome) {
  switch (outcome) {
    case 'accepted':
      accepted.add(1, { case: name });
      break;
    case 'sold_out':
      soldOut.add(1, { case: name });
      break;
    case 'in_progress':
      inProgress.add(1, { case: name });
      break;
    case 'replay':
      replay.add(1, { case: name });
      break;
    case 'conflict':
      conflict.add(1, { case: name });
      break;
    default:
      unexpected.add(1, { case: name, status: String(outcome) });
      break;
  }
}

function holdBody() {
  return {
    hotelId: fixture.hotelId,
    checkInDate: fixture.checkIn,
    checkOutDate: fixture.checkOut,
    numberOfGuests: 1,
    rooms: [{ roomId: fixture.roomId, quantity: 1 }],
    currency: 'USD',
  };
}

/** POST /hold: 201 accepted, 409 ROOMS_NOT_AVAILABLE expected sold-out. */
function runHoldAttempt(client) {
  const response = client.post('/hold', 'contention-hold', holdBody(), {
    Authorization: `Bearer ${tokenForVu()}`,
  });
  const code = errorCode(response);

  if (response.status === 201) {
    mark(CASE, 'accepted');
  } else if (response.status === 409 && code === 'ROOMS_NOT_AVAILABLE') {
    mark(CASE, 'sold_out');
  } else {
    mark(CASE, response.status);
  }

  check(response, {
    'hold: accepted or sold out': (r) =>
      r.status === 201 || (r.status === 409 && errorCode(r) === 'ROOMS_NOT_AVAILABLE'),
  });
}

function bookingBody() {
  return {
    holdId: cfg.caseContext.holdId,
    guestDetails: {
      fullName: 'Load Test Guest',
      email: tokens.length > 0 ? fixture.identities[0].username : 'loadtest@example.com',
      phoneNumber: '+10000000000',
      country: 'VN',
      bookingFor: 'self',
      travellingForWork: false,
    },
    specialRequests: `k6 load test ${fixture.runId} — safe to cancel`,
  };
}

/** POST /bookings with the same key: 201 accepted/replay or 409 in progress. */
function runDuplicateBooking(client) {
  const response = client.post(
    '/bookings',
    'contention-booking',
    bookingBody(),
    {
      Authorization: `Bearer ${tokens[0]}`,
      'Idempotency-Key': cfg.caseContext.idempotencyKey,
    }
  );

  const body = json(response);
  if (response.status === 201) {
    mark(CASE, body?.data?.idempotentReplay ? 'replay' : 'accepted');
  } else if (response.status === 409 && body?.error?.code === 'REQUEST_IN_PROGRESS') {
    mark(CASE, 'in_progress');
  } else {
    mark(CASE, response.status);
  }

  check(response, {
    'booking: one effect or documented in-progress': (r) => {
      if (r.status === 201) return true;
      return r.status === 409 && json(r)?.error?.code === 'REQUEST_IN_PROGRESS';
    },
  });
}

const CANCEL_CONFLICT_CODES = new Set([
  'BOOKING_ALREADY_CANCELLED',
  'BOOKING_STATUS_CHANGED',
  'INVALID_BOOKING_STATUS_TRANSITION',
]);

/** DELETE /bookings/:id: one cancellation, the rest documented replays. */
function runCancellationRetry(client) {
  const response = client.del(
    `/bookings/${cfg.caseContext.bookingId}`,
    'contention-cancel',
    { quoteId: cfg.caseContext.quoteId },
    { Authorization: `Bearer ${tokens[0]}` }
  );

  const body = json(response);
  if (response.status === 200) {
    mark(CASE, body?.data?.idempotentReplay ? 'replay' : 'accepted');
  } else if (response.status === 409 && CANCEL_CONFLICT_CODES.has(body?.error?.code)) {
    mark(CASE, 'conflict');
  } else {
    mark(CASE, response.status);
  }

  check(response, {
    'cancel: cancelled or documented replay': (r) => {
      if (r.status === 200) return true;
      return r.status === 409 && CANCEL_CONFLICT_CODES.has(json(r)?.error?.code);
    },
  });
}

/**
 * POST a correctly signed Stripe event. The same event id is delivered by every
 * VU: one delivery must own the effect, the rest must be duplicate/busy.
 */
function runPaymentEvent(client) {
  const response = client.postRaw(
    '/webhooks/stripe',
    'webhook-payment-event',
    cfg.caseContext.eventJson,
    {
      'Content-Type': 'application/json',
      'Stripe-Signature': cfg.caseContext.signature,
    }
  );

  const body = json(response);
  if (response.status === 200 && body?.received === true && body?.duplicate !== true) {
    mark(CASE, 'accepted');
  } else if (response.status === 200 && body?.duplicate === true) {
    mark(CASE, 'replay');
  } else if (response.status === 503) {
    mark(CASE, 'in_progress');
  } else {
    mark(CASE, response.status);
  }

  check(response, {
    'payment event: processed, duplicate or retryable': (r) => {
      if (r.status === 200) return json(r)?.received === true;
      return r.status === 503;
    },
  });
}

export default function (data) {
  waitForWindow(data.startAt);
  attemptAt.add(Date.now());
  attempts.add(1, { case: CASE });

  const client = clientForVu();

  if (CASE === 'duplicate-booking') {
    runDuplicateBooking(client);
    return;
  }
  if (CASE === 'cancellation-retry') {
    runCancellationRetry(client);
    return;
  }
  if (CASE === 'duplicate-payment-event') {
    runPaymentEvent(client);
    return;
  }
  runHoldAttempt(client);
}

export const handleSummary = makeHandleSummary({
  endpoints: ENDPOINTS_BY_CASE[CASE] ?? undefined,
  businessMetrics: true,
});
