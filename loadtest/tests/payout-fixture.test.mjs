import assert from "node:assert/strict";
import test from "node:test";
import { validatePayoutFixture } from "../lib/payout-fixture.mjs";

const valid = {
  schemaVersion: 1,
  runId: "payout-1",
  target: "local",
  hotelId: "00000000-0000-4000-8000-000000000001",
  ownerId: "00000000-0000-4000-8000-000000000002",
  connectedAccountId: "00000000-0000-4000-8000-000000000003",
  cutoffDate: "2026-12-06T00:00:00.000Z",
  provider: { journalPath: "/tmp/tn-provider/journal.jsonl" },
  bookings: [
    {
      id: "00000000-0000-4000-8000-000000000010",
      amount: 200,
      currency: "usd",
    },
  ],
};

test("a payout fixture validates and normalizes currency", () => {
  const result = validatePayoutFixture(valid);
  assert.equal(result.ok, true);
  assert.equal(result.fixture.bookings[0].currency, "USD");
});

test("missing prerequisites and duplicates are rejected", () => {
  const noAccount = { ...valid, connectedAccountId: null };
  assert.equal(validatePayoutFixture(noAccount).ok, false);

  const duplicate = {
    ...valid,
    bookings: [valid.bookings[0], { ...valid.bookings[0] }],
  };
  assert.equal(validatePayoutFixture(duplicate).ok, false);

  const badAmount = {
    ...valid,
    bookings: [{ ...valid.bookings[0], amount: 0 }],
  };
  assert.equal(validatePayoutFixture(badAmount).ok, false);
});
