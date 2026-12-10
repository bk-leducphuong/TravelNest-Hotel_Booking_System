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

Next:

- Re-run the soak on a settled database (fresh MySQL restart, no reseed) to
  separate the start-up tail from a genuine periodic trigger.
- Repeat with a **512 MiB** buffer pool — now evidence-driven, because the
  working set exceeds the pool.
- Run a 120/s two-hour soak to establish a passing endurance baseline while the
  160/s boundary is investigated.
