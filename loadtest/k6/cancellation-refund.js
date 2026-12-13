/**
 * TravelNest — paid cancellation/refund suite.
 *
 * One iteration cancels one prepared, confirmed fixture booking:
 *   GET  /bookings/:id/cancellation-quote
 *   DELETE /bookings/:id { quoteId }
 *   poll GET /bookings/:id/refund until the refund obligation settles
 *
 * The fixture (scripts/fixtures/prepare-financial-fixtures.mjs) holds only bookings that
 * were paid through the controlled provider. A booking is used once; the
 * shared-iterations executor caps the run at the fixture size, so this measures
 * independent cancellations rather than duplicate-cancel replays.
 *
 * Settlement is asynchronous (worker + provider). The refund obligation may
 * legitimately be `processing` at the iteration deadline; the DB/provider
 * verifier runs after k6 and decides correctness. The client latency metric is
 * still recorded, with unresolved refunds counted separately.
 */

import { check, sleep } from "k6";
import { Counter, Trend } from "k6/metrics";
import exec from "k6/execution";

import { cfg, guard } from "./lib/config.js";
import { createClient, json } from "./lib/http.js";
import { makeHandleSummary } from "./lib/summary.js";

guard();

const fixture = cfg.fixture;
const iterations = fixture?.bookings?.length ?? 0;

const quoteLatency = new Trend("refund_quote_ms", true);
const cancelLatency = new Trend("refund_cancel_ms", true);
const settlementLatency = new Trend("refund_settlement_ms", true);
const refundAmount = new Trend("refund_amount", true);
const eligible = new Counter("refund_eligible");
const noRefund = new Counter("refund_no_refund");
const manualReview = new Counter("refund_manual_review");
const settled = new Counter("refund_settled");
const unresolved = new Counter("refund_unresolved");
const unexpected = new Counter("refund_unexpected");

export const options = {
  summaryTrendStats: ["avg", "min", "med", "p(90)", "p(95)", "p(99)", "max"],
  scenarios: {
    refund: {
      executor: "shared-iterations",
      // shared-iterations requires at least as many iterations as VUs. A tiny
      // fixture (1-2 bookings) must not fail configuration validation.
      vus: Math.max(1, Math.min(cfg.peakVus || 1, iterations)),
      iterations,
      maxDuration: cfg.duration,
      gracefulStop: "10s",
    },
  },
  hosts: cfg.hosts,
  thresholds: {
    checks: ["rate>0.99"],
    refund_unexpected: ["count<1"],
    refund_eligible: ["count>=1"],
  },
};

export function setup() {
  if (!cfg.authToken)
    exec.test.abort("AUTH_TOKEN is required for the refund suite.");
  if (!fixture || iterations === 0) {
    exec.test.abort(
      "FIXTURE_JSON with confirmed bookings is required for the refund suite.",
    );
  }
  return {};
}

function pollRefund(client, bookingId, deadlineMs) {
  let last = null;
  while (Date.now() < deadlineMs) {
    const response = client.get(
      `/bookings/${bookingId}/refund`,
      "refund-status",
    );
    last = json(response)?.data ?? null;
    const status = last?.refund?.status;
    if (status === "succeeded" || status === "failed")
      return { response, body: last, status };
    sleep(2);
  }
  return { response: null, body: last, status: last?.refund?.status ?? null };
}

export default function () {
  const index = exec.scenario.iterationInTest;
  const booking = fixture.bookings[index];
  if (!booking) return;
  const client = createClient({
    baseUrl: cfg.baseUrl,
    bypassToken: cfg.bypassToken,
    authToken: cfg.authToken,
  });

  const quote = client.get(
    `/bookings/${booking.id}/cancellation-quote`,
    "refund-quote",
  );
  quoteLatency.add(quote.timings.duration);
  const quoteBody = json(quote)?.data ?? null;
  const quoteOk = check(quote, {
    "refund quote: 200": (response) => response.status === 200,
    "refund quote: has quoteId": () => Boolean(quoteBody?.quoteId),
  });
  if (!quoteOk) {
    unexpected.add(1, { stage: "quote", status: String(quote.status) });
    return;
  }

  const eligibility = quoteBody.eligibility;
  if (eligibility === "eligible" && Number(quoteBody.refundAmount) > 0) {
    eligible.add(1);
    refundAmount.add(Number(quoteBody.refundAmount));
  } else if (eligibility === "manual_review") {
    manualReview.add(1);
  } else {
    noRefund.add(1);
  }

  const cancel = client.del(`/bookings/${booking.id}`, "refund-cancel", {
    quoteId: quoteBody.quoteId,
  });
  cancelLatency.add(cancel.timings.duration);
  const cancelOk = check(cancel, {
    "refund cancel: 200": (response) => response.status === 200,
  });
  if (!cancelOk) {
    unexpected.add(1, { stage: "cancel", status: String(cancel.status) });
    return;
  }

  if (eligibility === "eligible" && Number(quoteBody.refundAmount) > 0) {
    const started = Date.now();
    const result = pollRefund(client, booking.id, started + 30000);
    if (result.status === "succeeded") {
      settled.add(1);
      settlementLatency.add(Date.now() - started);
      check(result.response ?? {}, {
        "refund settled: succeeded": () => result.status === "succeeded",
      });
    } else if (result.status === "failed") {
      unexpected.add(1, { stage: "refund", status: "failed" });
    } else {
      unresolved.add(1);
    }
  }
}

export const handleSummary = makeHandleSummary({
  endpoints: ["refund-quote", "refund-cancel", "refund-status"],
  businessMetrics: true,
});
