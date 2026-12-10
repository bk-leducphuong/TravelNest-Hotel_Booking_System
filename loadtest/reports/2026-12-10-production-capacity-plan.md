# Production capacity plan — requires explicit approval

**Status** proposed · **Date** 2026-12-10 · **Environment** production (`api.trestay.com`)

This plan turns the lab results into a production measurement. It is **not
approved** and must not run until every item in the approval checklist is
signed off. Nothing here changes production by itself.

## What the lab established

| Shape | Confirmed stable | Short-window peak | Two-hour endurance |
| --- | ---: | ---: | --- |
| A 1 × 1 CPU | 90/s | 120/s fails | — |
| B 1 × 2 CPU | 140/s | 160/s fails | — |
| C 2 × 1 CPU | 160/s (10 min) | 180/s mixed, 200/s fails | **120/s sustainable** (one 5-min transient) |
| D 4 × 1 CPU | 120/s | 160/s mixed | — |

Shared 1-CPU MySQL is the binding resource at 160/s; 2 CPU removed the D
collapse. Master has a separate regression (synchronous analytics inserts,
fixed in `4c1d3870`; the rebuilt image with batching matches the deployed
image at 120/s).

**Endurance caveat.** With analytics ingestion moved to a queue, the request
path returns to 120/s, but the analytics writes still destabilise MySQL when
they share the instance with the read path:

- 128 MiB / 1 CPU / 1 s probes: **7 MySQL restarts** in two hours (liveness
  probe timeouts), 84/s achieved, 30% dropped.
- 512 MiB / 2 CPU / 5 s probes: **0 restarts**, but **590 slow queries** and a
  p95 oscillating between 49 ms and 9 s; 96/s achieved, 25% dropped.

So sustained capacity above roughly 100/s is **unproven** until analytics
storage is isolated from the booking database (separate schema/instance) or
retention moves from batched `DELETE` to partition-drop.

Do **not** treat these as production numbers: the lab is one host with 6
P-cores shared by MySQL, Redis, NATS and ingress.

## Preconditions (blocking)

- [ ] Written approval from the owner for a production load window.
- [ ] Announced window and blast-radius note; prod is live even without real
      users.
- [ ] Production image digest frozen and recorded. No deploy during the run.
- [ ] MySQL backup/snapshot taken; rollback procedure verified.
- [ ] Load-test artefacts retained outside the cluster (`loadtest/results/<id>`).
- [ ] `BYPASS_TOKEN` configured for the API so the rate limiter does not decide
      the result, and the token stored only in the gitignored env file.
- [ ] **Analytics writes do not share the booking MySQL instance**, or the
      expected sustained rate is reduced accordingly.
- [ ] MySQL liveness/readiness probe timeout is **5 s** (the 1 s default caused
      a restart loop in the lab under sustained load).
- [ ] Grafana Cloud / CloudWatch dashboards open (API 5xx, p95, MySQL CPU,
      connections, restarts, slow queries).
- [ ] Abort criteria agreed: any 5xx rate > 1 %, p95 > 2 s on search, a MySQL
      restart, or slow-query growth stops the run immediately.

## Phase 1 — baseline, read-only, current shape

1. Record the live deployment (`DEPLOYMENT_JSON`), image digest, replicas,
   limits, probes, MySQL settings and connection count.
2. Run 10 minutes at **20/s**, then **40/s**, then **60/s**; stop if any
   threshold fails.
3. This is a safety check, not a capacity claim.

## Phase 2 — discovery ladder

Shared rates **90 / 120 / 160**, 10 minutes each, stop at the first non-passing
rate. Do not exceed 160/s in this phase.

## Phase 3 — boundary confirmation

Three total 10-minute executions at the last passing rate and the first
non-passing rate, interleaved (`candidateRepeats: 3`). Record mixed outcomes as
mixed; the sweep execution counts as one of the three.

## Phase 4 — scaling variants (each requires its own approval)

Apply through Argo CD only, one variant at a time, with the same rate ladder
around the boundary:

| Variant | Replicas × CPU | Expected impact |
| --- | --- | --- |
| C | 2 × 1 | one extra pod; Socket.IO split across pods; 20 DB connections |
| D | 4 × 1 | three extra pods; 40 DB connections; all four cores claimed |

After each variant: verify readiness and **baseline latency at 20/s** before
resuming; a green readiness probe is not recovery.

## Phase 5 — MySQL

Only if Phase 3 or 4 shows the database binding (threads/queue growing while API
CPU has headroom):

1. Probe tolerance first (timeout 1 s → 5 s), fixed CPU and buffer pool.
2. Then MySQL CPU 1 → 2, keeping the buffer pool fixed.
3. Re-test the boundary rates; do not mix results from different MySQL settings.

## Expected shape of the result

Either a measured boundary with three-run confirmation and a stated bottleneck,
or an explicit lower bound if the ladder ends before failure. A single passing
run is not capacity, and a mixed result is reported as mixed.

## Rollback

- Revert the variant commit; let Argo sync.
- If a probe-triggered restart loop appears, revert the probe/CPU change first,
  then confirm MySQL readiness and baseline latency before any further load.

## Approval block

| Field | Value |
| --- | --- |
| Approved by | _pending_ |
| Window | _pending_ |
| Max rate approved | _pending_ |
| Variants approved | _pending_ |
| Abort owner | _pending_ |
