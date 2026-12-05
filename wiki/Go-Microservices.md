# Go Microservices (retired)

TravelNest no longer runs Go services. This page is kept as a historical note
for the migration.

## What existed

- `services/analytics` — read analytics tables and consumed NATS events for
  search logs and hotel views.
- `services/media` — proxied image uploads and wrote `images` /
  `image_variants`; image "processing" was placeholder bytes.
- `services/notification` — already removed earlier in favour of the Node
  notification module.

## Why they were removed

- Analytics became direct MySQL reads/writes plus a Redis trending cache and a
  BullMQ retention purge.
- Media became a Node module: originals upload to MinIO/S3, `sharp` builds the
  `medium_webp` variant in the existing worker, and avatars/join photos are real
  AVIF.
- NATS was the only remaining cross-process bus; realtime socket hints now use
  Redis pub/sub, so the StatefulSet, PVC, streams, consumers and npm package
  were removed.

## Where the work lives now

- `server/modules/analytics` — reads, direct inserts, location/directions
  metrics, retention worker.
- `server/modules/media` — uploads, variant processing, avatars, join photos.
- `server/modules/notification` — inbox + delivery outbox.
- `server/platform/events` — in-process bus and the Redis pub/sub transport.

The former `yarn dev:analytics` / `dev:media` / `build:*` scripts and the Go CI
workflows, Kubernetes overlays, images and DB accounts are gone. If a context
ever needs an independent runtime, extract along the module seams documented in
`docs/architecture/README.md`.
