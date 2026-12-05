# Analytics and Media — Post-Migration Diagrams

Target-state diagrams for the analytics and media modules after they are moved
back into the Node modular monolith and NATS is removed.

These diagrams describe the implemented post-migration state (analytics and
media in the Node modular monolith, NATS removed). The media views were refreshed
on 2026-12-05 for the unified upload pipeline; the dashed “Removed” node stays as
the design record for the retired Go services and NATS.

## Files

| File | View |
|---|---|
| [`architecture.mmd`](./architecture.mmd) | System architecture: clients, Node API + worker, MySQL, Redis, R2/MinIO, Keycloak, removed components |
| [`media-components.mmd`](./media-components.mmd) | Media module components: HTTP edges, four upload profiles, repositories, queues, workers, storage |
| [`analytics-components.mmd`](./analytics-components.mmd) | Analytics module components: reads, direct writes, mapper, purge job, cache |
| [`media-upload-sequence.mmd`](./media-upload-sequence.mmd) | Shared upload contract and the entity/attachment, join-photo and avatar worker branches |
| [`analytics-write-sequence.mmd`](./analytics-write-sequence.mmd) | Search and hotel-view writes without NATS |
| [`analytics-read-sequence.mmd`](./analytics-read-sequence.mmd) | Trending cache path and direct demand/user reads |

Rendered `.svg` and `.png` files sit next to each source.

## Key invariants

- **One codebase, two deployments.** The API and worker use the same
  `travelnest-api` image; the worker runs different BullMQ processors.
- **MySQL is the source of truth.** Analytics event rows and image metadata live
  in MySQL. Redis is a cache/queue/pub-sub layer, not the durable store.
- **No Go services.** Analytics and media are regular modules under
  `server/modules/`, with `index.js` public interfaces.
- **No NATS.** Analytics writes are direct `INSERT IGNORE`s after the response.
  Realtime notification and hold-expiry hints use Redis pub/sub.
- **One media pipeline, four profiles.** Every upload stores an object, inserts
  an `images` row with a `processing_profile`, and enqueues a BullMQ job:

  | Profile | Entry point | Queue | Output |
  |---|---|---|---|
  | `entity` | `POST /images/:entityType/:entityId` | `mediaImageProcess` | Original + `medium_webp` variant |
  | `attachment` | `POST /conversations/:id/attachments` | `mediaImageProcess` | Original + `medium_webp` variant |
  | `join_avif` | `POST /join/photos` | `mediaJoinPhotoProcess` | Final AVIF original |
  | `avatar_avif` | `PATCH /user/avatar` | `mediaAvatarProcess` | Stable `users/avatars/<userId>.avif` |

- **Media processing is asynchronous.** The API stores the original or a
  staging object and returns before conversion completes. Join photos return
  `processing` with the intended AVIF URLs. The avatar API is the exception: it
  polls until the worker activates the row, then identity writes
  `users.profile_picture_url` before returning 200.
- **Media retries are DB-driven.** A repeatable `mediaImageReconcile` job runs
  every 5 minutes and re-enqueues rows that have been `processing` for more than
  15 minutes across all four profiles, so a lost BullMQ job does not strand an
  image.
- **Analytics writes are best-effort.** The search and hotel-view responses do
  not await the insert. Insert failures are logged and do not fail the request.
- **Public contracts are unchanged.** `/images` returns object keys in `url`;
  clients prepend their media base URL. Avatar and join-photo responses return
  absolute public URLs. Chat attachments return object keys and presigned URLs.

## Reading the architecture diagram

- **Guest / Property Admin / Super Admin** enter through Cloudflare.
- **API** serves all HTTP: analytics reads, image upload/list/delete, avatars,
  join photos, chat attachments, and the rest of the application. It stores
  originals/staging objects, writes `processing` rows and enqueues media work.
- **Worker** runs three media workers (entity/attachment, join AVIF, avatar
  AVIF) plus the reconcile sweep, the analytics purge, notifications and payouts.
  It publishes realtime hints to Redis for the API's Socket.IO bridge.
- **MySQL** stores analytics rows, `images` (including `processing_profile`),
  `image_variants`, `message_attachments`, and core tables.
- **Redis** stores the trending cache, sessions, BullMQ queues, and pub/sub
  channels.
- **R2** stores originals, `medium_webp` variants and final AVIF objects in
  production; local dev uses MinIO.
- The dashed **Removed** node shows what this migration deletes: Go analytics,
  Go media, and NATS.

## Reading the media diagrams

- **`media-components.mmd`** shows the four HTTP entry points converging on the
  media services, the repository/storage seams, and the three media workers.
- **`media-upload-sequence.mmd`** shows the shared store → row → enqueue contract
  first, then the worker branch for each profile. Entity and attachment rows keep
  their original and gain a `medium_webp` variant; join and avatar rows are
  replaced by a real AVIF object and their staging original is removed.
- Attachment rows are owned by the media pipeline (`images`), while
  `message_attachments` remains the messaging source of truth.

## Rendering

The diagrams are Mermaid sources. Render every source with Mermaid CLI:

```bash
for source in *.mmd; do
  mmdc -i "$source" -o "${source%.mmd}.svg" -b white
  mmdc -i "$source" -o "${source%.mmd}.png" -b white -s 2
done
```

The checked-in `.svg`/`.png` files were generated with Mermaid CLI 12.x.

## Related

- Migration plan (local): `.local/migrate-analytics-media-to-node.md`
- Feature documentation: [`docs/features/media.md`](../../features/media.md)
- Table ownership: [`wiki/Table-Ownership.md`](../../../wiki/Table-Ownership.md)
- Architecture: [`docs/architecture/README.md`](../../architecture/README.md)
