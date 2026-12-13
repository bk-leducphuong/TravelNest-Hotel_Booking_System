/**
 * Payout fixture contract.
 *
 * Generation needs a hotel with a primary owner, a payout-ready connected
 * account and confirmed payments whose ledger is settled. Those are prerequisites
 * an operator provisions through the normal admin flow; this file pins the IDs
 * and the expected eligible bookings for one run.
 */

export const PAYOUT_FIXTURE_SCHEMA_VERSION = 1;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (value) => typeof value === "string" && UUID_RE.test(value);
const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

export function validatePayoutFixture(value) {
  const errors = [];
  const bad = (message) =>
    errors.push({ code: "invalid-payout-fixture", message });

  if (!isObject(value)) {
    return {
      ok: false,
      errors: [
        {
          code: "invalid-payout-fixture",
          message: "fixture must be a JSON object",
        },
      ],
      fixture: null,
    };
  }
  if (value.schemaVersion !== PAYOUT_FIXTURE_SCHEMA_VERSION) {
    bad(`schemaVersion must be ${PAYOUT_FIXTURE_SCHEMA_VERSION}`);
  }
  if (
    typeof value.runId !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(value.runId)
  ) {
    bad("runId is required");
  }
  if (value.target !== "local") bad('target must be "local"');
  for (const field of ["hotelId", "ownerId", "connectedAccountId"]) {
    if (!isUuid(value[field])) bad(`${field} must be a UUID`);
  }
  if (
    typeof value.cutoffDate !== "string" ||
    !Number.isFinite(Date.parse(value.cutoffDate))
  ) {
    bad("cutoffDate must be an ISO date");
  }
  if (
    !isObject(value.provider) ||
    typeof value.provider.journalPath !== "string"
  ) {
    bad("provider.journalPath is required");
  }
  const bookings = Array.isArray(value.bookings) ? value.bookings : [];
  if (bookings.length === 0) bad("bookings must be a non-empty array");
  const ids = new Set();
  bookings.forEach((booking, index) => {
    if (!isUuid(booking?.id)) bad(`bookings[${index}].id must be a UUID`);
    else if (ids.has(booking.id)) bad(`duplicate booking id: ${booking.id}`);
    else ids.add(booking.id);
    if (typeof booking?.amount !== "number" || !(booking.amount > 0)) {
      bad(`bookings[${index}].amount must be positive`);
    }
    if (
      booking?.netAmount !== undefined &&
      (typeof booking.netAmount !== "number" || !(booking.netAmount > 0))
    ) {
      bad(`bookings[${index}].netAmount must be positive when present`);
    }
    if (
      typeof booking?.currency !== "string" ||
      booking.currency.length !== 3
    ) {
      bad(`bookings[${index}].currency must be a 3-letter code`);
    }
  });

  if (errors.length > 0) return { ok: false, errors, fixture: null };
  return {
    ok: true,
    errors: [],
    fixture: {
      schemaVersion: PAYOUT_FIXTURE_SCHEMA_VERSION,
      runId: value.runId,
      target: "local",
      hotelId: value.hotelId,
      ownerId: value.ownerId,
      connectedAccountId: value.connectedAccountId,
      cutoffDate: value.cutoffDate,
      provider: { journalPath: value.provider.journalPath },
      bookings: bookings.map((booking) => ({
        id: booking.id,
        amount: booking.amount,
        ...(booking.netAmount !== undefined
          ? { netAmount: booking.netAmount }
          : {}),
        currency: booking.currency.toUpperCase(),
      })),
      createdAt: value.createdAt ?? null,
    },
  };
}
