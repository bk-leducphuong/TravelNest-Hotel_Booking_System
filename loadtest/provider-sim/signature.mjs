/**
 * Stripe-compatible webhook signatures for the simulator.
 *
 * Stripe signs `${timestamp}.${rawBody}` with HMAC-SHA256 and sends
 * `t=<timestamp>,v1=<hex>`. Both the `stripe` SDK (in the application) and this
 * signer are deterministic given the same secret and payload, so the exercised
 * webhook path is the real signature-verifying path.
 */

import { createHmac, timingSafeEqual } from "node:crypto";

export function signWebhookPayload(
  secret,
  payload,
  { timestamp = Math.floor(Date.now() / 1000) } = {},
) {
  if (typeof secret !== "string" || secret === "") {
    throw new Error("a webhook secret is required to sign a payload");
  }
  const body = String(payload);
  const signature = createHmac("sha256", secret)
    .update(`${timestamp}.${body}`)
    .digest("hex");
  return `t=${timestamp},v1=${signature}`;
}

/** Verify the same format; used by simulator tests, not by the application. */
export function verifyWebhookSignature(
  secret,
  payload,
  header,
  toleranceSeconds = 300,
) {
  const body = String(payload);
  const parts = String(header ?? "")
    .split(",")
    .reduce((accumulator, part) => {
      const [key, value] = part.split("=");
      if (key && value) accumulator[key] = value;
      return accumulator;
    }, {});
  const timestamp = Number(parts.t);
  if (
    !Number.isFinite(timestamp) ||
    Math.abs(Date.now() / 1000 - timestamp) > toleranceSeconds
  ) {
    return false;
  }
  const expected = createHmac("sha256", secret)
    .update(`${timestamp}.${body}`)
    .digest("hex");
  const provided = String(parts.v1 ?? "");
  if (expected.length !== provided.length) return false;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(provided));
}
