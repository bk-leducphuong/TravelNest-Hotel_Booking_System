# P7 endurance soak — C at 160/s for two hours

**Date** 2026-12-10 · **Run** `p7-soak-C-2h` · **Lab** KVM/k3s VM, not production

## Question

Can the best-confirmed shape (C: two API pods × 1 CPU, ten-connection pool
each) sustain **160 req/s for two hours** without latency drift, dropped
iterations or resource growth?

## Environment

| Field | Value |
| --- | --- |
| API | `docker.io/leducphuong/travelnest-api@sha256:81b84b…` (deployed image, `a6f81f9c`) |
| Shape | 2 replicas × 1 CPU, 1 GiB, pool 10 each |
| MySQL | 1 CPU / 3 GiB, **128 MiB** buffer pool, 1 s probes |
| Telemetry | per-pod `/metrics` + MySQL status every 5 s inside the guest |
| Generator | k6 on host E-cores, 160/s constant arrival, 2 h |
| Window | 2026-12-10 03:30 → 05:30 UTC |

The database is larger than the lab buffer pool: `room_inventory` 184 MB,
`bookings` 166 MB, analytics logs 156 MB, 128 MiB pool.

## Result — performance FAIL

| Metric | Value |
| --- | ---: |
| Iterations completed | 1,060,737 (expected 1,153,219) |
| Achieved throughput | **147.2/s** of 160/s |
| Dropped iterations | **91,265 (8.6%)** |
| Failed checks | **0** |
| search-hotels p95 / p99 | 5,606 / 9,278 ms |
| hotel-detail p95 | 3,763 ms |
| hotel-rooms p95 | **12,144 ms** |
| room-availability p95 | 5,529 ms |
| trending p95 | 336 ms |

Thresholds crossed: `dropped_iterations`, and the latency thresholds for
search-hotels, hotel-detail, hotel-rooms and room-availability. Every request
that completed was correct; the failure is latency and dropped offered load, not
errors.

## It was episodic, not a leak

Per-5-minute server p95 from the 5 s samples:

```
+   0s 10000 ms   + 300s 10000 ms   + 600s  9978 ms   + 900s  9991 ms
+1200s  9573 ms   +1500s  9642 ms   +1800s  8892 ms   +2100s  9230 ms
+2400s  1958 ms   +2700s    97 ms   +3000s    93 ms   +3300s    98 ms
+3600s    98 ms   +3900s   123 ms   +4200s   111 ms   +4500s   123 ms
+4800s   147 ms   +5100s   120 ms   +5400s  1264 ms   +5700s   190 ms
+6000s  9123 ms   +6300s 10000 ms   +6600s 10000 ms   +6900s 10000 ms
```

There is a **healthy 50-minute plateau** (45–90 min) at 93–147 ms p95 and
~156 req/s. The run then collapses for the last 20 minutes. The start was also
collapsed for ~40 minutes. So 160/s is achievable in this shape, but the system
is bistable: a perturbation tips it into a queueing state that persists.

Supporting telemetry:

| Signal | Healthy period | Collapsed periods |
| --- | ---: | ---: |
| API CPU total | ~1.7 / 2 cores | similar |
| Event-loop p99 max | < 150 ms | up to **588 ms** |
| Pool waiters (max) | 20–50 | **826–955** |
| MySQL qps | ~830 | ~830 |
| MySQL threads max | ≤15 | ≤15 |
| MySQL slow queries / lock waits | 0 / 0 | 0 / 0 |
| MySQL buffer-pool hit | 100% | 100% |
| MySQL restarts | 0 | 0 |
| API RSS max | 270–282 MB | 265–278 MB (flat) |

Memory is flat across the whole run, so this is not a leak. The pool is pegged at
10/10 in both states; only the waiting queue distinguishes them.

## What might trigger the flips

Not conclusively identified. Ruled out:

- Worker notification load: zero deliveries in the window; only expiry jobs,
  each processing 0 rows.
- MySQL restarts, slow queries, lock waits: none.
- Memory growth: none.

Remaining candidates, in order:

1. **Buffer-pool pressure.** The hot read set competes with a database several
   times larger than the 128 MiB pool; a background scan (analytics purge,
   stats refresh) can evict it and stall reads long enough to fill the VU pool.
2. **A self-sustaining VU queue.** Once p95 crosses a few seconds at 160/s, k6's
   640-VU pool cannot recover until the backlog drains, which can take tens of
   minutes.
3. The soak started shortly after a 300k-row analytics reseed and schema
   migrations, so the first collapse may include that write/flush tail.

## Verdict and next steps

- **Performance: FAIL.** 160/s is not reliably sustainable for two hours on this
  lab, despite passing three 10-minute runs and a 50-minute continuous plateau.
- Correctness: no failed checks; not a correctness result.
- Environment/evidence are inconclusive because the run's telemetry was
  summarized separately rather than attached, and worker/node layers are absent.

## Tuning does not remove the flip

Three two-hour soaks, same shape and workload, different MySQL settings:

| MySQL | Achieved | Dropped | Pattern over the two hours |
| --- | ---: | ---: | --- |
| 128 MiB / 1 CPU | 147.2/s | 8.6% | collapse 0–40 min → healthy 45–90 → collapse |
| 512 MiB / 1 CPU | 138.4/s | 13.4% | collapsed for the whole run |
| 512 MiB / 2 CPU | 143.3/s | 10.4% | collapsed 0–95 min → healthy last 20 |

The 512 MiB pool removed disk reads (3 reads in the 10-minute sanity, 0 in the
settled one) and 2 CPU lifted MySQL to ~903 qps with 7 threads, but neither
removed the bistable collapse. A 10-minute check at 2 CPU sustained 160.0/s with
zero drops; the two-hour run still failed.

Per-route p95 during a collapsed 10-minute bucket (2 CPU soak) versus the
healthy last 20 minutes:

| Route | Collapsed | Healthy |
| --- | ---: | ---: |
| hotel-rooms | **10,000 ms** | 173 ms |
| search-hotels | 4,879 ms | 135 ms |
| room-availability | 4,871 ms | 79 ms |
| hotel-detail | 4,232 ms | 84 ms |
| trending | 5 ms | 5 ms |

Every read endpoint participates; `hotel-rooms` is simply the worst. This is a
global queue state, not one endpoint's slow query: once the tail fills k6's VU
pool at 160/s, the offered rate cannot recover on its own, and the run can stay
collapsed for tens of minutes. No leak (RSS flat at 269–280 MB), no MySQL
restart, no slow-query or lock-wait evidence.

**Conclusion: 160/s is not a sustainable two-hour rate on this lab.** The
10-minute confirmations and even a 50-minute plateau are real, but the system can
flip into a persistent queue state. Tuning shifts when it flips, not whether.

## 120/s is the sustainable endurance rate

Same shape, deployed-like MySQL (1 CPU, 128 MiB), two hours at 120/s:

| Metric | Value |
| --- | ---: |
| Iterations | 861,240 |
| Achieved throughput | **119.58/s** of 120 |
| Dropped iterations | **2,762 (0.32%)** |
| Failed checks | 0.11% |
| search-hotels p95 | **74 ms** |
| hotel-detail / rooms / availability p95 | 73 / 74 / 38 ms |
| trending p95 | 7 ms |
| MySQL qps / threads | 675 / 8 |
| MySQL slow queries / restarts | 0 / 0 |
| API RSS | 225–266 MB, flat |

Per-5-minute server p95: **47 ms for the first 100 minutes**, one 5-minute
episode at 5,116 ms around minute 105, then 492 ms and back to 92 ms for the
final 15 minutes. Dropped iterations were 0.32% of the run, and **every latency
threshold passed**; the only crossed threshold is the strict
`dropped_iterations < 1` rule.

So the flip exists at 120/s too, but it is a short transient that the queue
recovers from. At 160/s the same kind of event produces a collapse that persists
for tens of minutes.

## Endurance conclusion

| Rate | 10-minute result | 2-hour result |
| ---: | --- | --- |
| 120/s | pass | **119.58/s, p95 74 ms, one 5-minute transient, 0.32% dropped** |
| 160/s | pass (3/3) | fails in every tuning: 138–147/s, 8.6–13.4% dropped, p95 5–7 s |

**For this workload and topology, 120/s is the sustainable rate and 160/s is a
short-window peak, not an endurance rate.** The instability is a global queue
state triggered by something that also fires at 120/s; the difference is whether
the backlog drains. Reducing the rate is the effective mitigation. Tuning the
buffer pool or MySQL CPU moves the timing but does not remove the trigger.

## The analytics fix alone is not enough

A repeat 120/s soak on the rebuilt image (queue-batched analytics, MySQL
1 CPU / 128 MiB) failed much harder than the deployed image:

| Metric | First 120/s soak (deployed image) | Repeat (batched analytics) |
| --- | ---: | ---: |
| Achieved | 119.58/s | **84.12/s** |
| Dropped | 0.32% | **29.9%** |
| Failed checks | 0.11% | 8.7% |
| MySQL restarts | 0 | **7** |

Kubernetes events show the cause: `Container mysql failed liveness probe, will
be restarted`, repeatedly, with `mysqladmin ping ... timed out after 1s`. The
analytics writes no longer run on the API pool, but they still hit MySQL: about
66 rows/s at 120/s, against a 128 MiB buffer pool. Under that sustained write
load the 1-second liveness probe times out, Kubernetes kills MySQL, and each
restart produces a multi-minute stall.

So the queue fix restores the request-path capacity (the 120/s sanity passed),
but the database still needs headroom and probe tolerance for sustained runs.

### Mitigation result — no restarts, still unstable

Same 120/s soak with **512 MiB pool, 2 CPU and 5 s probes**:

| Metric | 128 MiB / 1 CPU / 1 s | 512 MiB / 2 CPU / 5 s |
| --- | ---: | ---: |
| Achieved | 84.12/s | 96.23/s |
| Dropped | 29.9% | 24.7% |
| Failed checks | 8.7% | 3.2% |
| MySQL restarts | **7** | **0** |
| MySQL slow queries | n/a (metrics gaps) | **590** |
| Server p95 | oscillating | 49 ms ↔ 9 s, oscillating |

The probe change eliminated the restart loop. It did not eliminate the stalls:
the run alternates between healthy 5-minute buckets (~50 ms) and 5–9 s
collapses, and MySQL now records **590 slow queries** — absent in the runs that
did not write analytics rows.

That points at the remaining architectural issue: the read path and the
analytics writes/retention share one MySQL instance. Batching moved the writes
off the API pool, but the worker's inserts and the hourly purge still contend
with search queries inside MySQL.

**Recommendation:** isolate analytics storage from the booking read database
(separate schema/instance), or change retention to partition-drop instead of
batched `DELETE`, before quoting a sustained 120/s. Keep the 5 s probe timeout
regardless: it prevents a transient stall from becoming a restart loop.

Next:

- Trace the minute-105 transient (request tracing / MySQL general log around the
  event) if the trigger needs to be removed rather than avoided.
- Repeat the 120/s soak once to confirm the transient is not a one-off before
  quoting 120/s as a guarantee.
