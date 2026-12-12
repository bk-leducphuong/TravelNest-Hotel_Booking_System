# Bulk seed pipeline

The pipeline supports the [seed-data runners](../README.md). It builds rows,
serializes them to CSV, and loads them with `LOAD DATA LOCAL INFILE`, falling
back to batched inserts when local loading is unavailable.

| File                       | Responsibility                                                  |
| -------------------------- | --------------------------------------------------------------- |
| `index.js`                 | Table runners, parent requirements, and shared database context |
| `bulk.js`                  | Connections, streaming queries, bulk loading, index management  |
| `csv.js`                   | Streaming MySQL-compatible CSV serialization                    |
| `env.js`                   | Connection settings and the `.seed-tmp/` location               |
| `parent-index.js`          | Parent-ID manifests and bounded-memory ID sampling              |
| `generator-pool.js`        | Parallel CSV shard generation and cleanup                       |
| `generate-shard-worker.js` | Worker-thread entry point                                       |
| `faker.js`                 | Lazy Faker loading                                              |

Generators live beside their feature data, such as
`../catalog/hotels.gen.js` or `../booking/bookings.gen.js`. Each exports a
`COLUMNS` list and a `createRows(context)` iterable. Keep generators free of
per-row database calls; pass parent data through the context or manifests.

The top-level runner creates one writer/reader pair with `createFastContext()`.
It refreshes the required manifests, then calls `runFastTable()` for each step
in dependency order. `RUNNERS`, `REQUIRED_MANIFESTS`, `MANIFEST_SOURCES`, and
`CHILD_SOURCES` describe these relationships in `index.js`.

Post-processing stays with its feature: booked-room totals and pricing in
`../booking/`, helpful counts and rating summaries in `../review/`, and search
normalization/snapshots in `../catalog/`. Images use `../media/` and their own
upload runner.

Workers receive an absolute generator path plus a serializable context. They
write shards under `.seed-tmp/shards/`; the parent loads and cleans them up.
Do not commit scratch files or move the worker independently of its caller.
