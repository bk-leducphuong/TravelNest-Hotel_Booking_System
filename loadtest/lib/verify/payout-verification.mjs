/**
 * Independent verification for the payout suite.
 *
 * Checks allocation (one payout item per booking), balance arithmetic, provider
 * transfer effects and ledger settlement. A skipped or still-pending payout is
 * unresolved, never a pass.
 */

import { verifyProviderEffects } from "./provider-journal.mjs";

function number(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function moneyEqual(left, right) {
  const a = number(left);
  const b = number(right);
  return a !== null && b !== null && Math.abs(a - b) < 0.005;
}

/**
 * @param {object} input
 * @param {object[]} input.expectedBookings fixture bookings expected to be payout-eligible
 * @param {object[]} input.payouts payout rows
 * @param {object[]} input.payoutItems payout_items rows
 * @param {object[]} input.journal provider simulator journal
 * @param {object[]} input.ledgerEntries ledger rows for the payouts
 */
export function verifyPayoutRun({
  expectedBookings = [],
  payouts = [],
  payoutItems = [],
  journal = [],
  ledgerEntries = [],
  expectedPending = [],
} = {}) {
  const checks = [];
  const unresolved = [];
  const pendingExpected = [];
  const expectedPendingIds = new Set(expectedPending);
  const itemsByBooking = new Map();
  for (const item of payoutItems) {
    if (!itemsByBooking.has(item.booking_id))
      itemsByBooking.set(item.booking_id, []);
    itemsByBooking.get(item.booking_id).push(item);
  }

  const missing = expectedBookings.filter(
    (booking) => !itemsByBooking.has(booking.id),
  );
  checks.push({
    id: "every-expected-booking-allocated",
    ok: missing.length === 0,
    message:
      missing.length === 0
        ? null
        : `${missing.length} booking(s) have no payout item: ${missing
            .map((booking) => booking.id)
            .join(", ")}`,
  });

  const duplicated = [...itemsByBooking.entries()].filter(
    ([, items]) => items.length > 1,
  );
  checks.push({
    id: "no-booking-allocated-twice",
    ok: duplicated.length === 0,
    message:
      duplicated.length === 0
        ? null
        : `${duplicated.length} booking(s) appear in multiple payout items: ${duplicated
            .map(([bookingId, items]) => `${bookingId} (${items.length})`)
            .join(", ")}`,
  });

  for (const booking of expectedBookings) {
    if (booking.netAmount === undefined) continue;
    const items = itemsByBooking.get(booking.id) ?? [];
    checks.push({
      id: `booking-net-amount-${booking.id}`,
      ok:
        items.length === 1 &&
        moneyEqual(items[0].net_amount, booking.netAmount),
      message:
        items.length === 1 && moneyEqual(items[0].net_amount, booking.netAmount)
          ? null
          : `booking ${booking.id} expected net ${booking.netAmount}, observed ${
              items.length === 1 ? items[0].net_amount : `${items.length} items`
            }`,
    });
  }

  for (const payout of payouts) {
    const items = payoutItems.filter((item) => item.payout_id === payout.id);
    checks.push({
      id: `payout-has-items-${payout.id}`,
      ok: items.length > 0,
      message: items.length > 0 ? null : `payout ${payout.id} has no items`,
    });
    const itemNet = items.reduce(
      (sum, item) => sum + Number(item.net_amount),
      0,
    );
    checks.push({
      id: `payout-amount-matches-items-${payout.id}`,
      ok: moneyEqual(itemNet, payout.amount),
      message: moneyEqual(itemNet, payout.amount)
        ? null
        : `payout ${payout.id} amount ${payout.amount} != item net ${itemNet}`,
    });
    for (const item of items) {
      checks.push({
        id: `payout-item-positive-${item.id}`,
        ok: Number(item.net_amount) > 0,
        message:
          Number(item.net_amount) > 0
            ? null
            : `payout item ${item.id} has non-positive net amount`,
      });
      checks.push({
        id: `payout-item-currency-${item.id}`,
        ok:
          String(item.currency).toUpperCase() ===
          String(payout.currency).toUpperCase(),
        message:
          String(item.currency).toUpperCase() ===
          String(payout.currency).toUpperCase()
            ? null
            : `payout item ${item.id} currency ${item.currency} does not match payout ${payout.currency}`,
      });
    }

    if (payout.status === "paid") {
      checks.push({
        id: `payout-transfer-id-${payout.id}`,
        ok: Boolean(payout.provider_transfer_id),
        message: payout.provider_transfer_id
          ? null
          : `paid payout ${payout.id} has no provider transfer id`,
      });

      const groups = ledgerEntries.filter(
        (entry) => entry.payout_id === payout.id,
      );
      const succeeded = new Set(
        groups
          .filter((entry) => entry.event_type === "payout_paid")
          .map((entry) => entry.entry_group_key),
      );
      checks.push({
        id: `payout-ledger-once-${payout.id}`,
        ok: succeeded.size === 1,
        message:
          succeeded.size === 1
            ? null
            : `payout ${payout.id} has ${succeeded.size} payout_paid ledger groups`,
      });
      for (const key of succeeded) {
        const rows = groups.filter((entry) => entry.entry_group_key === key);
        const debits = rows
          .filter((entry) => entry.direction === "debit")
          .reduce((sum, entry) => sum + Number(entry.amount), 0);
        const credits = rows
          .filter((entry) => entry.direction === "credit")
          .reduce((sum, entry) => sum + Number(entry.amount), 0);
        checks.push({
          id: `payout-ledger-balanced-${payout.id}`,
          ok: moneyEqual(debits, credits),
          message: moneyEqual(debits, credits)
            ? null
            : `payout ${payout.id} ledger debits ${debits} != credits ${credits}`,
        });
      }
    } else if (["pending", "processing"].includes(payout.status)) {
      if (expectedPendingIds.has(payout.id)) {
        pendingExpected.push({
          payoutId: payout.id,
          status: payout.status,
          reason: "payout is expected to remain reserved",
        });
      } else {
        unresolved.push({
          payoutId: payout.id,
          status: payout.status,
          reason: "payout has not settled",
        });
      }
    } else if (payout.status === "failed") {
      checks.push({
        id: `payout-failure-attributed-${payout.id}`,
        ok: Boolean(payout.failure_code),
        message: payout.failure_code
          ? null
          : `failed payout ${payout.id} has no failure code`,
      });
    }
  }

  const paidPayouts = payouts.filter((payout) => payout.status === "paid");
  const provider = verifyProviderEffects({
    journal,
    obligations: paidPayouts.map((payout) => ({
      id: payout.id,
      amount: Math.round(Number(payout.amount) * 100),
      currency: payout.currency,
      match: { metadataKey: "payout_id", metadataValue: payout.id },
    })),
    label: "transfer",
    objectTypes: ["transfer"],
  });
  checks.push(...provider.checks);

  for (const payout of paidPayouts) {
    const effect = (journal ?? []).find(
      (entry) =>
        entry.kind === "effect" &&
        entry.objectType === "transfer" &&
        entry.metadata?.payout_id === String(payout.id),
    );
    if (effect) {
      checks.push({
        id: `payout-provider-amount-${payout.id}`,
        ok: moneyEqual(Number(effect.amount) / 100, payout.amount),
        message: moneyEqual(Number(effect.amount) / 100, payout.amount)
          ? null
          : `transfer ${effect.objectId} amount ${effect.amount} minor units does not match payout ${payout.amount}`,
      });
    }
  }

  const failed = checks.filter((check) => check.ok === false);
  return {
    ok: failed.length === 0 && unresolved.length === 0,
    checks,
    unresolved,
    expectedPending: pendingExpected,
    summary: {
      expectedBookings: expectedBookings.length,
      payouts: payouts.length,
      paid: paidPayouts.length,
      items: payoutItems.length,
      providerEffects: provider.summary.effects,
      failedChecks: failed.length,
    },
  };
}
