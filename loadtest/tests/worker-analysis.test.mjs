import assert from "node:assert/strict";
import test from "node:test";
import {
  summarizeHoldReleases,
  verifyHoldExpiry,
} from "../lib/verify/worker-analysis.mjs";

const due = (seconds) =>
  new Date(Date.UTC(2026, 11, 6, 10, 0, seconds)).toISOString();

test("hold releases report latency quantiles, drain time and backlog", () => {
  const records = [
    { holdId: "h1", dueAt: due(0), releasedAt: due(2), status: "expired" },
    { holdId: "h2", dueAt: due(0), releasedAt: due(4), status: "expired" },
    { holdId: "h3", dueAt: due(0), releasedAt: due(10), status: "expired" },
    { holdId: "h4", dueAt: due(5), releasedAt: null, status: "active" },
  ];
  const analysis = summarizeHoldReleases(records, {
    deadline: due(30),
    now: new Date(due(20)),
    producedAt: due(5),
  });

  assert.equal(analysis.status, "unresolved");
  assert.equal(analysis.requested, 4);
  assert.equal(analysis.released, 3);
  assert.equal(analysis.unresolvedCount, 1);
  assert.equal(analysis.latencyMs.p50, 4000);
  assert.equal(analysis.latencyMs.max, 10000);
  assert.equal(analysis.drainSeconds, 10);
  assert.equal(analysis.postProducerDrainSeconds, 5);
  assert.equal(analysis.backlog.max, 3);
  assert.equal(analysis.backlog.final, 1);
  assert.deepEqual(
    analysis.unresolved.map((entry) => entry.holdId),
    ["h4"],
  );
});

test("naive MySQL DATETIME values are treated as UTC, not local time", () => {
  const analysis = summarizeHoldReleases(
    [
      {
        holdId: "h1",
        dueAt: "2026-12-06 10:00:00",
        releasedAt: "2026-12-06 10:00:05",
        status: "expired",
      },
    ],
    { producedAt: "2026-12-06T10:00:02Z", now: new Date(due(10)) },
  );

  assert.equal(analysis.latencyMs.max, 5000);
  assert.equal(analysis.postProducerDrainSeconds, 3);
});

test("a fully released cohort is observed with zero unresolved", () => {
  const records = [
    { holdId: "h1", dueAt: due(0), releasedAt: due(1), status: "expired" },
    { holdId: "h2", dueAt: due(0), releasedAt: due(1), status: "expired" },
  ];
  const analysis = summarizeHoldReleases(records, { now: new Date(due(5)) });

  assert.equal(analysis.status, "observed");
  assert.equal(analysis.unresolvedCount, 0);
  assert.equal(analysis.latencyMs.p95, 1000);
  assert.equal(analysis.releaseRatePerSecond, 2);
  assert.equal(analysis.backlog.final, 0);
});

test("inventory invariants catch leftovers and overbooking", () => {
  const records = [
    { holdId: "h1", dueAt: due(0), releasedAt: due(1), status: "expired" },
    { holdId: "h2", dueAt: due(0), releasedAt: null, status: "active" },
  ];
  const result = verifyHoldExpiry({
    records,
    inventoryRows: [
      { date: "2026-12-08", total_rooms: 2, held_rooms: 1, booked_rooms: 0 },
      { date: "2026-12-09", total_rooms: 2, held_rooms: 2, booked_rooms: 1 },
    ],
  });

  assert.equal(result.ok, false);
  assert.equal(
    result.checks.find((check) => check.id === "all-holds-released").ok,
    false,
  );
  assert.equal(
    result.checks.find((check) => check.id === "inventory-released").ok,
    false,
  );
  assert.equal(
    result.checks.find(
      (check) => check.id === "inventory-held-plus-booked-within-total",
    ).ok,
    false,
  );
});

test("duplicate verifier inputs are named", () => {
  const records = [
    { holdId: "h1", dueAt: due(0), releasedAt: due(1), status: "expired" },
    { holdId: "h1", dueAt: due(0), releasedAt: due(1), status: "expired" },
  ];
  const result = verifyHoldExpiry({
    records,
    inventoryRows: [
      { date: "2026-12-08", total_rooms: 2, held_rooms: 0, booked_rooms: 0 },
    ],
  });

  assert.equal(
    result.checks.find((check) => check.id === "distinct-hold-records").ok,
    false,
  );
});
