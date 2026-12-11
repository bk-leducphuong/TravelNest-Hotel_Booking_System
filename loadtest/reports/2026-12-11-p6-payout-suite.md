# P6 — payout generation, concurrency, lost response and reconciliation

**Date** 2026-12-11 · **Scope** isolated component suite against the lab provider simulator
**Suite** `prepare-payout-batch-fixtures.mjs`, `run-payout-cases.mjs`

## Question

Do payout generation, transfer and settlement keep one allocation per booking,
one provider effect per intended payout and a balanced ledger under overlapping
generation, same-payout races, lost provider responses, process restarts,
duplicate transfer events, balance contention and a concurrent refund obligation?

## Environment

| Field | Value |
| --- | --- |
| MySQL | isolated schema `travelnest_p6` on the local MySQL 8 |
| Redis | DB 5 (queue/event isolation) |
| Provider | lab simulator `1.0.0`, `http://127.0.0.1:4250`, durable journal |
| Fixture | 9 hotels × 4 confirmed bookings; $100 gross, $90 net each; 9 connected accounts created in the simulator |
| Cutoff | 1 day before the run; case activation moves one hotel's bookings behind the cutoff |
| Shape | component benchmark: calls the payout services directly, not the admin HTTP API or BullMQ scheduler |

Fixture rows are created through the models plus
`paymentModule.ledger.recordPaymentSucceeded` — the same application ledger
service production uses. They are verified by the independent payout verifier
and excluded from the measured window. Each case activates only its own hotels,
so cases in one schema cannot consume another case's balance.

## Results

| Case | Stimulus | Observed | Verdict |
| --- | --- | --- | --- |
| `batch` | one generation scan over 2 hotels / 8 bookings | 2 payouts created, 2 settled, 2 transfers, 0 unresolved | pass |
| `overlap-generation` | 4 concurrent `createEligiblePayouts` calls | 1 payout, 8 items once, no duplicate booking allocation | pass |
| `same-payout-race` | 4 concurrent `processPayout` calls on one payout | 1 `paid`, 3 `PAYOUT_ALREADY_CLAIMED`, one transfer/ledger group | pass |
| `lost-response` | simulator accepts then returns `500`; retry with the original key | first attempt left `processing`; resume settled `paid`; one retrievable `accepted-lost-response` effect | pass |
| `restart-after-claim` | claim, then a fresh process after `updated_at` is 2 h old | stale payout selected, resumed `paid`, one transfer | pass |
| `duplicate-event` | `transfer.created` twice + stale `transfer.updated` after settlement | stayed `paid`, exactly one `payout_paid` ledger group | pass |
| `contention` | 2 payouts from one hotel processed concurrently, then an extra manual payout | both settled; the extra payout was rejected `PAYOUT_BALANCE_RESERVED` | pass |
| `refund-race` | 2 payouts generated, then a $100 pending refund obligation | 0 paid; both claims rejected `PAYOUT_BALANCE_RESERVED`; refund retained; no transfer/ledger effects | pass |

Batch generation processed 2 payouts / 8 bookings in 95 ms (component timing;
this is not a capacity or admin-latency result). Across the suite the verifier
saw **9 paid payouts and exactly 9 transfer effects**, with one idempotency key
per effect and no unmatched, duplicate or mispriced effects.

## Invariants checked

- every expected booking has exactly one payout item; no booking appears twice;
- payout amount equals the sum of item net amounts, and item net matches the
  declared booking net;
- every paid payout has one provider transfer with the right amount/currency;
- one `payout_paid` ledger group per payout, debits equal credits;
- idempotency keys never produce two provider objects;
- the lost-response effect exists and is retrievable by the original key;
- pending payouts are unresolved unless the case explicitly declares them as
  an expected reserve (the refund-race case does, and records them as
  `expectedPending`, never as a silent pass).

## Limits

- Component benchmark: admin authentication, HTTP latency, BullMQ generation/
  processing schedules and worker delivery are not exercised.
- One currency, one provider model and a small number of records; the timing is
  a mechanics number, not a settlement-throughput claim.
- The fixture is lab-prepared directly through models + the ledger service; the
  verifier validates it, but real onboarding/checkout history is not replayed.
- The simulator models Stripe's contract, not Stripe capacity or latency. The
  real test-mode request-shape check is recorded separately in
  `2026-12-11-p3-stripe-test-mode.md`.

## Evidence

- `loadtest/results/p6-cases/summary.json` and `verification.json`
- `loadtest/results/p6-cases/cases/<case>/case.json`
- `/tmp/opencode/p6-provider/journal.jsonl` (lab host only; gitignored)
- Fixtures: `loadtest/fixtures/generated/p6-cases/` (gitignored, mode 0600)
