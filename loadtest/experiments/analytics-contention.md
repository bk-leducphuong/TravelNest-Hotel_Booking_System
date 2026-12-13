# Analytics contention: remediation and rerun protocol

The code changes bound analytics maintenance and prevent concurrent trending
cache misses from issuing identical aggregate queries. They do not prove that
shared MySQL can sustain 120 requests/s. Keep the earlier failures as evidence;
only a new measured run can establish the candidate image's performance.

## Changes to validate

- Retention deletes in time/key order, pauses between full batches, and stops
  after a batch-count or elapsed-time budget **per table**. An in-flight SQL
  statement is not cancelled by that elapsed-time budget. `moreMayRemain` means
  the run hit its budget before proving that the expired backlog was empty.
- Defaults: 1,000 rows/batch, 200 batches/table, 50 ms between batches, 30 s per
  table. The hourly schedule remains unchanged. At most 200,000 rows/table are
  attempted per pass; a large backlog can require multiple passes. Check that
  backlog ages decline at the intended traffic rate; do not hide retention debt.
- The API flushes ingestion every 1 s or 100 events by default, instead of every
  250 ms. This reduces tiny insert batches across replicas without dropping
  additional events during a successful flush. Buffering remains best-effort:
  an API crash can lose unflushed events, and a longer flush window increases
  that window. It does not impose a database throughput limit.
- Trending reads share one in-flight refresh per process/key and a 60 s Redis
  refresh lease across replicas. During a peer refresh they return the last
  cached list, or an empty list on a cold cache. The backup list lives for twice
  the configured fresh-cache TTL. Redis failure falls back to one refresh per
  process/key. A query lasting longer than the lease may overlap a later refresh.
- No separate analytics datastore or partition migration is included. If bounded
  work and refresh coalescing do not remove the stalls, use the diagnostic
  evidence to decide whether resource isolation or a query/storage change is needed.

## Freeze the environment

Use the isolated VM lab, not production. Apply lab configuration through the
existing lab/GitOps procedure. Pin **API and worker image digests** built from
this change; updating a ConfigMap alone does not update environment variables
inside already-running containers. Ensure both workloads have rolled out.

Keep API shape, DB CPU/memory/buffer pool/probes, pools, Redis, generator CPU
allocation, date windows and seeded data constant. Use the previously tested
5 s database probe tolerance to avoid conflating contention with the known
restart loop; changing resources is a separate experiment. Wait for reseeding,
migrations and prior queues to settle, then apply the same warm-up each time.

Capture a read-only observation before each run:

```bash
node loadtest/scripts/telemetry/observe-deployment.mjs --target local --kubernetes --require-ready --json
node loadtest/scripts/telemetry/observe-deployment.mjs --target local --kubernetes --require-ready --deployment worker --json
```

`lab/run-soak.sh` performs these checks automatically. It records API and worker
running image IDs and generator allocation. The manifest's `commit` is the
**harness checkout**. `deployment.revision` comes only from a `sha-<commit>` image
tag; digest-pinned or mutable-tag images have a null source revision when the
commit cannot be established. Kubernetes rollout counters are separate.

`environment.json` resolves numeric and boolean analytics settings from workload
specs and referenced ConfigMaps without reading Secrets. These are configuration
observations, not `exec` observations of process environment. Unknown settings
are listed explicitly; unspecified defaults must be interpreted against the
pinned source revision. Record any independent image-build provenance beside
the image digest. Avoid rollouts/configuration changes during a run.

## Diagnostic cells

Only change the declared analytics factors between cells; use the same image.
The controls are environment variables on the indicated workload, **not** shell
variables for the k6 process. Both default to enabled.

| Cell | API `ANALYTICS_INGESTION_ENABLED` | Worker `ANALYTICS_PURGE_ENABLED` | Purpose |
| --- | --- | --- | --- |
| A | false | false | Diagnostic read-only baseline; not final capacity evidence |
| B | true | false | Isolate ingestion interference |
| C | true | true | Normal operation, including a known eligible retention cohort |

Drain pre-existing ingestion jobs before cell A. Use equivalent starting
snapshots for comparisons; do not repeatedly reuse a snapshot whose expired
rows have already been deleted. For cell C, record old-row counts and run the
real retention processor during the measurement, with its new bounds. A purge
that deleted zero rows does not test retention interference.

Begin at a modest passing rate, then compare the problematic 120/s rate using
10-minute runs and repeated cells. These are diagnostic inputs, not promised
rates. Record per-endpoint latency/errors/drops, DB query durations and lock
waits, disk I/O, CPU throttling, API pool waits, ingestion queue deltas/age and
retention results. Capture both trend-cache refresh periods and retention work.
A latency win accompanied by an ever-growing ingestion queue is not success.

## Acceptance after diagnosis

Restore both controls to true. Find the candidate image's boundary, confirm
passing and next non-passing rates with three 10-minute executions each, and
run a two-hour soak at the proposed operating rate followed by a confirmation
repeat. Include normal ingestion, real retention work and all telemetry layers.
Use the existing zero-drop and endpoint criteria; do not relax thresholds to
make the candidate pass. Re-run relevant business verifiers under mixed load.

The comparison tool blocks different API/worker images and different observed
analytics settings unless `--override` is explicitly used. An override is useful
for displaying these diagnostic cells, but must not be presented as a controlled
scaling gain. Old runs without observed image identities carry a warning.
