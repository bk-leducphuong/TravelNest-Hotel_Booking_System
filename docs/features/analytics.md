# Analytics

The analytics module (`server/modules/analytics`) owns trend reads, search/view
ingestion, funnel metrics and retention. Everything runs in the Node API and
BullMQ worker; there is no analytics service or NATS.

## Reads

`application/analytics.service.js` reads MySQL and keeps the trending widgets
cache-backed. It reuses the Go service's Redis keys and TTLs:

```text
analytics:trending:hotels:limit=<n>:days=<n>        TTL 2m
analytics:trending:destinations:limit=<n>:days=<n>  TTL 5m
```

Tune with `ANALYTICS_TRENDING_HOTELS_TTL_MS` and
`ANALYTICS_TRENDING_DESTINATIONS_TTL_MS`. Trending failures return a cached or
empty list (best-effort widget); demand and per-user reads propagate through the
Express error middleware.

Endpoints (unchanged):

- `GET /api/v1/search/hotels/trending` — trending hotels, enriched by catalog.
- `GET /api/v1/search/destinations/trending` — trending destinations.
- `GET /api/v1/analytics/search/demand` — upcoming check-in demand.
- `GET /api/v1/analytics/users/me/search-summary` — user aggregate.
- `GET /api/v1/analytics/users/me/searches` — recent searches.

SQL is a direct port of the Go queries: UTC day boundaries, `is_deleted = 0`,
limits clamped, `COUNT`/`AVG` parsed to numbers. User search dates serialize as
ISO timestamps (DATEONLY values become UTC midnight).

## Writes

Search and hotel-view events are written directly after the response:

- Search: `INSERT IGNORE INTO analytics_search_logs` via
  `recordSearchLog` (search module calls the analytics public interface).
- View: Redis dedup window, then `INSERT IGNORE INTO
  analytics_hotel_view_events`.
- `INSERT IGNORE` on the primary event id keeps retries/replays idempotent.
- Errors are logged and swallowed; telemetry never fails the request.

Location permission and directions-click events have no consumer table. The
endpoints still return 202 and emit a structured log plus the Prometheus
counters `analytics_location_events_total` and
`analytics_directions_clicks_total`.

## Retention

`analyticsPurge` runs hourly in the worker:

- `analytics_search_logs` older than `ANALYTICS_SEARCH_RETENTION_DAYS` (730).
- `analytics_hotel_view_events` older than `ANALYTICS_VIEW_RETENTION_DAYS` (90).
- Deletes in batches of `ANALYTICS_PURGE_BATCH_SIZE` (5000) until caught up.

## Tables

`analytics_search_logs` and `analytics_hotel_view_events`; see
`wiki/Database-Schema.md`. Seeded in development with
`yarn workspace @travelnest/server analytics:seed:search_logs` and
`analytics:seed:hotel_views`.
