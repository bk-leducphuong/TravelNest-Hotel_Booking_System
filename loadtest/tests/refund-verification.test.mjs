import assert from "node:assert/strict";
import test from "node:test";
import { verifyRefundRun } from "../lib/verify/refund-verification.mjs";

const fixture = {
  bookings: [
    { id: "b1", amount: 200, currency: "USD" },
    { id: "b2", amount: 150, currency: "USD" },
  ],
};

function booking(id, refund = null, approved = 0) {
  return {
    id,
    status: "cancelled",
    cancellation_decision: {
      refundId: refund ? refund.id : null,
      approvedRefundAmount: approved,
      quote: { refundAmount: refund ? refund.amount : 0, amountPaid: 200 },
    },
  };
}

function journalFor(refund) {
  return [
    {
      kind: "effect",
      objectType: "refund",
      objectId: `re_${refund.id}`,
      idempotencyKey: `refund-${refund.id}`,
      amount: Math.round(refund.amount * 100),
      currency: refund.currency,
      metadata: { refund_record_id: refund.id },
      outcome: "created",
    },
  ];
}

function ledgerFor(refund) {
  return [
    {
      entry_group_key: `refund_succeeded:${refund.id}`,
      event_type: "refund_succeeded",
      direction: "debit",
      amount: refund.amount,
      currency: refund.currency,
      refund_id: refund.id,
    },
    {
      entry_group_key: `refund_succeeded:${refund.id}`,
      event_type: "refund_succeeded",
      direction: "credit",
      amount: refund.amount,
      currency: refund.currency,
      refund_id: refund.id,
    },
  ];
}

const inventory = [
  { date: "2026-12-08", total_rooms: 2, held_rooms: 0, booked_rooms: 0 },
];

test("a settled, balanced refund passes every independent check", () => {
  const refund = {
    id: "r1",
    booking_id: "b1",
    amount: 200,
    currency: "USD",
    status: "succeeded",
    provider_refund_id: "re_r1",
  };
  const result = verifyRefundRun({
    fixture,
    bookings: [booking("b1", refund, 200), booking("b2")],
    refunds: [refund],
    ledgerEntries: ledgerFor(refund),
    journal: journalFor(refund),
    inventoryRows: inventory,
  });

  assert.equal(result.ok, true);
  assert.equal(result.summary.cancelledBookings, 2);
  assert.equal(result.unresolved.length, 0);
});

test("a missing provider effect, wrong amount or unbalanced ledger fails", () => {
  const refund = {
    id: "r1",
    booking_id: "b1",
    amount: 200,
    currency: "USD",
    status: "succeeded",
    provider_refund_id: "re_r1",
  };
  const unbalanced = ledgerFor(refund);
  unbalanced[1].amount = 150;

  const result = verifyRefundRun({
    fixture,
    bookings: [booking("b1", refund, 180), booking("b2")],
    refunds: [refund],
    ledgerEntries: unbalanced,
    journal: journalFor({ ...refund, amount: 150 }),
    inventoryRows: inventory,
  });

  assert.equal(result.ok, false);
  assert.ok(
    result.checks.some((check) => check.id === "refund-amount-b1" && !check.ok),
  );
  assert.ok(
    result.checks.some(
      (check) => check.id === "ledger-balanced-b1" && !check.ok,
    ),
  );
  assert.ok(
    result.checks.some(
      (check) => check.id.startsWith("refund-amount-") && !check.ok,
    ),
  );
});

test("journal effects from other fixture bookings do not contaminate this run", () => {
  const refund = {
    id: "r1",
    booking_id: "b1",
    amount: 200,
    currency: "USD",
    status: "succeeded",
    provider_refund_id: "re_r1",
  };
  const journal = [
    ...journalFor(refund).map((entry) => ({
      ...entry,
      metadata: { ...entry.metadata, booking_id: "b1" },
    })),
    {
      ...journalFor({ id: "r-other", amount: 99 })[0],
      metadata: { refund_record_id: "r-other", booking_id: "other-booking" },
    },
  ];
  const result = verifyRefundRun({
    fixture,
    bookings: [booking("b1", refund, 200), booking("b2")],
    refunds: [refund],
    ledgerEntries: ledgerFor(refund),
    journal,
    inventoryRows: inventory,
  });
  assert.equal(result.ok, true);
});

test("a booking left uncancelled is unresolved, never silently dropped", () => {
  const result = verifyRefundRun({
    fixture,
    bookings: [booking("b1"), { id: "b2", status: "confirmed" }],
    refunds: [],
    ledgerEntries: [],
    journal: [],
    inventoryRows: inventory,
  });

  assert.equal(result.ok, false);
  assert.equal(result.unresolved.length, 1);
  assert.equal(result.unresolved[0].bookingId, "b2");
});

test("inventory still reserved after cancellation fails the run", () => {
  const refund = {
    id: "r1",
    booking_id: "b1",
    amount: 200,
    currency: "USD",
    status: "succeeded",
    provider_refund_id: "re_r1",
  };
  const result = verifyRefundRun({
    fixture,
    bookings: [booking("b1", refund, 200), booking("b2")],
    refunds: [refund],
    ledgerEntries: ledgerFor(refund),
    journal: journalFor(refund),
    inventoryRows: [
      { date: "2026-12-08", total_rooms: 2, held_rooms: 0, booked_rooms: 1 },
    ],
  });

  assert.equal(result.ok, false);
  assert.equal(
    result.checks.find(
      (check) => check.id === "inventory-released-after-cancellation",
    ).ok,
    false,
  );
});
