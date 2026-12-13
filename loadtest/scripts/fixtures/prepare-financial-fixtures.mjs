#!/usr/bin/env node
/**
 * Prepare paid bookings for the cancellation/refund suite.
 *
 *   node loadtest/scripts/fixtures/prepare-financial-fixtures.mjs \
 *     --fixture loadtest/fixtures/generated/<id>.json \
 *     --bookings 20 --provider-url http://127.0.0.1:4242 \
 *     --provider-journal /tmp/tn-provider/journal.jsonl \
 *     --out loadtest/fixtures/generated/financial-<id>.json
 *
 * Each booking goes through the normal API: hold → pending booking → payment
 * intent → provider confirm → wait for the signed webhook to confirm it. The
 * provider must be the lab simulator with a webhook URL pointing at the API.
 * Nothing here fabricates payment/ledger rows directly.
 */

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import {
  parseFlags,
  printAndExit,
  readJson,
  requireFlag,
  writeJson,
} from "../../lib/runtime.mjs";
import { validateFixture } from "../../lib/fixtures/fixture.mjs";
import { utcStamp } from "../../lib/dates.mjs";

const BOOLEANS = ["help", "dry-run"];
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function usage() {
  printAndExit(
    [
      "usage: prepare-financial-fixtures.mjs --fixture FILE --bookings N --out FILE",
      "       [--base-url URL] [--provider-url URL] [--provider-journal FILE]",
      "       [--token TOKEN] [--timeout-seconds 120] [--dry-run]",
    ].join("\n"),
  );
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function tokenFromEnvironment(fixture) {
  if (process.env.AUTH_TOKEN) return process.env.AUTH_TOKEN;
  const identity = fixture.identities?.[0];
  if (!identity || !identity.password) return null;
  const keycloak = fixture.keycloak ?? {};
  return execFileSync(path.resolve(import.meta.dirname, "../infra/get-token.sh"), [], {
    encoding: "utf8",
    env: {
      ...process.env,
      KEYCLOAK_URL:
        keycloak.url ?? process.env.KEYCLOAK_URL ?? "http://localhost:8080",
      KEYCLOAK_REALM: keycloak.realm ?? "travelnest",
      CLIENT_ID: keycloak.clientId ?? "travelnest-loadtest",
      LOADTEST_USERNAME: identity.username,
      LOADTEST_PASSWORD: identity.password,
    },
  }).trim();
}

function apiClient({ baseUrl, token, bypassToken }) {
  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`,
    ...(bypassToken ? { "X-Load-Test-Token": bypassToken } : {}),
  };
  return async (method, route, body, extraHeaders = {}) => {
    const response = await fetch(`${baseUrl}${route}`, {
      method,
      headers: { ...headers, ...extraHeaders },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const parsed = await response.json().catch(() => null);
    return { status: response.status, body: parsed };
  };
}

async function main(argv) {
  const { flags, error } = parseFlags(argv, { booleans: BOOLEANS });
  if (error) return printAndExit([`error: ${error}`], 2);
  if (flags.help) return usage();

  const fixtureFile = requireFlag(flags, "fixture", "--fixture is required");
  const outFile = requireFlag(flags, "out", "--out is required");
  const count = Number(
    requireFlag(flags, "bookings", "--bookings is required"),
  );
  if (!Number.isInteger(count) || count < 1 || count > 500) {
    return printAndExit(["error: --bookings must be an integer 1..500"], 2);
  }

  const validated = validateFixture(readJson(fixtureFile));
  if (!validated.ok) {
    return printAndExit(
      [
        "error: invalid base fixture",
        ...validated.errors.map((entry) => `  - ${entry.message}`),
      ],
      2,
    );
  }
  const base = validated.fixture;
  if (count > base.defaultRooms) {
    return printAndExit(
      [
        `error: ${count} paid bookings need ${count} rooms; the base fixture has ${base.defaultRooms}.`,
        `re-create it with: make loadtest-fixtures ROOMS=${count} GUESTS=2`,
      ],
      2,
    );
  }

  const baseUrl = (
    flags["base-url"] ??
    base.apiBaseUrl ??
    "http://localhost:3000"
  ).replace(/\/+$/, "");
  const providerUrl = (
    flags["provider-url"] ?? "http://127.0.0.1:4242"
  ).replace(/\/+$/, "");
  const providerJournal = path.resolve(
    flags["provider-journal"] ?? "/tmp/tn-provider/journal.jsonl",
  );
  const timeoutSeconds = Number(flags["timeout-seconds"] ?? 120);
  const bypassToken = process.env.BYPASS_TOKEN ?? "";
  const runId = base.runId;

  if (flags["dry-run"]) {
    const tokenKnown = Boolean(
      flags.token ||
      process.env.AUTH_TOKEN ||
      base.identities?.some((identity) => identity.password),
    );
    return printAndExit([
      `financial fixture plan: ${count} paid booking(s)`,
      `  base        ${base.runId} (${base.defaultRooms} rooms, ${base.checkIn}→${base.checkOut})`,
      `  api         ${baseUrl}`,
      `  provider    ${providerUrl}`,
      `  journal     ${providerJournal}`,
      `  out         ${path.resolve(outFile)}`,
      `  token       ${tokenKnown ? "available" : "MISSING (set AUTH_TOKEN or use a fixture with identities)"}`,
    ]);
  }

  const token = flags.token ?? tokenFromEnvironment(base);
  if (!token) {
    return printAndExit(
      [
        "error: no token; set AUTH_TOKEN, or use a fixture whose identities can mint one",
      ],
      2,
    );
  }
  const api = apiClient({ baseUrl, token, bypassToken });
  // A new preparation attempt is a new logical fixture run; reusing the base
  // fixture's idempotency key would collide with the previous attempt's body.
  const keyStamp = utcStamp();
  const bookings = [];
  const failures = [];

  for (let index = 0; index < count; index += 1) {
    const hold = await api("POST", "/api/v1/hold", {
      hotelId: base.hotelId,
      checkInDate: base.checkIn,
      checkOutDate: base.checkOut,
      numberOfGuests: 1,
      rooms: [{ roomId: base.roomId, quantity: 1 }],
      currency: "USD",
    });
    const holdId = hold.body?.data?.holdId;
    if (hold.status !== 201 || !UUID_RE.test(holdId ?? "")) {
      failures.push({
        index,
        stage: "hold",
        status: hold.status,
        error: hold.body?.error?.code,
      });
      continue;
    }

    const booking = await api(
      "POST",
      "/api/v1/bookings",
      { holdId },
      { "Idempotency-Key": `financial-${runId}-${keyStamp}-${index}` },
    );
    const bookingId = booking.body?.data?.bookingId;
    const bookingCode =
      booking.body?.data?.bookingCode ?? booking.body?.data?.booking_code;
    if (booking.status !== 201 || !UUID_RE.test(bookingId ?? "")) {
      failures.push({
        index,
        stage: "booking",
        status: booking.status,
        error: booking.body?.error?.code,
      });
      continue;
    }

    const intent = await api(
      "POST",
      `/api/v1/bookings/${bookingId}/payment-intent`,
      {},
    );
    const paymentIntentId = intent.body?.data?.paymentIntentId;
    if (intent.status !== 201 || !paymentIntentId) {
      failures.push({
        index,
        stage: "payment-intent",
        status: intent.status,
        error: intent.body?.error?.code,
      });
      continue;
    }

    const confirmResponse = await fetch(
      `${providerUrl}/v1/payment_intents/${encodeURIComponent(paymentIntentId)}/confirm`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          payment_method: "pm_card_visa",
        }).toString(),
      },
    );
    const confirmed = await confirmResponse.json().catch(() => null);
    if (confirmResponse.status !== 200) {
      failures.push({
        index,
        stage: "provider-confirm",
        status: confirmResponse.status,
        error: confirmed?.error?.code,
      });
      continue;
    }

    const deadline = Date.now() + timeoutSeconds * 1000;
    let status = null;
    while (Date.now() < deadline) {
      const current = await api("GET", `/api/v1/bookings/${bookingId}`);
      status = current.body?.data?.status ?? null;
      if (status === "confirmed") break;
      await sleep(1000);
    }
    if (status !== "confirmed") {
      failures.push({
        index,
        stage: "confirmation",
        status: "timeout",
        bookingId,
      });
      continue;
    }

    bookings.push({
      id: bookingId,
      code: bookingCode ?? null,
      holdId,
      paymentIntentId,
      chargeId: confirmed.latest_charge,
      amount: Number(confirmed.amount) / 100,
      currency: String(confirmed.currency ?? "usd").toUpperCase(),
      status: "confirmed",
      createdAt: new Date().toISOString(),
    });
    process.stdout.write(
      `  ${bookings.length}/${count}: booking ${bookingCode ?? bookingId} confirmed ($${(
        Number(confirmed.amount) / 100
      ).toFixed(2)})\n`,
    );
  }

  if (bookings.length === 0) {
    return printAndExit(
      [
        "error: no paid booking was created",
        ...failures
          .slice(0, 5)
          .map((failure) => `  - ${JSON.stringify(failure)}`),
      ],
      1,
    );
  }
  if (!existsSync(providerJournal)) {
    process.stderr.write(
      `warning: provider journal not found at ${providerJournal}; verification will be unresolved\n`,
    );
  }

  writeJson(
    path.resolve(outFile),
    {
      schemaVersion: 1,
      runId,
      target: "local",
      apiBaseUrl: baseUrl,
      hotelId: base.hotelId,
      roomId: base.roomId,
      marker: base.marker,
      checkIn: base.checkIn,
      checkOut: base.checkOut,
      provider: {
        mode: "simulator",
        baseUrl: providerUrl,
        journalPath: providerJournal,
      },
      bookings,
      failures,
      createdAt: new Date().toISOString(),
    },
    { mode: 0o600 },
  );

  process.stdout.write(
    `financial fixture: ${bookings.length}/${count} confirmed -> ${path.resolve(outFile)}\n`,
  );
  process.exit(failures.length === 0 ? 0 : 1);
}

main(process.argv.slice(2)).catch((error) => {
  process.stderr.write(`prepare-financial-fixtures: ${error.message}\n`);
  process.exit(1);
});
