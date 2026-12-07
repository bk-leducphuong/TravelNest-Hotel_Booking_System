# Small local payout path (generation, transfer, ledger)

**Date** 2026-12-08 · **Commit** `cf8868e5` (dirty: no at run start)
**Run** `payout-case-20261207`

## Question

Can one past-checkout paid booking be allocated to a payout, transferred once to a
payout-ready connected account through the lab provider, posted to the ledger
once, and pass independent reconciliation — without the shared dev stack?

## Environment (isolated)

| Field | Value |
| --- | --- |
| Branch | `master` |
| API / worker | `:3203` / health `:4005`, isolated schema and Redis DB 5 |
| MySQL | `travelnest_fin_payout` (master migrations) |
| Provider | simulator `1.0.0`, `http://127.0.0.1:4247`, transfer to `acct_sim_000001` |
| Fixture | hotel/room with a past stay 2026-11-20→22 |
| Booking | `BKMXDWLAX926BB1F`, $200, `pi_sim_000001` / `ch_sim_000001` |
| Owner | `bab7fc4f-5ec0-4ce7-93d0-21f0437c0ef4`, primary owner |
| Connected account | local `2d08e5fa-…`, provider `acct_sim_000001`, payouts enabled, onboarding completed |
| Cutoff | 2026-12-01 |

## Result

| Signal | Value |
| --- | --- |
| Payout | `01a252d8-7a5f-788f-ac7e-94605f9b7446` |
| Amount/status | $200.00 USD, `paid` |
| Payout items | one item for the fixture booking, $200.00 |
| Provider transfer | `tr_sim_000001`, 20000 minor units, one `transfer.create` effect |
| Ledger | one balanced `payout_paid` group, debit $200 / credit $200 |
| Verification | **ok**, 0 failed checks, 0 unresolved |
| Scope | component benchmark: calls the payout service directly, not the admin HTTP API |

`run-payout.mjs` generated and processed the payout. A first verification write
exposed a missing output-directory `mkdir`; after fixing it, `--mode verify
--payout-id <id>` wrote `analysis.json` and `verification.json` cleanly against
the same paid payout.

## What this proves

- Eligibility, owner resolution and connected-account readiness work for a
  past-checkout paid booking.
- Generation creates one payout item per booking and one payout for the
  hotel/owner/currency group.
- Processing creates exactly one provider transfer and one balanced
  `payout_paid` ledger group.
- The independent verifier matches booking, payout, item, transfer journal and
  ledger amounts.

## Limits

- One booking, one payout, one transfer. No concurrency, overlapping generation,
  lost transfer response, stale processing, reversal or bank-payout lifecycle.
- Component benchmark: admin auth, HTTP latency, scheduler flags and queue
  delivery are not exercised.
- No environment/telemetry capture; the performance verdict would be
  inconclusive for a real run.
- Artifacts are local and gitignored.
