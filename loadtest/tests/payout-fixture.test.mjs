import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { validatePayoutFixture } from "../lib/fixtures/payout-fixture.mjs";

const SCRIPT = path.resolve(
  import.meta.dirname,
  "..",
  "scripts",
  "run/run-payout.mjs",
);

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

test("the payout driver dry-run resolves prerequisites without starting", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "tn-payout-"));
  const fixture = path.join(dir, "payout.json");
  writeFileSync(fixture, JSON.stringify(valid));

  const output = execFileSync(
    process.execPath,
    [SCRIPT, "--fixture", fixture, "--dry-run"],
    { encoding: "utf8" },
  );

  assert.match(output, /payout plan/);
  assert.match(output, /component benchmark/);
  assert.match(output, /nothing was started/);
});
