import assert from "node:assert/strict";
import test from "node:test";
import { validateFinancialFixture } from "../lib/fixtures/financial-fixture.mjs";

const valid = {
  schemaVersion: 1,
  runId: "fin-1",
  target: "local",
  hotelId: "00000000-0000-4000-8000-000000000001",
  roomId: "00000000-0000-4000-8000-000000000002",
  marker: "loadtest-fixture:fin-1",
  checkIn: "2026-12-08",
  checkOut: "2026-12-10",
  provider: {
    mode: "simulator",
    baseUrl: "http://127.0.0.1:4242",
    journalPath: "/tmp/tn-provider/journal.jsonl",
  },
  bookings: [
    {
      id: "00000000-0000-4000-8000-000000000010",
      code: "B1",
      holdId: "00000000-0000-4000-8000-000000000011",
      paymentIntentId: "pi_sim_1",
      chargeId: "ch_sim_1",
      amount: 200,
      currency: "usd",
      status: "confirmed",
    },
  ],
};

test("a financial fixture validates and normalizes currency", () => {
  const result = validateFinancialFixture(valid);
  assert.equal(result.ok, true);
  assert.equal(result.fixture.bookings[0].currency, "USD");
  assert.equal(result.fixture.provider.mode, "simulator");
});

test("duplicate charges, non-simulator providers and non-confirmed bookings are rejected", () => {
  const duplicate = {
    ...valid,
    bookings: [
      valid.bookings[0],
      {
        ...valid.bookings[0],
        id: "00000000-0000-4000-8000-000000000012",
        code: "B2",
      },
    ],
  };
  assert.equal(validateFinancialFixture(duplicate).ok, false);

  const realProvider = {
    ...valid,
    provider: { ...valid.provider, mode: "stripe" },
  };
  assert.equal(validateFinancialFixture(realProvider).ok, false);

  const pending = {
    ...valid,
    bookings: [{ ...valid.bookings[0], status: "pending_payment" }],
  };
  assert.equal(validateFinancialFixture(pending).ok, false);
});

test("an empty or oversized booking set is rejected", () => {
  assert.equal(validateFinancialFixture({ ...valid, bookings: [] }).ok, false);
  const many = {
    ...valid,
    bookings: Array.from({ length: 501 }, (_, index) => ({
      ...valid.bookings[0],
      id: `00000000-0000-4000-8000-${String(index + 100).padStart(12, "0")}`,
      code: `B${index}`,
      chargeId: `ch_${index}`,
    })),
  };
  assert.equal(validateFinancialFixture(many).ok, false);
});
