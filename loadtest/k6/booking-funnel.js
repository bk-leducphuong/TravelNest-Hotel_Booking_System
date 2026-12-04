/**
 * TravelNest — booking funnel load test (hold → pending booking → optional pay).
 *
 * EXPERIMENTAL and WRITE-CAPABLE. It creates real rows: one room hold and one
 * pending-payment booking per iteration. It will not run unless BOTH of these
 * are set, so it cannot fire by accident:
 *
 *   AUTH_TOKEN    a Keycloak access token for a guest account
 *   ALLOW_WRITES  must be exactly "true"
 *
 *   make loadtest-funnel          no payment
 *   make loadtest-funnel-pay      pays each booking with a Stripe test card
 *
 * What it measures: `booking_checkout_duration_seconds` (room hold created →
 * booking created), and with `--pay` the confirmation stages as well.
 *
 * Two deliberate constraints:
 *
 *   1. Throughput is capped at roughly one booking per 15 s. `POST /hold` and
 *      `POST /bookings` carry the write limiter (60 requests / 15 min), so a
 *      burst would be throttled rather than measured.
 *   2. The bookable date window is DISCOVERED, not assumed (see
 *      lib/discovery.js).
 *
 * The workflow lives in `workloads/booking.js` and `workloads/payment.js` so a
 * contention suite can reuse it with different pacing.
 */

import { sleep } from 'k6';
import { cfg, guard } from './lib/config.js';
import { createClient } from './lib/http.js';
import { discoverBookableOffsets } from './lib/discovery.js';
import { makeHandleSummary } from './lib/summary.js';
import { backoff, runBookingFunnelIteration } from './workloads/booking.js';
import { payBooking } from './workloads/payment.js';
import { funnelThresholds } from '../lib/thresholds.mjs';

guard();

export const options = {
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  scenarios: {
    booking_funnel: {
      executor: 'constant-vus',
      vus: 1,
      duration: cfg.duration,
    },
  },
  hosts: cfg.hosts,
  thresholds: funnelThresholds(),
};

const client = createClient(cfg);

export function setup() {
  const offsets = discoverBookableOffsets(client, {
    city: cfg.city,
    startDays: cfg.windowStartDays,
    days: cfg.windowDays,
  });

  console.log(
    `booking-funnel: target ${cfg.baseUrl} — ${offsets.length} bookable dates ` +
      `(+${offsets[0]}d .. +${offsets[offsets.length - 1]}d), ${cfg.duration} run, ` +
      `payment ${cfg.payNow ? 'on' : 'off'}`
  );

  return { offsets };
}

export default function (data) {
  const result = runBookingFunnelIteration({
    client,
    offsets: data.offsets,
    city: cfg.city,
    runId: cfg.runId,
    onBooking: cfg.payNow
      ? (bookingId) =>
          payBooking({
            client,
            bookingId,
            stripeKey: cfg.stripeKey,
            timeoutSeconds: cfg.payConfirmTimeoutS,
          })
      : undefined,
  });

  if (!result) {
    backoff();
    return;
  }

  // Paying already waits for the webhook, so the pacing sleep stays short.
  sleep(cfg.payNow ? 1 : 15);
}

export const handleSummary = makeHandleSummary();
