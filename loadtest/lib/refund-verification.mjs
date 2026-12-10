/**
 * Independent verification for the paid cancellation/refund suite.
 *
 * It does not call the cancellation service. It reads the fixture's expected
 * bookings, the SQL state written by the application, and the provider journal,
 * then checks inventory, refund amounts, provider effects and ledger postings
 * against each other.
 *
 * `bookings` rows need `{id,status,amount_paid,currency,cancellation_decision}`;
 * `refunds` rows `{id,booking_id,amount,currency,status,provider_refund_id}`;
 * `ledgerEntries` rows `{entry_group_key,event_type,direction,amount,currency,
 * refund_id,transaction_id}`; `inventoryRows` the fixture room's nights.
 */

import { verifyProviderEffects } from "./provider-journal.mjs";

const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function number(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function moneyEqual(left, right) {
  const a = number(left);
  const b = number(right);
  return a !== null && b !== null && Math.abs(a - b) < 0.005;
}

function decisionOf(booking) {
  return isObject(booking?.cancellation_decision)
    ? booking.cancellation_decision
    : null;
}

/**
 * @param {object} input
 * @param {object} input.fixture financial fixture (bookings with expected amounts)
 * @param {object[]} input.bookings SQL rows for fixture bookings
 * @param {object[]} input.refunds SQL refund rows
 * @param {object[]} input.ledgerEntries SQL ledger rows for the fixture bookings
 * @param {object[]} input.journal provider-simulator journal entries
 * @param {object[]} input.inventoryRows fixture room nights
 */
export function verifyRefundRun({
  fixture,
  bookings = [],
  refunds = [],
  ledgerEntries = [],
  journal = [],
  inventoryRows = [],
} = {}) {
  const checks = [];
  const bookingById = new Map(bookings.map((booking) => [booking.id, booking]));
  const expected = Array.isArray(fixture?.bookings) ? fixture.bookings : [];
  const bookingIds = new Set(expected.map((entry) => String(entry.id)));
  const unresolved = [];

  const missing = expected.filter((entry) => !bookingById.has(entry.id));
  checks.push({
    id: "fixture-bookings-observable",
    ok: missing.length === 0,
    message:
      missing.length === 0
        ? null
        : `${missing.length} fixture booking(s) missing from SQL: ${missing
            .map((entry) => entry.id)
            .join(", ")}`,
  });

  const cancelled = [];
  for (const entry of expected) {
    const booking = bookingById.get(entry.id);
    if (!booking) continue;
    if (booking.status === "cancelled") {
      cancelled.push(booking);
      const decision = decisionOf(booking);
      checks.push({
        id: `cancellation-decision-${entry.id}`,
        ok: decision !== null,
        message:
          decision === null
            ? `booking ${entry.id} is cancelled without a cancellation decision`
            : null,
      });
      if (!decision) continue;

      const quote = isObject(decision.quote) ? decision.quote : {};
      const approved = number(decision.approvedRefundAmount);
      checks.push({
        id: `refund-within-paid-${entry.id}`,
        ok:
          approved !== null &&
          quote.refundAmount !== null &&
          quote.refundAmount !== undefined &&
          Number(quote.refundAmount) <= Number(entry.amount) + 0.005,
        message:
          approved !== null &&
          Number(quote.refundAmount) <= Number(entry.amount) + 0.005
            ? null
            : `refund ${quote.refundAmount} exceeds amount paid ${entry.amount}`,
      });

      const bookingRefunds = refunds.filter(
        (refund) => refund.booking_id === entry.id,
      );
      if (decision.refundId) {
        checks.push({
          id: `one-refund-row-${entry.id}`,
          ok: bookingRefunds.length === 1,
          message:
            bookingRefunds.length === 1
              ? null
              : `booking ${entry.id} has ${bookingRefunds.length} refund rows`,
        });
        const refund = bookingRefunds[0];
        if (refund) {
          checks.push({
            id: `refund-amount-${entry.id}`,
            ok: moneyEqual(refund.amount, approved),
            message: moneyEqual(refund.amount, approved)
              ? null
              : `refund row ${refund.id} amount ${refund.amount} does not match approved ${approved}`,
          });
          checks.push({
            id: `refund-settled-${entry.id}`,
            ok: refund.status === "succeeded",
            message:
              refund.status === "succeeded"
                ? null
                : `refund ${refund.id} is ${refund.status}, not succeeded`,
          });
          checks.push({
            id: `refund-currency-${entry.id}`,
            ok:
              String(refund.currency).toUpperCase() ===
              String(entry.currency).toUpperCase(),
            message:
              String(refund.currency).toUpperCase() ===
              String(entry.currency).toUpperCase()
                ? null
                : `refund currency ${refund.currency} does not match booking currency ${entry.currency}`,
          });
          checks.push({
            id: `refund-provider-id-${entry.id}`,
            ok: Boolean(refund.provider_refund_id),
            message: refund.provider_refund_id
              ? null
              : `refund ${refund.id} has no provider refund id`,
          });

          const groups = ledgerEntries.filter(
            (entryRow) => entryRow.refund_id === refund.id,
          );
          const succeededGroups = new Set(
            groups
              .filter((row) => row.event_type === "refund_succeeded")
              .map((row) => row.entry_group_key),
          );
          checks.push({
            id: `ledger-posted-once-${entry.id}`,
            ok: succeededGroups.size === 1,
            message:
              succeededGroups.size === 1
                ? null
                : `refund ${refund.id} has ${succeededGroups.size} refund_succeeded ledger groups`,
          });
          for (const groupKey of succeededGroups) {
            const rows = groups.filter(
              (row) => row.entry_group_key === groupKey,
            );
            const debits = rows
              .filter((row) => row.direction === "debit")
              .reduce((sum, row) => sum + Number(row.amount), 0);
            const credits = rows
              .filter((row) => row.direction === "credit")
              .reduce((sum, row) => sum + Number(row.amount), 0);
            const cashCredit = rows
              .filter(
                (row) =>
                  row.direction === "credit" &&
                  row.event_type === "refund_succeeded",
              )
              .reduce((sum, row) => sum + Number(row.amount), 0);
            checks.push({
              id: `ledger-balanced-${entry.id}`,
              ok: moneyEqual(debits, credits),
              message: moneyEqual(debits, credits)
                ? null
                : `ledger group ${groupKey} debits ${debits} != credits ${credits}`,
            });
            checks.push({
              id: `ledger-cash-refund-${entry.id}`,
              ok: moneyEqual(cashCredit, refund.amount),
              message: moneyEqual(cashCredit, refund.amount)
                ? null
                : `ledger cash credit ${cashCredit} != refund ${refund.amount}`,
            });
          }
        }
      } else {
        checks.push({
          id: `no-refund-row-${entry.id}`,
          ok: bookingRefunds.length === 0,
          message:
            bookingRefunds.length === 0
              ? null
              : `booking ${entry.id} decision has no refund but ${bookingRefunds.length} refund row(s) exist`,
        });
        checks.push({
          id: `zero-refund-${entry.id}`,
          ok: approved === 0,
          message:
            approved === 0
              ? null
              : `booking ${entry.id} has no refund row but approved amount ${approved}`,
        });
      }
    } else {
      unresolved.push({
        bookingId: entry.id,
        status: booking.status,
        reason: "fixture booking was not cancelled",
      });
    }
  }

  const provider = verifyProviderEffects({
    journal: journal.filter((entry) => {
      const bookingId = entry.metadata?.booking_id;
      return !bookingId || bookingIds.has(String(bookingId));
    }),
    obligations: refunds.map((refund) => ({
      id: refund.id,
      // Stripe amounts are minor units; the local refund row is major units.
      amount: Math.round(Number(refund.amount) * 100),
      currency: refund.currency,
      match: {
        metadataKey: "refund_record_id",
        metadataValue: refund.id,
      },
    })),
    label: "refund",
    objectTypes: ["refund"],
  });
  checks.push(...provider.checks);

  const overbooked = inventoryRows.filter(
    (row) =>
      Number(row.held_rooms) + Number(row.booked_rooms) >
      Number(row.total_rooms),
  );
  checks.push({
    id: "inventory-within-total",
    ok: overbooked.length === 0,
    message:
      overbooked.length === 0
        ? null
        : `held + booked exceeds total on ${overbooked.length} night(s)`,
  });
  const leftover = inventoryRows.filter(
    (row) => Number(row.booked_rooms) !== 0 || Number(row.held_rooms) !== 0,
  );
  checks.push({
    id: "inventory-released-after-cancellation",
    ok: leftover.length === 0,
    message:
      leftover.length === 0
        ? null
        : `${leftover.length} night(s) still reserve inventory after cancellation`,
  });

  const failed = checks.filter((check) => check.ok === false);
  return {
    ok: failed.length === 0 && unresolved.length === 0,
    checks,
    unresolved,
    summary: {
      expectedBookings: expected.length,
      cancelledBookings: cancelled.length,
      refunds: refunds.length,
      providerEffects: provider.summary.effects,
      failedChecks: failed.length,
    },
  };
}
