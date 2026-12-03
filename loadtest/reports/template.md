# <Question>

**Date** YYYY-MM-DD · **Author** who ran it · **Commit** `<sha>` (dirty: yes/no)

## Question and hypothesis

What was asked, and what was expected to happen. One or two sentences.

## Environment

| Field            | Value                                              |
| ---------------- | -------------------------------------------------- |
| Target           | `local` / `staging` / `prod`, sanitized base URL   |
| Deployment       | observed replicas, CPU/memory limits, revision     |
| Generator        | location, vCPU, RAM (`manifest.json` → `generator`)|
| Dataset          | `fixed` / `diverse`, cities, stay windows, seed    |
| Cache policy     | warm / cold / unknown                              |
| k6 image         | `grafana/k6:2.4.0`                                 |
| Run IDs          | `…`, `…`                                           |

## Workload and load shape

Profile, mix (30/25/20/20/5 unless stated), rate or VUs, duration, repetitions.
`manifest.json` → `load`, `workload`.

## Results

| Run | Rate | Requests | Throughput | Failed | p95 search | Verdict |
| --- | ---- | -------- | ---------- | ------ | ---------- | ------- |
|     |      |          |            |        |            |         |

Per-endpoint sample counts, p50/p95/p99, dropped iterations, and any business
outcomes. Paste the `compare-results.mjs` table rather than retyping numbers.

## Capacity

- Last passing rate: `<n>/s` (run `…`)
- First failing rate: `<n>/s` (run `…`)
- Repetitions at the boundary: pass/fail counts, spread
- Or: no failing rate reached — this is a **lower bound**, not a maximum.

## Server-side evidence

Time-aligned Grafana links or saved queries for the exact run window: HTTP
latency/errors, MySQL duration, connection pool used/idle/waiting/max, Redis
duration, event loop lag, pod restarts, queue depth.

## Correctness (write experiments only)

Invariants checked, query used, rows examined, result. Zero violations expected.

## Bottleneck hypothesis

What limited the run, the evidence for it, and the alternatives not yet excluded.

## Limitations

Cache locality, dataset size, shared host contention, third-party dependencies,
sparse samples, missing telemetry, generator limits.

## Next experiment

The smallest change that would distinguish the remaining explanations.
