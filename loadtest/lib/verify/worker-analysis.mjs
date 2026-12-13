/**
 * Hold-expiry evidence: release latency, backlog and drain.
 *
 * A completed BullMQ scan is not completion: the unit of work is a distinct
 * hold that became eligible and was actually released. These functions take the
 * due/released timestamps read back from MySQL and keep unresolved holds named,
 * never silently excluded.
 *
 * Pure; the driver does the HTTP/SQL and passes plain rows in.
 */

function parseMs(value) {
  if (typeof value !== "string") {
    const fallback = Date.parse(value);
    return Number.isFinite(fallback) ? fallback : null;
  }
  // `mysql -B` returns DATETIME without an offset. Sequelize stores these in
  // UTC (the connection timezone), so treating the naive string as local time
  // would shift it by the operator's TZ and corrupt drain/recovery timing.
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/.test(value)
    ? `${value.replace(" ", "T")}Z`
    : value;
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : null;
}

function quantile(sorted, q) {
  if (sorted.length === 0) return null;
  if (sorted.length === 1) return sorted[0];
  const position = (sorted.length - 1) * q;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower];
  const weight = position - lower;
  return sorted[lower] * (1 - weight) + sorted[upper] * weight;
}

/**
 * @param {Array<{holdId:string,dueAt:string,releasedAt:string|null,status:string}>} records
 * @param {{deadline?: string, now?: Date}} [options]
 */
export function summarizeHoldReleases(
  records,
  { deadline = null, now = new Date(), producedAt = null } = {},
) {
  const usable = (Array.isArray(records) ? records : []).filter(
    (record) => record && typeof record.holdId === "string",
  );
  const resolved = [];
  const unresolved = [];
  const failures = [];

  for (const record of usable) {
    const dueMs = parseMs(record.dueAt);
    const releasedMs = parseMs(record.releasedAt);
    if (dueMs === null) {
      failures.push({
        holdId: record.holdId,
        reason: "dueAt is missing or invalid",
      });
      continue;
    }
    if (releasedMs === null || record.status !== "expired") {
      unresolved.push({
        holdId: record.holdId,
        dueAt: record.dueAt,
        status: record.status ?? "unknown",
        overdueMs: now.getTime() - dueMs,
      });
      continue;
    }
    resolved.push({
      holdId: record.holdId,
      dueAt: record.dueAt,
      releasedAt: record.releasedAt,
      latencyMs: Math.max(0, releasedMs - dueMs),
    });
  }

  const latencies = resolved
    .map((entry) => entry.latencyMs)
    .sort((a, b) => a - b);

  // Event sweep: +1 when a hold becomes due, -1 when it is released. A hold
  // released before its due time cannot decrease the backlog below zero.
  const events = [];
  for (const record of usable) {
    const dueMs = parseMs(record.dueAt);
    const releasedMs = parseMs(record.releasedAt);
    if (dueMs === null) continue;
    events.push({ at: dueMs, delta: 1 });
    if (releasedMs !== null && record.status === "expired") {
      events.push({ at: Math.max(dueMs, releasedMs), delta: -1 });
    }
  }
  events.sort((a, b) => a.at - b.at || a.delta - b.delta);
  let backlog = 0;
  let maxBacklog = 0;
  let backlogArea = 0;
  let previousAt = events.length > 0 ? events[0].at : null;
  for (const event of events) {
    if (previousAt !== null && event.at > previousAt) {
      backlogArea += backlog * (event.at - previousAt);
      previousAt = event.at;
    }
    backlog += event.delta;
    maxBacklog = Math.max(maxBacklog, backlog);
  }

  const dueTimes = usable
    .map((record) => parseMs(record.dueAt))
    .filter((value) => value !== null);
  const releaseTimes = resolved
    .map((record) => parseMs(record.releasedAt))
    .filter((value) => value !== null);
  const firstDue = dueTimes.length > 0 ? Math.min(...dueTimes) : null;
  const lastRelease =
    releaseTimes.length > 0 ? Math.max(...releaseTimes) : null;
  const drainSeconds =
    firstDue !== null && lastRelease !== null
      ? Math.max(0, (lastRelease - firstDue) / 1000)
      : null;
  const producedMs = parseMs(producedAt);
  const postProducerDrainSeconds =
    producedMs !== null && lastRelease !== null
      ? Math.max(0, (lastRelease - producedMs) / 1000)
      : null;

  return {
    status:
      unresolved.length === 0 && failures.length === 0
        ? "observed"
        : "unresolved",
    requested: usable.length,
    released: resolved.length,
    unresolvedCount: unresolved.length,
    invalidCount: failures.length,
    unresolved,
    failures,
    deadline,
    expiredAtDeadline:
      deadline !== null && parseMs(deadline) !== null
        ? parseMs(deadline) < now.getTime()
        : null,
    latencyMs: {
      min: latencies.length > 0 ? latencies[0] : null,
      p50: quantile(latencies, 0.5),
      p95: quantile(latencies, 0.95),
      p99: quantile(latencies, 0.99),
      max: latencies.length > 0 ? latencies[latencies.length - 1] : null,
    },
    drainSeconds,
    postProducerDrainSeconds,
    releaseRatePerSecond:
      drainSeconds !== null && drainSeconds > 0
        ? resolved.length / drainSeconds
        : null,
    backlog: {
      max: maxBacklog,
      final: backlog,
      timeWeightedMean:
        drainSeconds !== null && drainSeconds > 0
          ? backlogArea / 1000 / drainSeconds
          : null,
    },
    releasedBeforeDue: resolved.filter((entry) => entry.latencyMs === 0).length,
  };
}

/**
 * Inventory/invariant checks for a hold-expiry run. `inventoryRows` are the
 * fixture room's nights (`held_rooms`, `booked_rooms`, `total_rooms`).
 */
export function verifyHoldExpiry({ records = [], inventoryRows = [] } = {}) {
  const checks = [];
  const unresolved = (records ?? []).filter(
    (record) =>
      record.status !== "expired" ||
      !Number.isFinite(Date.parse(record.releasedAt)),
  );
  checks.push({
    id: "all-holds-released",
    ok: unresolved.length === 0,
    message:
      unresolved.length === 0
        ? null
        : `${unresolved.length} hold(s) not released: ${unresolved
            .map((record) => record.holdId)
            .join(", ")}`,
  });

  const ids = (records ?? []).map((record) => record.holdId);
  const duplicated = ids.filter((id, index) => ids.indexOf(id) !== index);
  checks.push({
    id: "distinct-hold-records",
    ok: duplicated.length === 0,
    message:
      duplicated.length === 0
        ? null
        : `duplicate hold record(s): ${[...new Set(duplicated)].join(", ")}`,
  });

  const overbooked = (inventoryRows ?? []).filter(
    (row) =>
      Number(row.held_rooms) + Number(row.booked_rooms) >
      Number(row.total_rooms),
  );
  checks.push({
    id: "inventory-held-plus-booked-within-total",
    ok: overbooked.length === 0,
    message:
      overbooked.length === 0
        ? null
        : `held + booked exceeds total on ${overbooked.length} night(s)`,
  });

  const leftoverHeld = (inventoryRows ?? []).filter(
    (row) => Number(row.held_rooms) !== 0,
  );
  checks.push({
    id: "inventory-released",
    ok: leftoverHeld.length === 0,
    message:
      leftoverHeld.length === 0
        ? null
        : `${leftoverHeld.length} night(s) still have held_rooms > 0`,
  });

  const failed = checks.filter((check) => check.ok === false);
  return {
    ok: failed.length === 0,
    checks,
    summary: {
      records: records.length,
      unresolved: unresolved.length,
      nights: inventoryRows.length,
    },
  };
}
