/**
 * Financial fixture contract for the paid cancellation/refund suite.
 *
 * It extends the contention fixture (one isolated hotel/room/stay window) with
 * bookings that were paid through the controlled provider. The fixture records
 * the expected amount and provider ids so the verifier can reconcile SQL and
 * the provider journal without asking the service that performed the refund.
 *
 * Contains booking IDs, not credentials. The provider journal path is a local
 * artifact path.
 */

export const FINANCIAL_FIXTURE_SCHEMA_VERSION = 1;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const isUuid = (value) => typeof value === "string" && UUID_RE.test(value);

function number(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * @returns {{ ok: boolean, errors: Array<{code:string,message:string}>, fixture: object|null }}
 */
export function validateFinancialFixture(value) {
  const errors = [];
  const bad = (message) =>
    errors.push({ code: "invalid-financial-fixture", message });

  if (!isObject(value)) {
    return {
      ok: false,
      errors: [
        {
          code: "invalid-financial-fixture",
          message: "fixture must be a JSON object",
        },
      ],
      fixture: null,
    };
  }
  if (value.schemaVersion !== FINANCIAL_FIXTURE_SCHEMA_VERSION) {
    bad(`schemaVersion must be ${FINANCIAL_FIXTURE_SCHEMA_VERSION}`);
  }
  if (
    typeof value.runId !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(value.runId)
  ) {
    bad(
      "runId must be 1-100 characters of letters, digits, dot, dash or underscore",
    );
  }
  if (value.target !== "local") {
    bad(
      'fixture target must be "local" (the provider simulator and SQL verifier are lab-only)',
    );
  }
  if (!isUuid(value.hotelId)) bad("hotelId must be a UUID");
  if (!isUuid(value.roomId)) bad("roomId must be a UUID");
  if (
    typeof value.marker !== "string" ||
    !value.marker.startsWith("loadtest-fixture:")
  ) {
    bad("marker must look like loadtest-fixture:<runId>");
  }
  if (!isObject(value.provider) || value.provider.mode !== "simulator") {
    bad('provider.mode must be "simulator" for this suite');
  } else {
    if (typeof value.provider.baseUrl !== "string")
      bad("provider.baseUrl is required");
    if (typeof value.provider.journalPath !== "string")
      bad("provider.journalPath is required");
  }

  const bookings = Array.isArray(value.bookings) ? value.bookings : [];
  if (bookings.length === 0) bad("bookings must be a non-empty array");
  if (bookings.length > 500)
    bad("bookings must contain at most 500 entries per fixture");

  const ids = new Set();
  const charges = new Set();
  bookings.forEach((booking, index) => {
    if (!isUuid(booking?.id)) bad(`bookings[${index}].id must be a UUID`);
    else if (ids.has(booking.id)) bad(`duplicate booking id: ${booking.id}`);
    else ids.add(booking.id);
    if (typeof booking?.code !== "string" || booking.code === "") {
      bad(`bookings[${index}].code is required`);
    }
    if (!isUuid(booking?.holdId))
      bad(`bookings[${index}].holdId must be a UUID`);
    if (
      typeof booking?.paymentIntentId !== "string" ||
      booking.paymentIntentId === ""
    ) {
      bad(`bookings[${index}].paymentIntentId is required`);
    }
    if (typeof booking?.chargeId !== "string" || booking.chargeId === "") {
      bad(`bookings[${index}].chargeId is required`);
    } else if (charges.has(booking.chargeId)) {
      bad(`duplicate charge id: ${booking.chargeId}`);
    } else charges.add(booking.chargeId);
    if (!(number(booking?.amount) > 0))
      bad(`bookings[${index}].amount must be positive`);
    if (
      typeof booking?.currency !== "string" ||
      booking.currency.length !== 3
    ) {
      bad(`bookings[${index}].currency must be a 3-letter code`);
    }
    if (booking?.status !== "confirmed") {
      bad(`bookings[${index}].status must be "confirmed"`);
    }
  });

  if (errors.length > 0) return { ok: false, errors, fixture: null };

  return {
    ok: true,
    errors: [],
    fixture: {
      schemaVersion: FINANCIAL_FIXTURE_SCHEMA_VERSION,
      runId: value.runId,
      target: value.target,
      apiBaseUrl:
        typeof value.apiBaseUrl === "string" ? value.apiBaseUrl : null,
      hotelId: value.hotelId,
      roomId: value.roomId,
      marker: value.marker,
      checkIn: value.checkIn,
      checkOut: value.checkOut,
      provider: {
        mode: value.provider.mode,
        baseUrl: value.provider.baseUrl,
        journalPath: value.provider.journalPath,
      },
      bookings: bookings.map((booking) => ({
        id: booking.id,
        code: booking.code,
        holdId: booking.holdId,
        paymentIntentId: booking.paymentIntentId,
        chargeId: booking.chargeId,
        amount: number(booking.amount),
        currency: booking.currency.toUpperCase(),
        status: "confirmed",
        createdAt: booking.createdAt ?? null,
      })),
      createdAt: value.createdAt ?? null,
    },
  };
}
