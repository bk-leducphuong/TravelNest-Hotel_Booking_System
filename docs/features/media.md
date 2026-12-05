# Media

The media module (`server/modules/media`) owns image uploads, image metadata,
avatars, join photos and chat-attachment storage, including the `images` /
`image_variants` repositories.
Catalog reads city images through the media module's public interface. Originals
and variants live in MinIO/S3 (Cloudflare R2 in production).

## One pipeline, four profiles

Every upload goes through the media module, is stored via `media.storage`, gets
an `images` row with a `processing_profile`, and is handled by a BullMQ media
worker. The profile selects the output:

| Upload | Profile | Worker output |
|---|---|---|
| `POST /images/:entityType/:entityId` | `entity` | original + `medium_webp` variant |
| `POST /join/photos` | `join_avif` | final AVIF original |
| `PATCH /user/avatar` | `avatar_avif` | final AVIF at `users/avatars/<userId>.avif`; API waits, then identity updates the user |
| `POST /conversations/:id/attachments` | `attachment` | original + `medium_webp` chat variant |

A DB-driven reconcile sweep re-enqueues any of these profiles stuck in
`processing`.

## Upload flow

```text
POST /api/v1/images/:entityType/:entityId
  -> validate entity type (hotel/room/review/user_avatar/city/country)
  -> sharp inspect (jpeg/png/webp/gif/avif, 50 MP guard)
  -> upload original to S3/MinIO
  -> insert images row status=processing, processing_profile=entity (width/height, is_primary)
  -> enqueue BullMQ mediaImageProcess { imageId }
  -> 201 UploadImageResult (status: processing)

worker:
  -> download original, sharp resize inside 800x800, WebP q80
  -> upload <baseKey>_medium.webp
  -> insert medium_webp variant if missing
  -> mark image active (+ dimensions, has_thumbnail/has_compressed)
```

`mediaImageReconcile` runs every 5 minutes and re-enqueues rows in any media
profile that have been `processing` for more than 15 minutes, so MySQL is the
source of truth and a failed enqueue cannot strand an image. The normal process
worker uses concurrency 2; join-photo and avatar AVIF conversion each have their
own queue with concurrency 1. All are rate-limited so they do not starve
notification/payout jobs.

## Variants

The `entity` and `attachment` profiles generate only `medium_webp` (800 px max,
WebP quality 80), matching the seeder and current frontend usage. Join photos and
avatars are converted to full AVIF objects instead; more display variants are a
follow-up.

`GET /api/v1/images/:entityType/:entityId` keeps the previous shape:

```json
{
  "id": "...",
  "url": "hotel/<id>/<imageId>.jpg",
  "variants": {
    "medium_webp": { "url": "hotel/<id>/<imageId>_medium.webp", "width": 800, "height": 600, "fileSize": 12345 }
  }
}
```

`url` is an object key; clients prepend `VITE_MINIO_URL` / `NUXT_PUBLIC_MEDIA_BASE`.

## Chat attachments

`POST /api/v1/conversations/:id/attachments` also goes through this pipeline:
the media module stores the original under
`messaging/<conversationId>/<senderUserId>/`, creates a `processing` image row
with profile `attachment`, and enqueues `mediaImageProcess`. The messaging
module keeps its own `message_attachments` rows and presigns the original for
display; the worker adds a `medium_webp` variant. Messaging no longer talks to
MinIO or sharp directly.

## Avatars and join photos

- `PATCH /api/v1/user/avatar`: the API stores a staging original and creates an
  `avatar_avif` image row; the worker writes real AVIF to the stable key
  `users/avatars/<userId>.avif`. The API waits for activation, then identity
  updates `users.profile_picture_url`.
- `POST /api/v1/join/photos`: accepts up to **10 files / 120 MB total**. The API
  stores originals and creates `processing` rows; the worker converts each to
  real AVIF (`hotels/<hotelId>/rooms/<roomId>/<uuid>.avif`) and activates it.
  The response returns the intended AVIF URLs with `status: "processing"`.
  Uploaded originals are removed after conversion; failures are retried by the
  reconcile sweep.

Public URLs use `PUBLIC_OBJECT_BASE_URL`; when it is unset the API falls back to
24h presigned URLs.

## Error codes

`IMAGE_NOT_FOUND`, `IMAGE_ALREADY_DELETED`, `IMAGE_NOT_BELONGS_TO_ENTITY`,
`INVALID_IMAGE_STATUS`, `INVALID_ENTITY_TYPE`, `UPLOAD_FAILED`,
`METADATA_CREATE_FAILED`, `IMAGE_PROCESSING_FAILED`.

Avatar processing adds `MEDIA_ASSET_NOT_FOUND`, `MEDIA_ASSET_DELETED`,
`MEDIA_PROCESSING_TIMEOUT` and `UPLOAD_QUEUE_UNAVAILABLE`. Chat attachments add
the `ATTACHMENT_*` codes (`REQUIRED`, `INVALID`, `TOO_LARGE`,
`TYPE_UNSUPPORTED`, `NOT_FOUND`, `DUPLICATE`).

## Backfill (legacy Go data)

The retired Go media service wrote JPEG/PNG bytes into `.avif` keys and placed
original bytes in `medium_webp` variants. All scripts are dry-run by default:

```bash
yarn media:reprocess-variants      # enqueue images whose variant bytes look like placeholders
yarn media:repair-avatars          # re-encode non-AVIF avatar objects
yarn media:repair-room-photos      # re-encode non-AVIF room photos
```

Pass `--apply` to write. `media:reprocess-variants --all` reprocesses every
active image.

## Configuration

| Variable | Purpose |
| --- | --- |
| `MINIO_ENDPOINT`, `MINIO_PORT`, `MINIO_USE_SSL`, `MINIO_REGION` | S3/MinIO connection |
| `MINIO_ACCESS_KEY`, `MINIO_SECRET_KEY`, `MINIO_BUCKET` | Credentials and bucket |
| `MINIO_PUBLIC_ENDPOINT` / `MINIO_PUBLIC_PORT` / `MINIO_PUBLIC_USE_SSL` | Presign host when it differs from the internal one |
| `PUBLIC_OBJECT_BASE_URL` | Public object base (R2 custom domain), no bucket suffix |
