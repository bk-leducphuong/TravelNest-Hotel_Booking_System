/**
 * Correctness verification for the contention suite.
 *
 * Pure: the CLI (`scripts/verify/verify-bookings.mjs`) runs read-only SQL and passes the
 * rows in. Two layers are checked:
 *
 *   1. Reconciliation — the counters on `room_inventory` must equal what the
 *      holds/bookings tables say is currently allocated, per date. This catches
 *      oversell, double release, and inventory leaked by a failed transaction.
 *   2. Case expectations — how many holds should have been accepted, whether a
 *      duplicate key produced exactly one booking, whether a cancellation
 *      released inventory exactly once.
 *
 * A run with any failed check is not a pass, even if k6 exited 0.
 */

import { fixtureNights } from '../fixtures/fixture.mjs';

export const VERIFICATION_SCHEMA_VERSION = 1;

const ACTIVE_BOOKING_STATUSES = [
  'pending',
  'pending_payment',
  'payment_failed',
  'confirmed',
  'checked_in',
];

function check(id, ok, message, extra = {}) {
  return { id, ok, message, ...extra };
}

function byDate(rows = []) {
  const map = new Map();
  for (const row of rows) {
    map.set(String(row.date).slice(0, 10), Number(row.qty ?? 0));
  }
  return map;
}

/**
 * @param {object} input
 * @param {object} input.fixture   validated fixture
 * @param {string} input.caseName  last-room | limited-stock | duplicate-booking | cancellation-retry
 * @param {object} input.plan      result of casePlan()
 * @param {object|null} input.summary normalized k6 summary (business counters)
 * @param {object} input.context   prepared ids (holdId/bookingId/quoteId)
 * @param {object} input.db        read-only query results
 * @param {string[]} input.db.inventory
 * @param {Array<{date:string, qty:number}>} input.db.holdsByDate
 * @param {Array<{date:string, qty:number}>} input.db.bookingsByDate
 * @param {Array<{id:string,status:string,hold_id:string}>} input.db.fixtureBookings
 * @param {Array<{hold_id:string,count:number}>} input.db.duplicateHolds
 * @param {Array<{id:string,status:string,released_at:string}>} [input.db.fixtureHolds]
 * @param {object} [input.db.paymentEffects] transactions/payments/ledger/refunds/webhookStatuses
 */
export function evaluateVerification({
  fixture,
  caseName,
  plan,
  summary = null,
  context = {},
  db,
  now = new Date(),
}) {
  const checks = [];
  const nights = fixtureNights(fixture);
  const inventory = db.inventory ?? [];
  const inventoryByDate = new Map(inventory.map((row) => [String(row.date).slice(0, 10), row]));
  const holdsByDate = byDate(db.holdsByDate);
  const bookingsByDate = byDate(db.bookingsByDate);
  const business = summary?.business ?? null;

  // 1. Inventory rows present for every night.
  const missing = nights.filter((date) => !inventoryByDate.has(date));
  checks.push(
    check(
      'fixture_inventory_complete',
      missing.length === 0,
      missing.length === 0
        ? `inventory present for ${nights.length} night(s)`
        : `missing inventory row(s) for ${missing.join(', ')}`,
      { expected: nights, actual: [...inventoryByDate.keys()] }
    )
  );

  // 2. Counters never negative.
  const negative = inventory.filter(
    (row) => Number(row.held_rooms) < 0 || Number(row.booked_rooms) < 0 || Number(row.total_rooms) < 0
  );
  checks.push(
    check(
      'no_negative_counts',
      negative.length === 0,
      negative.length === 0 ? 'no negative inventory counters' : 'negative inventory counters found',
      { offenders: negative }
    )
  );

  // 3. Never allocated beyond capacity.
  const oversold = inventory.filter(
    (row) => Number(row.held_rooms) + Number(row.booked_rooms) > Number(row.total_rooms)
  );
  checks.push(
    check(
      'no_oversell',
      oversold.length === 0,
      oversold.length === 0
        ? 'held + booked never exceeded total rooms'
        : `oversold on ${oversold.map((row) => row.date).join(', ')}`,
      {
        offenders: oversold.map((row) => ({
          date: String(row.date).slice(0, 10),
          total: Number(row.total_rooms),
          booked: Number(row.booked_rooms),
          held: Number(row.held_rooms),
        })),
      }
    )
  );

  // 4. Counters agree with the rows that own them.
  const heldMismatches = [];
  const bookedMismatches = [];
  for (const row of inventory) {
    const date = String(row.date).slice(0, 10);
    const expectedHeld = holdsByDate.get(date) ?? 0;
    const expectedBooked = bookingsByDate.get(date) ?? 0;
    if (Number(row.held_rooms) !== expectedHeld) {
      heldMismatches.push({ date, counter: Number(row.held_rooms), rows: expectedHeld });
    }
    if (Number(row.booked_rooms) !== expectedBooked) {
      bookedMismatches.push({ date, counter: Number(row.booked_rooms), rows: expectedBooked });
    }
  }
  checks.push(
    check(
      'held_matches_active_holds',
      heldMismatches.length === 0,
      heldMismatches.length === 0
        ? 'held_rooms equals the sum of active hold rows'
        : 'held_rooms does not match active holds',
      { mismatches: heldMismatches }
    )
  );
  checks.push(
    check(
      'booked_matches_active_bookings',
      bookedMismatches.length === 0,
      bookedMismatches.length === 0
        ? 'booked_rooms equals the sum of active booking rows'
        : 'booked_rooms does not match active bookings',
      { mismatches: bookedMismatches, activeStatuses: ACTIVE_BOOKING_STATUSES }
    )
  );

  // 5. No hold ever produced two bookings.
  const duplicates = db.duplicateHolds ?? [];
  checks.push(
    check(
      'no_duplicate_bookings_per_hold',
      duplicates.length === 0,
      duplicates.length === 0
        ? 'no hold has more than one booking'
        : 'a hold produced more than one booking',
      { duplicates }
    )
  );

  // 6. Offered attempts must be accounted for.
  if (business) {
    checks.push(
      check(
        'requests_accounted_for',
        business.unexpected === 0,
        business.unexpected === 0
          ? 'every response matched a documented outcome'
          : `${business.unexpected} response(s) matched no documented outcome`,
        { business }
      )
    );
    checks.push(
      check(
        'attempt_window_recorded',
        typeof business.attemptWindowMs === 'number' && business.attemptWindowMs <= 10000,
        typeof business.attemptWindowMs === 'number' && business.attemptWindowMs <= 10000
          ? `attempts started within ${business.attemptWindowMs}ms`
          : 'attempt window missing or wider than 10s; concurrency was not bounded',
        { attemptWindowMs: business.attemptWindowMs ?? null }
      )
    );
  } else {
    checks.push(
      check('requests_accounted_for', false, 'k6 summary missing; response outcomes are unverified')
    );
  }

  // 7. Case-specific expectations.
  if (caseName === 'last-room' || caseName === 'limited-stock' || caseName === 'hold-expiry') {
    const expected = plan.expectedAccepted;
    const activeHolds = [...holdsByDate.values()].reduce((total, qty) => total + qty, 0);
    checks.push(
      check(
        'accepted_matches_capacity',
        business !== null && business.accepted === expected,
        business === null
          ? 'no business counters to compare'
          : `expected ${expected} accepted hold(s), saw ${business.accepted}`,
        { expected, actual: business?.accepted ?? null }
      )
    );
    checks.push(
      check(
        'active_holds_within_capacity',
        activeHolds <= plan.capacity * nights.length,
        `active held quantity ${activeHolds} vs capacity ${plan.capacity * nights.length} room-night(s)`,
        { activeHolds, capacity: plan.capacity * nights.length }
      )
    );
    checks.push(
      check(
        'sold_out_outcomes_accounted',
        business !== null && business.soldOut === plan.vuCount - expected,
        business === null
          ? 'no business counters to compare'
          : `expected ${plan.vuCount - expected} sold-out outcome(s), saw ${business?.soldOut}`,
        { expected: plan.vuCount - expected, actual: business?.soldOut ?? null }
      )
    );
  }

  if (caseName === 'duplicate-booking') {
    const holdId = context.holdId ?? null;
    const bookingsForHold = (db.fixtureBookings ?? []).filter((row) => row.hold_id === holdId);
    checks.push(
      check(
        'one_booking_effect',
        Boolean(holdId) && bookingsForHold.length === 1,
        `hold ${holdId ?? '(missing)'} produced ${bookingsForHold.length} booking(s)`,
        { holdId, bookings: bookingsForHold }
      )
    );
    const accounted =
      business === null
        ? null
        : business.accepted + business.replay + business.inProgress;
    checks.push(
      check(
        'replays_accounted_for',
        accounted !== null && accounted === plan.vuCount,
        business === null
          ? 'no business counters to compare'
          : `${accounted} of ${plan.vuCount} duplicate request(s) accounted for`,
        { accounted, attempts: plan.vuCount, business }
      )
    );
  }

  if (caseName === 'cancellation-retry') {
    const bookingId = context.bookingId ?? null;
    const booking = (db.fixtureBookings ?? []).find((row) => row.id === bookingId);
    checks.push(
      check(
        'booking_cancelled_once',
        Boolean(booking) && booking.status === 'cancelled',
        booking ? `booking status is ${booking.status}` : 'prepared booking not found',
        { bookingId, status: booking?.status ?? null }
      )
    );
    const bookedTotal = [...bookingsByDate.values()].reduce((total, qty) => total + qty, 0);
    checks.push(
      check(
        'inventory_released_after_cancel',
        bookedTotal === 0,
        bookedTotal === 0
          ? 'cancelled booking holds no reservation'
          : `${bookedTotal} room-night(s) remain booked after cancellation`,
        { bookedTotal }
      )
    );
    const accounted =
      business === null ? null : business.accepted + business.replay + business.conflict;
    checks.push(
      check(
        'retries_accounted_for',
        accounted !== null && accounted === plan.vuCount,
        business === null
          ? 'no business counters to compare'
          : `${accounted} of ${plan.vuCount} cancellation request(s) accounted for`,
        { accounted, attempts: plan.vuCount, business }
      )
    );
  }

  if (caseName === 'hold-expiry') {
    const holdId = context.holdId ?? null;
    const hold = (db.fixtureHolds ?? []).find((row) => row.id === holdId);
    checks.push(
      check(
        'expired_hold_released_once',
        Boolean(hold) && hold.status === 'expired' && Boolean(hold.released_at),
        hold
          ? `prepared hold status is ${hold.status}${hold.released_at ? '' : ' (no released_at)'}`
          : 'prepared hold not found',
        { holdId, status: hold?.status ?? null, releasedAt: hold?.released_at ?? null }
      )
    );
    // Reconciliation above proves held_rooms was not decremented twice; state the
    // intent explicitly so a reader does not have to infer it.
    const activeHolds = [...holdsByDate.values()].reduce((total, qty) => total + qty, 0);
    checks.push(
      check(
        'capacity_restored_without_double_release',
        activeHolds === (business?.accepted ?? 0) * nights.length,
        `active held quantity ${activeHolds} vs ${(business?.accepted ?? 0) * nights.length} room-night(s) from new holds`,
        { activeHolds, accepted: business?.accepted ?? null }
      )
    );
  }

  if (caseName === 'duplicate-payment-event') {
    const bookingId = context.bookingId ?? null;
    const effects = db.paymentEffects ?? null;
    const booking = (db.fixtureBookings ?? []).find((row) => row.id === bookingId);

    checks.push(
      check(
        'booking_confirmed_once',
        Boolean(booking) && booking.status === 'confirmed' && Boolean(booking.confirmed_at),
        booking
          ? `booking status is ${booking.status}${booking.confirmed_at ? '' : ' (not confirmed)'}`
          : 'prepared booking not found',
        { bookingId, status: booking?.status ?? null }
      )
    );

    if (!effects) {
      checks.push(
        check('payment_effects_read', false, 'payment effect rows were not queried; cannot verify')
      );
    } else {
      const transactions = effects.transactions ?? [];
      const payments = effects.payments ?? [];
      const ledger = effects.ledger ?? [];
      const refunds = effects.refunds ?? [];
      const webhookStatuses = effects.webhookStatuses ?? [];

      checks.push(
        check(
          'one_payment_transaction',
          transactions.length === 1 &&
            transactions[0].status === 'completed' &&
            Boolean(transactions[0].stripe_charge_id),
          `${transactions.length} payment transaction(s)` +
            (transactions[0] ? `, status ${transactions[0].status}` : ''),
          { transactions }
        )
      );
      checks.push(
        check(
          'one_payment_effect',
          payments.length === 1 && payments[0].payment_status === 'succeeded',
          `${payments.length} payment row(s)` +
            (payments[0] ? `, status ${payments[0].payment_status}` : ''),
          { payments }
        )
      );
      const ledgerGroups = new Set(ledger.map((row) => row.entry_group_id));
      checks.push(
        check(
          'one_ledger_group',
          ledgerGroups.size === 1 && ledger.length >= 2,
          `${ledgerGroups.size} ledger group(s), ${ledger.length} line(s)`,
          { ledgerGroups: ledgerGroups.size, lines: ledger.length }
        )
      );
      checks.push(
        check(
          'webhook_processed_once',
          webhookStatuses.length === 1 && webhookStatuses[0] === 'processed',
          `${webhookStatuses.length} webhook log row(s): ${webhookStatuses.join(',') || 'none'}`,
          { eventId: context.eventId ?? null, statuses: webhookStatuses }
        )
      );
      checks.push(
        check(
          'no_refund_obligation',
          refunds.length === 0,
          `${refunds.length} refund obligation(s) for a normal confirmation`,
          { refunds }
        )
      );

      const accounted =
        business === null ? null : business.accepted + business.replay + business.inProgress;
      checks.push(
        check(
          'deliveries_accounted_for',
          accounted !== null && business.accepted === 1 && accounted === plan.vuCount,
          business === null
            ? 'no business counters to compare'
            : `${business.accepted} processed, ${accounted} of ${plan.vuCount} deliveries accounted for`,
          { accounted, attempts: plan.vuCount, business }
        )
      );
    }
  }

  const ok = checks.every((entry) => entry.ok);
  return {
    schemaVersion: VERIFICATION_SCHEMA_VERSION,
    generatedAt: now.toISOString(),
    ok,
    case: caseName,
    fixtureRunId: fixture.runId,
    window: { checkIn: fixture.checkIn, checkOut: fixture.checkOut, nights },
    counts: {
      inventoryRows: inventory.length,
      fixtureBookings: (db.fixtureBookings ?? []).length,
      business,
      context,
    },
    checks,
  };
}
