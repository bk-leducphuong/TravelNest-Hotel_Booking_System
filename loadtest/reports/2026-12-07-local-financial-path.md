# Small local financial path (paid cancellation/refund)

**Date** 2026-12-07 · **Commit** `1a4c48099aa34e7ee361821c8f1d7630d11b37fa` (dirty: no)
**Run** `refund-20261207T154951Z`

## Question

Does a paid booking cancel through the normal API, settle one provider refund
through the real worker path, post a balanced ledger entry, and pass independent
reconciliation — without the shared dev worker touching the test rows?

## Environment (isolated)

| Field            | Value                                                                      |
| ---------------- | -------------------------------------------------------------------------- |
| Branch           | `master`                                                                   |
| API              | second local instance, `http://localhost:3200`, isolated DB and Redis DB 2 |
| Worker           | second local worker, health `:4003`, same isolated DB/Redis                |
| MySQL            | disposable schema `travelnest_fin_loadtest` (master migrations)            |
| Redis            | BullMQ database 2; the shared dev worker uses a different DB               |
| Provider         | lab simulator `1.0.0`, `http://127.0.0.1:4244`, signed webhook to the API  |
| Fixture          | one isolated hotel/room, stay 2026-12-09→11, 100% refundable rule          |
| Booking          | `BKMXDG4Q076DAAD0`, paid $200 via `pi_sim_000001` / `ch_sim_000001`        |
| Shared dev stack | untouched; its worker could not see the isolated schema/queue              |

The provider journal was run-scoped (`/tmp/tn-fin-provider/journal.jsonl`), and
the base fixture was removed after the run.

## Result

| Signal                   | Value                                                                                               |
| ------------------------ | --------------------------------------------------------------------------------------------------- |
| k6 verdict               | **PASS** — 7 requests, 1 iteration, 0 failed, 0 dropped, check rate 100%                            |
| Cancellation             | 1/1 booking cancelled; refund obligation `01a25132-7c9f-7e77-bab0-9e9c6398125e`                     |
| Provider effect          | one `refund.create`: `re_sim_000001`, 20000 USD minor units                                         |
| Local refund             | `succeeded`, eligible, $200.00, provider id `re_sim_000001`, 1 attempt                              |
| Ledger                   | one balanced `refund_succeeded` group, debit $200 / credit $200                                     |
| Independent verification | **ok**, 0 failed checks, 0 unresolved                                                               |
| Client timings           | quote 39 ms, cancel 71 ms, obligation→settlement 8.15 s                                             |
| Overall verdict          | performance **PASS**, correctness **PASS**, environment **inconclusive**, evidence **inconclusive** |

The overall status is inconclusive only because no `environment.json` or
telemetry collector was attached to this isolated local stack. The performance
and correctness dimensions are assessable; the bottleneck explanation is not.

## What this proves

- A paid booking can be created through the API and provider simulator, then
  cancelled through the normal quote → cancel route.
- The isolated worker claimed the durable refund obligation, called the provider
  once, reconciled it to `succeeded`, and posted the ledger exactly once.
- The independent verifier matched the fixture, SQL rows, provider journal and
  ledger without reusing the service that performed the refund.
- The shared dev worker was not part of the path.

## Focused correctness cases

| Case                            | Run                                             | Result                                                                                                          |
| ------------------------------- | ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Duplicate cancellation          | `refund-case-duplicate-cancel-1796685108813`    | 5 concurrent cancels: 1 initial success, 4 idempotent replays; 1 refund, 1 provider effect, 0 verifier failures |
| Accepted refund, lost response  | `refund-case-lost-response-1796685281838`       | 1 `accepted-lost-response` effect total, refund settled `succeeded`, 1 provider effect, 0 verifier failures     |
| Duplicate refund attempts       | `refund-case-duplicate-refund-1796685797750`    | Two concurrent attempts: one claimed, one lease-noop; 1 provider effect, 0 verifier failures                    |
| Provider decline/backoff        | `refund-case-provider-decline-1796685815436`    | 2 attempts, first declined, second succeeded; 1 provider effect, 0 verifier failures                            |
| Duplicate/out-of-order webhooks | `refund-case-duplicate-webhook-1796685876151`   | 2× `refund.updated` + stale `refund.created`; 1 ledger group, 0 verifier failures                               |
| Worker interruption             | `refund-case-worker-interruption-1796685904663` | Refund `pending` while worker stopped; `succeeded` after resume; verifier ok                                    |
| Partial refund (50%)            | `refund-case-partial-refund-1796685932638`      | Quote/refund/ledger `$100`; verifier ok                                                                         |
| Non-refundable policy           | `refund-case-non-refundable-1796685963912`      | No refund row, inventory released; verifier ok                                                                  |

All ran on isolated schemas/Redis databases with their own worker; the shared
dev worker was not involved. The lost-response case used the simulator's
`refunds.sequence: ["accept-lost-response"]`, which persists the refund and drops
the HTTP response; the worker reconciled the same effect on retry.

## Limits

- One booking, one refund, one run. This is a mechanics/correctness check, not a
  throughput or concurrency result.
- Settlement latency includes the local worker's 15 s recovery cadence; it is not
  a provider SLA.
- No environment capture or telemetry, so the overall verdict remains
  inconclusive.
- Duplicate cancellation/refund races, provider failures/backoff, worker restart
  and webhook reordering are not covered by this run.
- Artifacts are local and gitignored under `loadtest/results/refund-20261207T154951Z/`.

## Fixes surfaced by the run

- k6 shared-iterations VUs are capped at the fixture booking count.
- Provider refund amounts are compared in minor units against local major-unit
  rows.
- Financial fixture preparation uses a fresh idempotency key per attempt.
- Refund runs record `provider.mode=simulator` in the manifest.
- MySQL DATETIME values are parsed as UTC for worker timing.
