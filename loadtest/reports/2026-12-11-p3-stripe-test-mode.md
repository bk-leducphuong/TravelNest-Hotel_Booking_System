# P3 — real Stripe test-mode request shapes and idempotency

**Date** 2026-12-11 · **Scope** low-volume real Stripe test API, not a benchmark
**Suite** `check-stripe-test-mode.mjs`

## Question

Does the application's selected Stripe seam issue the real request shapes and
idempotency contract in Stripe **test mode**, without the lab simulator, and
without moving real money?

## Environment

| Field | Value |
| --- | --- |
| Provider | real Stripe API, test mode (`sk_test_…`), no `STRIPE_API_BASE` |
| Amount | one $1.00 USD PaymentIntent, fully refunded |
| Opt-in | `LOADTEST_STRIPE_TEST_MODE=1` required; production/refusal checks in the script |
| Artifact | `loadtest/results/stripe-test-mode-20261211/summary.json` |
| SDK | Stripe Node SDK, API version `2024-12-18.acacia`, `maxNetworkRetries: 0` |

## Result

| Check | Observed | Verdict |
| --- | --- | --- |
| PaymentIntent create | `pi_3UlLSFC8yETwFKHF0hVTzFFB`, `succeeded`, 100 USD minor units | pass |
| PaymentIntent idempotent replay | same id returned for the same key | pass |
| Refund create | `re_3UlLSFC8yETwFKHF0plsb5h4`, `succeeded`, 100 USD minor units | pass |
| Refund idempotent replay | same refund id returned for the same key | pass |
| Retrieval | PaymentIntent and refund retrievable with matching ids/amounts | pass |
| Webhook signature contract | generated signature verifies; tampered payload rejected | pass |

All nine checks passed. The run created exactly one test PaymentIntent and one
test refund; no production key, simulator or live money was involved.

## What this proves

- The real provider accepts the request shapes used by the application's
  payment seam and applies idempotent replay for both the PaymentIntent and the
  refund.
- The configured webhook secret and signature-verification helper accept a
  correctly signed payload and reject a tampered one.

## Limits

- This is a contract check, not a Stripe latency or capacity benchmark.
- It does not create a Connect transfer; the payout transfer shape remains
  covered by the simulator's Stripe-compatible contract. A real test-mode
  transfer needs a Connect account with active transfer capabilities and is a
  separate low-volume check.
- The webhook signature check is local (sign/verify/tamper). Real delivery to a
  public endpoint and acknowledgement semantics are covered by the simulator
  and the application's webhook integration tests.
- The created test objects are left in the Stripe test account as evidence; they
  have no real-world value.

## Evidence

- `loadtest/results/stripe-test-mode-20261211/summary.json`
- Command: `LOADTEST_STRIPE_TEST_MODE=1 node loadtest/scripts/verify/check-stripe-test-mode.mjs`
