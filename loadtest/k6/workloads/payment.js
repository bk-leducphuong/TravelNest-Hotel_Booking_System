/**
 * Stripe test-mode payment for a pending booking.
 *
 * The API creates the PaymentIntent; k6 confirms it with `pm_card_visa`; the
 * booking flips to `confirmed` when the provider's webhook lands, so this polls
 * rather than assuming the transition is instant.
 *
 * The confirmation interval the API records runs from the room hold, which is
 * why paying immediately makes `booking_confirmation_duration_seconds`
 * realistic. The key never leaves the machine running k6, and must be a test key.
 */

import http from 'k6/http';
import encoding from 'k6/encoding';
import { check, sleep } from 'k6';
import { json, pick } from '../lib/http.js';
import { funnelBroken } from '../lib/metrics.js';

/**
 * @returns {number|null} observed seconds from request to confirmation, or null.
 */
export function payBooking({ client, bookingId, stripeKey, timeoutSeconds }) {
  const started = Date.now();

  const intent = client.post(`/bookings/${bookingId}/payment-intent`, 'create-intent', {});
  const paymentIntentId = pick(json(intent), ['data.paymentIntentId']);

  if (!paymentIntentId) {
    funnelBroken.add(1);
    return null;
  }

  const confirm = http.post(
    `https://api.stripe.com/v1/payment_intents/${paymentIntentId}/confirm`,
    { payment_method: 'pm_card_visa' },
    {
      headers: {
        Authorization: `Basic ${encoding.b64encode(`${stripeKey}:`)}`,
      },
      tags: { name: 'stripe-confirm' },
    }
  );

  check(confirm, { 'stripe-confirm: 200': (r) => r.status === 200 });

  // The booking flips to `confirmed` when the webhook lands, which can take a
  // few seconds. Poll rather than assuming it is instant.
  for (let waited = 0; waited < timeoutSeconds; waited += 1) {
    const current = client.get(`/bookings/${bookingId}`, 'poll-booking');
    const status = json(current)?.data?.booking?.status ?? json(current)?.data?.status;
    if (status === 'confirmed') {
      return (Date.now() - started) / 1000;
    }
    sleep(1);
  }

  funnelBroken.add(1);
  return null;
}
