import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  defaultStay,
  fixtureMarker,
  fixtureNights,
  validateFixture,
} from '../lib/fixtures/fixture.mjs';
import { casePlan, CONTENTION_CASE_NAMES, identitiesNeeded } from '../lib/fixtures/contention.mjs';
import {
  renderCleanupFixtureSql,
  renderPrepareFixtureSql,
  renderResetFixtureSql,
} from '../lib/fixtures/fixture-sql.mjs';
import { evaluateVerification } from '../lib/verify/verification.mjs';
import { parsePhaseMarkers } from '../lib/analysis/phases.mjs';

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const LOADTEST_DIR = path.resolve(TESTS_DIR, '..');
const SQL_DIR = path.join(LOADTEST_DIR, 'scripts/fixtures/sql');

function fixture(overrides = {}) {
  return {
    schemaVersion: 1,
    runId: 'contention-fixture-test',
    target: 'local',
    apiBaseUrl: 'http://localhost:3000',
    keycloak: {
      url: 'http://localhost:8080',
      realm: 'travelnest',
      clientId: 'travelnest-loadtest',
      audience: 'travelnest-web',
    },
    hotelId: '11111111-1111-4111-8111-111111111111',
    roomId: '22222222-2222-4222-8222-222222222222',
    marker: fixtureMarker('contention-fixture-test'),
    checkIn: '2999-03-01',
    checkOut: '2999-03-03',
    defaultRooms: 5,
    identities: Array.from({ length: 10 }, (_, index) => ({
      index: index + 1,
      username: `loadtest+contention-test-${index + 1}@example.com`,
      password: 'not-a-real-password',
      subject: null,
    })),
    createdAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

function business(overrides = {}) {
  return {
    accepted: 0,
    soldOut: 0,
    inProgress: 0,
    replay: 0,
    conflict: 0,
    unexpected: 0,
    attemptWindowMs: 2,
    ...overrides,
  };
}

function healthyDb(fixtureValue, { totalRooms = 1, held = 1, booked = 0 } = {}) {
  const dates = fixtureNights(fixtureValue);
  return {
    inventory: dates.map((date) => ({
      date,
      total_rooms: String(totalRooms),
      booked_rooms: String(booked),
      held_rooms: String(held),
      status: 'open',
    })),
    holdsByDate: dates.map((date) => ({ date, qty: String(held) })),
    bookingsByDate: dates.map((date) => ({ date, qty: String(booked) })),
    fixtureBookings: [],
    duplicateHolds: [],
  };
}

test('the committed fixture schema validates and normalizes', () => {
  const result = validateFixture(fixture());
  assert.equal(result.ok, true);
  assert.equal(result.fixture.identities.length, 10);
  assert.equal(result.fixture.marker, 'loadtest-fixture:contention-fixture-test');
});

test('invalid fixtures are rejected with reasons', () => {
  assert.equal(validateFixture(fixture({ hotelId: 'not-a-uuid' })).ok, false);
  assert.equal(validateFixture(fixture({ checkIn: '2999-02-30' })).ok, false);
  assert.equal(validateFixture(fixture({ checkOut: '2999-03-01' })).ok, false);
  assert.equal(
    validateFixture(fixture({ identities: [{ index: 1, username: 'a@example.com', password: 'secret123' }] })).ok,
    false
  );

  const duplicate = fixture();
  duplicate.identities[1].username = duplicate.identities[0].username;
  assert.equal(validateFixture(duplicate).ok, false);

  assert.equal(validateFixture(fixture({ target: 'prod' })).ok, false);
});

test('fixture nights are checkIn inclusive and checkOut exclusive', () => {
  assert.deepEqual(fixtureNights(fixture()), ['2999-03-01', '2999-03-02']);
});

test('default stay is two nights starting two days out', () => {
  const stay = defaultStay(new Date('2026-12-01T12:00:00.000Z'));
  assert.deepEqual(stay, { checkIn: '2026-12-03', checkOut: '2026-12-05' });
});

test('case plans agree across the suite, runner and verifier', () => {
  assert.deepEqual(CONTENTION_CASE_NAMES, [
    'last-room',
    'limited-stock',
    'duplicate-booking',
    'cancellation-retry',
    'hold-expiry',
    'duplicate-payment-event',
  ]);

  assert.deepEqual(casePlan('last-room', { identities: 20 }), {
    case: 'last-room',
    capacity: 1,
    replicas: null,
    vuCount: 10,
    expectedAccepted: 1,
    description: '10 guests request the one remaining room for identical dates',
  });

  const limited = casePlan('limited-stock', { identities: 20 });
  assert.equal(limited.vuCount, 20);
  assert.equal(limited.expectedAccepted, 5);

  // Fewer identities than attempts is allowed: the plan shrinks, it does not lie.
  const small = casePlan('limited-stock', { identities: 3 });
  assert.equal(small.vuCount, 3);
  assert.equal(small.expectedAccepted, 3);

  const duplicate = casePlan('duplicate-booking', { identities: 10 });
  assert.equal(duplicate.vuCount, 5);
  assert.equal(duplicate.expectedAccepted, null);

  const expiry = casePlan('hold-expiry', { identities: 20 });
  assert.equal(expiry.vuCount, 10);
  assert.equal(expiry.expectedAccepted, 1);

  const payment = casePlan('duplicate-payment-event', { identities: 20 });
  assert.equal(payment.vuCount, 3);
  assert.equal(payment.expectedAccepted, null);

  // Only hold cases need one identity per competitor.
  assert.equal(identitiesNeeded('last-room', { identities: 20 }), 20);
  assert.equal(identitiesNeeded('hold-expiry', { identities: 20 }), 20);
  assert.equal(identitiesNeeded('duplicate-payment-event', { identities: 20 }), 1);
  assert.equal(identitiesNeeded('duplicate-booking', { identities: 20 }), 1);
});

test('SQL templates render with validated values only', () => {
  const prepare = renderPrepareFixtureSql(
    fixture(),
    5,
    readFileSync(path.join(SQL_DIR, 'prepare-fixtures.sql'), 'utf8')
  );
  assert.match(prepare, /'11111111-1111-4111-8111-111111111111'/);
  assert.match(prepare, /'2999-03-01', 5, 0, 0/);
  assert.equal(prepare.includes('__'), false);

  const reset = renderResetFixtureSql(
    fixture(),
    1,
    readFileSync(path.join(SQL_DIR, 'reset-fixture.sql'), 'utf8')
  );
  assert.match(reset, /total_rooms = 1/);
  assert.match(reset, /'2999-03-01', 1, 0, 0/);

  const cleanup = renderCleanupFixtureSql(
    fixture(),
    readFileSync(path.join(SQL_DIR, 'cleanup-fixture.sql'), 'utf8')
  );
  assert.match(cleanup, /hotel_id = '11111111-1111-4111-8111-111111111111'/);
});

test('SQL rendering refuses values that could escape the statement', () => {
  assert.throws(() =>
    renderPrepareFixtureSql(
      fixture({ marker: "x'; DROP TABLE hotels; --" }),
      1,
      readFileSync(path.join(SQL_DIR, 'prepare-fixtures.sql'), 'utf8')
    )
  );

  assert.throws(() =>
    renderPrepareFixtureSql(
      fixture({ hotelId: "x' OR '1'='1" }),
      1,
      readFileSync(path.join(SQL_DIR, 'prepare-fixtures.sql'), 'utf8')
    )
  );

  assert.throws(() =>
    renderPrepareFixtureSql(
      fixture(),
      1.5,
      readFileSync(path.join(SQL_DIR, 'prepare-fixtures.sql'), 'utf8')
    )
  );
});

test('a healthy last-room run verifies', () => {
  const f = fixture();
  const verification = evaluateVerification({
    fixture: f,
    caseName: 'last-room',
    plan: casePlan('last-room', { identities: f.identities.length }),
    summary: { business: business({ accepted: 1, soldOut: 9 }) },
    db: healthyDb(f, { totalRooms: 1, held: 1 }),
  });

  assert.equal(verification.ok, true);
  assert.equal(verification.checks.every((entry) => entry.ok), true);
});

test('an oversold date fails verification even when k6 exited 0', () => {
  const f = fixture();
  const db = healthyDb(f, { totalRooms: 1, held: 1 });
  db.inventory[0].held_rooms = '6';
  db.holdsByDate[0].qty = '6';

  const verification = evaluateVerification({
    fixture: f,
    caseName: 'last-room',
    plan: casePlan('last-room', { identities: f.identities.length }),
    summary: { business: business({ accepted: 6, soldOut: 4 }) },
    db,
  });

  assert.equal(verification.ok, false);
  const oversell = verification.checks.find((entry) => entry.id === 'no_oversell');
  assert.equal(oversell.ok, false);
  assert.equal(
    verification.checks.find((entry) => entry.id === 'accepted_matches_capacity').ok,
    false
  );
});

test('a counter that disagrees with the rows fails reconciliation', () => {
  const f = fixture();
  const db = healthyDb(f, { totalRooms: 5, held: 3 });
  db.holdsByDate[0].qty = '2';

  const verification = evaluateVerification({
    fixture: f,
    caseName: 'limited-stock',
    plan: casePlan('limited-stock', { identities: f.identities.length }),
    summary: { business: business({ accepted: 3, soldOut: 7 }) },
    db,
  });

  assert.equal(verification.ok, false);
  assert.equal(
    verification.checks.find((entry) => entry.id === 'held_matches_active_holds').ok,
    false
  );
});

test('a missing k6 summary is never a correctness pass', () => {
  const f = fixture();
  const verification = evaluateVerification({
    fixture: f,
    caseName: 'last-room',
    plan: casePlan('last-room', { identities: f.identities.length }),
    summary: null,
    db: healthyDb(f),
  });

  assert.equal(verification.ok, false);
  assert.equal(
    verification.checks.find((entry) => entry.id === 'requests_accounted_for').ok,
    false
  );
});

test('duplicate-booking verification requires one booking for the prepared hold', () => {
  const f = fixture();
  const context = { holdId: '33333333-3333-4333-8333-333333333333' };
  const db = healthyDb(f, { totalRooms: 1, held: 0, booked: 1 });
  db.fixtureBookings = [{ id: 'booking-a', status: 'pending_payment', hold_id: context.holdId }];

  const ok = evaluateVerification({
    fixture: f,
    caseName: 'duplicate-booking',
    plan: casePlan('duplicate-booking', { identities: f.identities.length }),
    summary: { business: business({ accepted: 1, inProgress: 4 }) },
    context,
    db,
  });
  assert.equal(ok.ok, true);

  const bad = evaluateVerification({
    fixture: f,
    caseName: 'duplicate-booking',
    plan: casePlan('duplicate-booking', { identities: f.identities.length }),
    summary: { business: business({ accepted: 1, inProgress: 4 }) },
    context,
    db: {
      ...db,
      duplicateHolds: [{ hold_id: context.holdId, count: '2' }],
      fixtureBookings: [
        ...db.fixtureBookings,
        { id: 'booking-b', status: 'pending_payment', hold_id: context.holdId },
      ],
    },
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.checks.find((entry) => entry.id === 'one_booking_effect').ok, false);
});

test('cancellation verification requires a cancelled booking and released inventory', () => {
  const f = fixture();
  const context = { bookingId: '44444444-4444-4444-8444-444444444444' };
  const db = healthyDb(f, { totalRooms: 1, held: 0, booked: 0 });
  db.fixtureBookings = [{ id: context.bookingId, status: 'cancelled', hold_id: 'h' }];

  const ok = evaluateVerification({
    fixture: f,
    caseName: 'cancellation-retry',
    plan: casePlan('cancellation-retry', { identities: f.identities.length }),
    summary: { business: business({ accepted: 1, replay: 4 }) },
    context,
    db,
  });
  assert.equal(ok.ok, true);

  const stillBooked = evaluateVerification({
    fixture: f,
    caseName: 'cancellation-retry',
    plan: casePlan('cancellation-retry', { identities: f.identities.length }),
    summary: { business: business({ accepted: 1, replay: 4 }) },
    context,
    db: {
      ...db,
      bookingsByDate: db.bookingsByDate.map((row) => ({ ...row, qty: '1' })),
      inventory: db.inventory.map((row) => ({ ...row, booked_rooms: '1' })),
    },
  });
  assert.equal(stillBooked.ok, false);
  assert.equal(
    stillBooked.checks.find((entry) => entry.id === 'inventory_released_after_cancel').ok,
    false
  );
});

test('hold-expiry verifies only once the worker has actually expired the hold', () => {
  const f = fixture();
  const context = { holdId: '55555555-5555-4555-8555-555555555555' };
  const db = healthyDb(f, { totalRooms: 1, held: 1 });
  db.fixtureHolds = [
    {
      id: context.holdId,
      status: 'expired',
      released_at: '2026-12-01T12:00:00.000Z',
    },
  ];

  const plan = casePlan('hold-expiry', { identities: f.identities.length });
  const ok = evaluateVerification({
    fixture: f,
    caseName: 'hold-expiry',
    plan,
    summary: { business: business({ accepted: 1, soldOut: 9 }) },
    context,
    db,
  });
  assert.equal(ok.ok, true);
  assert.equal(
    ok.checks.find((entry) => entry.id === 'expired_hold_released_once').ok,
    true
  );
  assert.equal(
    ok.checks.find((entry) => entry.id === 'capacity_restored_without_double_release').ok,
    true
  );

  const stillActive = evaluateVerification({
    fixture: f,
    caseName: 'hold-expiry',
    plan,
    summary: { business: business({ accepted: 1, soldOut: 9 }) },
    context,
    db: {
      ...db,
      fixtureHolds: [{ id: context.holdId, status: 'active', released_at: null }],
    },
  });
  assert.equal(stillActive.ok, false);
  assert.equal(
    stillActive.checks.find((entry) => entry.id === 'expired_hold_released_once').ok,
    false
  );
});

function paymentDb(f) {
  const db = healthyDb(f, { totalRooms: 1, held: 0, booked: 1 });
  db.fixtureBookings = [
    {
      id: 'booking-payment',
      status: 'confirmed',
      confirmed_at: '2026-12-01T12:00:00.000Z',
      hold_id: 'hold-payment',
    },
  ];
  db.paymentEffects = {
    transactions: [{ id: 'tx-1', status: 'completed', stripe_charge_id: 'ch_test_1' }],
    payments: [{ id: 'pay-1', transaction_id: 'tx-1', payment_status: 'succeeded' }],
    ledger: [
      { entry_group_id: 'group-1', direction: 'debit', amount: '100.00' },
      { entry_group_id: 'group-1', direction: 'credit', amount: '100.00' },
    ],
    refunds: [],
    webhookStatuses: ['processed'],
  };
  return db;
}

test('duplicate-payment-event verifies one confirmation, payment and ledger effect', () => {
  const f = fixture();
  const context = { bookingId: 'booking-payment', eventId: 'evt_test_1' };
  const plan = casePlan('duplicate-payment-event', { identities: f.identities.length });

  const ok = evaluateVerification({
    fixture: f,
    caseName: 'duplicate-payment-event',
    plan,
    summary: { business: business({ accepted: 1, replay: 2 }) },
    context,
    db: paymentDb(f),
  });
  assert.equal(ok.ok, true);

  const duplicated = paymentDb(f);
  duplicated.paymentEffects.payments.push({
    id: 'pay-2',
    transaction_id: 'tx-1',
    payment_status: 'succeeded',
  });
  duplicated.paymentEffects.ledger.push({
    entry_group_id: 'group-2',
    direction: 'debit',
    amount: '100.00',
  });
  duplicated.paymentEffects.webhookStatuses.push('processed');

  const bad = evaluateVerification({
    fixture: f,
    caseName: 'duplicate-payment-event',
    plan,
    summary: { business: business({ accepted: 1, replay: 2 }) },
    context,
    db: duplicated,
  });
  assert.equal(bad.ok, false);
  for (const id of [
    'one_payment_effect',
    'one_ledger_group',
    'webhook_processed_once',
  ]) {
    assert.equal(bad.checks.find((entry) => entry.id === id).ok, false);
  }
});

test('phase markers parse into ordered boundaries', () => {
  const text = [
    'noise',
    'LOADTEST_PHASE baseline 1796134037888 2026-12-01T14:07:17.888Z',
    'LOADTEST_PHASE peak 1796134047888 2026-12-01T14:07:27.888Z',
    'LOADTEST_PHASE recovery-observation 1796134057888 2026-12-01T14:07:37.888Z',
  ].join('\n');

  const result = parsePhaseMarkers(text);
  assert.equal(result.count, 3);
  assert.deepEqual(
    result.phases.map((phase) => phase.name),
    ['baseline', 'peak', 'recovery-observation']
  );
  assert.equal(result.windowMs, 20000);
  assert.deepEqual(result.gaps.map((gap) => gap.ms), [10000, 10000]);
});

test('a run without markers yields an empty phase list', () => {
  const result = parsePhaseMarkers('running (00m10.0s)');
  assert.equal(result.count, 0);
  assert.equal(result.windowMs, null);
});
