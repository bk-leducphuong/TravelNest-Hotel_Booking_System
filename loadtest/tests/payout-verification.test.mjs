import assert from "node:assert/strict";
import test from "node:test";
import { verifyPayoutRun } from "../lib/verify/payout-verification.mjs";

const expectedBookings = [{ id: "b1" }, { id: "b2" }];

const payout = {
  id: "p1",
  amount: 170,
  currency: "USD",
  status: "paid",
  provider_transfer_id: "tr_1",
};

const items = [
  {
    id: "i1",
    payout_id: "p1",
    booking_id: "b1",
    net_amount: 100,
    currency: "USD",
  },
  {
    id: "i2",
    payout_id: "p1",
    booking_id: "b2",
    net_amount: 70,
    currency: "USD",
  },
];

const ledger = [
  {
    payout_id: "p1",
    event_type: "payout_paid",
    entry_group_key: "payout_paid:p1",
    direction: "debit",
    amount: 170,
    currency: "USD",
  },
  {
    payout_id: "p1",
    event_type: "payout_paid",
    entry_group_key: "payout_paid:p1",
    direction: "credit",
    amount: 170,
    currency: "USD",
  },
];

const journal = [
  {
    kind: "effect",
    objectType: "transfer",
    objectId: "tr_1",
    idempotencyKey: "payout-p1",
    amount: 17000,
    currency: "usd",
    metadata: { payout_id: "p1" },
    outcome: "created",
  },
];

test("a settled payout reconciles allocation, amount, transfer and ledger", () => {
  const result = verifyPayoutRun({
    expectedBookings,
    payouts: [payout],
    payoutItems: items,
    journal,
    ledgerEntries: ledger,
  });

  assert.equal(result.ok, true);
  assert.equal(result.summary.paid, 1);
  assert.equal(result.summary.providerEffects, 1);
});

test("a duplicate booking allocation fails the run", () => {
  const result = verifyPayoutRun({
    expectedBookings,
    payouts: [payout],
    payoutItems: [...items, { ...items[0], id: "i3", payout_id: "p2" }],
    journal,
    ledgerEntries: ledger,
  });

  assert.equal(result.ok, false);
  assert.equal(
    result.checks.find((check) => check.id === "no-booking-allocated-twice").ok,
    false,
  );
});

test("a missing provider effect or mismatched ledger amount fails", () => {
  const unbalanced = [{ ...ledger[0] }, { ...ledger[1], amount: 100 }];
  const result = verifyPayoutRun({
    expectedBookings,
    payouts: [payout],
    payoutItems: items,
    journal: [],
    ledgerEntries: unbalanced,
  });

  assert.equal(result.ok, false);
  assert.ok(
    result.checks.some(
      (check) => check.id === "transfer-effect-count-p1" && !check.ok,
    ),
  );
  assert.ok(
    result.checks.some(
      (check) => check.id === "payout-ledger-balanced-p1" && !check.ok,
    ),
  );
});

test("a pending payout is unresolved, never a pass", () => {
  const result = verifyPayoutRun({
    expectedBookings,
    payouts: [{ ...payout, status: "processing", provider_transfer_id: null }],
    payoutItems: items,
    journal: [],
    ledgerEntries: [],
  });

  assert.equal(result.ok, false);
  assert.equal(result.unresolved.length, 1);
  assert.equal(result.unresolved[0].payoutId, "p1");
});

test("a declared reserve keeps a pending payout expected, not unresolved", () => {
  const result = verifyPayoutRun({
    expectedBookings,
    payouts: [{ ...payout, status: "pending", provider_transfer_id: null }],
    payoutItems: items,
    journal: [],
    ledgerEntries: [],
    expectedPending: ["p1"],
  });

  assert.equal(result.ok, true);
  assert.equal(result.unresolved.length, 0);
  assert.equal(result.expectedPending.length, 1);
  assert.equal(result.expectedPending[0].payoutId, "p1");
});

test("an expected net amount that differs from the payout item fails", () => {
  const result = verifyPayoutRun({
    expectedBookings: [
      { id: "b1", netAmount: 100 },
      { id: "b2", netAmount: 70 },
    ],
    payouts: [payout],
    payoutItems: [{ ...items[1], net_amount: 60 }],
    journal,
    ledgerEntries: ledger,
  });

  assert.equal(result.ok, false);
  assert.ok(
    result.checks.some(
      (check) => check.id === "booking-net-amount-b2" && !check.ok,
    ),
  );
});
