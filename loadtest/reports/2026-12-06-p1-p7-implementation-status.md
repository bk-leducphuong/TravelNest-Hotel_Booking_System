# Load-test program implementation status (P1–P7 harness)

Date: 2026-12-06. Scope: the code and artifact changes made after the P0 audit and
the 2026-12-04 VM report. **No capacity, soak, fault-recovery or financial load
run was executed for this report.** One three-hold mechanics validation against
the local worker is recorded below. Everything else is source-and-test evidence,
not a measured result. Historical results stay in their original reports with
their original caveats.

## What is implemented

| Area | Evidence |
| --- | --- |
| P1 telemetry | `db_pool_acquisition_duration_seconds`, pool waiting sample fraction, `bullmq_job_wait_seconds`/outcomes, node CPU/memory/disk/cgroup-throttle/OOM, pod restart samples, richer MySQL counters and buffer-pool hit ratio, generator sampler |
| P1 artifacts | `analysis.json` (steady state, API interval series, phase windows, recovery timing), `verdict.json` linked, per-source missing-data reasons |
| P2 confirmation | `candidateRepeats` is the total executions per confirmed rate; `confirmation.confirmFailing` re-runs the first non-passing rate; `interleave` alternates passing/failing confirmations; `matrix.json` carries confirmation counts and `mixedRates`; `analysis.json` gives per-rate median/range |
| P2 controlled factors | `DB_POOL_MAX`/`DB_POOL_MIN`/timeout environment overrides; manifests record `variant` and `provider` mode; `environment.json` records pool/limits/probes |
| P3 provider | Durable Stripe-shaped simulator with idempotency, restart-safe state, signed webhooks, deterministic faults (`decline`, `throttle`, `slow`, `fail-before-accept`, `accept-lost-response`) and a JSONL journal; `server/config/stripe.config.js` seam refuses production/simulator misuse |
| P3 fixtures | Financial fixture contract and `prepare-financial-fixtures.mjs` (hold → booking → intent → provider confirm → signed webhook → confirmed) |
| P3 verification | `provider-journal.mjs` independent checks: one effect per obligation, amount/currency, no unmatched effects, one object per idempotency key, lost-response retrievability |
| P4 hold expiry | `run-hold-expiry.mjs` producer (rate or burst), documented forced-expiry lab step, MySQL polling to a deadline, `worker-analysis.mjs` latency/backlog/drain, and inventory/unresolved-hold verification |
| P5 refunds | `cancellation-refund.js` k6 suite (quote → cancel → settlement poll), `run-refund.sh`, `refund-verification.mjs` (booking decision, refund row, ledger balance/cash, provider journal, inventory) |
| P6 payouts | `payout-verification.mjs` independent checks for allocation, item arithmetic, transfer effects and `payout_paid` ledger groups; `prepare-payout-fixtures.mjs` pins owner/account/prerequisites; `run-payout.mjs` drives generation/processing as a labeled component benchmark |
| P7 faults/mixed | `record-fault.mjs` + `faults.json` (explicit start/end, optional command), `run-mixed.mjs` parent/child orchestration, analysis reads faults to time recovery |
| Compatibility | Old runs remain readable; missing telemetry/verification is `unavailable`/`inconclusive`, never zero/pass |

## Tests added

`node --test 'loadtest/tests/*.test.mjs'` covers, among others:

- analysis windows, per-pod interval deltas across restarts, recovery envelopes,
  repeat medians/ranges and old-run compatibility;
- telemetry missing-data semantics, node/cgroup/OOM parsing, pod restarts, MySQL
  counter deltas and buffer-pool hit ratio;
- simulator idempotency, conflicting keys, restart durability, lost responses,
  deterministic faults, signed webhooks and the journal verifier; the **real
  Stripe SDK** is exercised against the simulator over HTTP (customers, intents,
  refunds, accounts and transfers);
- hold latency/backlog/drain and inventory invariants;
- refund verification (settled, unbalanced ledger, missing provider effect,
  uncancelled booking, leftover inventory);
- payout verification (allocation, duplicate booking, missing transfer,
  unbalanced ledger, unresolved status);
- matrix confirmation counts, mixed outcomes and an end-to-end matrix run with a
  stubbed generator (warm-up, sweep, interleaved passing/failing confirmations,
  `matrix.json` and `analysis.json`);
- fault timelines and mixed-run dry planning.

Server-side Jest covers pool acquisition timing/error classification, queue wait
vs attempt duration/outcomes, pool environment overrides and the Stripe provider
seam (simulator refused in production and without the lab opt-in).

## Validation performed

One tiny local mechanics check (not endurance, not capacity):

| Field | Value |
| --- | --- |
| Run | `hold-expiry-20261205T202825Z`, repeat `…T202924Z` |
| Fixture | one isolated hotel/room, 5 rooms, 2026-12-07→09 |
| Workload | burst of 3 holds, forced due, polled to a 120 s deadline |
| Result | 3/3 released twice; verification `ok=true`; inventory released; 0 unresolved |
| Release latency | 6,000 ms p50/p95 in both runs (local worker scan cadence) |
| Post-producer drain | 4.83 s in the second run after the UTC timestamp fix |
| Cleanup | fixture removed; hold rows 0, inventory 0 |

The absolute latency reflects the local worker's scan interval, not a capacity
limit. The run proves the driver/verifier path works against the real API,
MySQL and BullMQ worker; it does not establish worker throughput.

| Field | Value |
| --- | --- |
| Financial fixture | one paid booking (`BKMXAVDQQT9ECA2B`, $200) through a second API instance pointed at the simulator |
| Path | hold → pending booking → payment intent → provider confirm → signed webhook → `confirmed` |
| Provider evidence | `pi_sim_000001`, `ch_sim_000001`; journal records create/confirm effects |
| Result | fixture written; webhook confirmation observed; fixture and both lab processes cleaned up |
| Limit | no refund/worker/payout execution; the running dev worker was not reconfigured |

## Deliberate gaps

1. **P6 is a component benchmark, not an HTTP/admin-path run.** The driver calls
   the payout service directly; it does not exercise admin auth/permissions or
   the BullMQ scheduler. Owner/connected-account provisioning is a documented
   prerequisite (`prepare-payout-fixtures.mjs` verifies it rather than forging it).
2. **P2 fresh-overlay confirmation is an external orchestration step.** The
   matrix re-runs the boundary, records mixed outcomes and labels the variant,
   but it does not create a new cluster/overlay between repeats. Any report
   quoting a boundary must say this.
3. **P1 cgroup/node telemetry is untested on the live VM.** It is read-only and
   marks unreadable counters `-1`/`null`, but only a real collector run can
   confirm the cgroup layout of the current k3s host.
4. **P5 currently scripts the independent-cancellation case.** Duplicate
   cancellation/refund races, worker interruption and delayed/duplicate webhook
   schedules are supported by the simulator and verifiers but are not separate
   scripted cases yet. P5/P4/P6 have not been executed against the local stack;
   their correctness depends on MySQL/Redis/API/worker being available, and the
   verifiers/analyzers are unit-tested while the integration runs are not.
5. **P7 soak/spike/fault runs are not executed.** A two-minute run is still a
   mechanics check, not endurance evidence.
6. **No real Stripe test-mode request was sent in this slice.** The adapter seam
   and simulator are tested against the real Stripe SDK over HTTP, but the
   one-time low-volume test-mode check against Stripe remains a pre-report step.

## Next smallest useful actions

1. Start the local API, worker, MySQL/Redis and the provider simulator; run
   `prepare-financial-fixtures.mjs` with 3 bookings; run the refund suite with 3
   cancellations; resolve every failed check before increasing volume.
2. Create one fixture room with enough inventory and run a 10-hold burst through
   `run-hold-expiry.mjs`; confirm the worker scan limit and drain time.
3. Run the P2 shared ladder on one disposable overlay to validate the new
   confirmation path end to end; then repeat on a fresh overlay.
4. Provision one owner/connected account for a past-checkout financial fixture,
   run `prepare-payout-fixtures.mjs` and a 2-booking `run-payout.mjs`; then run
   the same payouts through the admin HTTP path.
