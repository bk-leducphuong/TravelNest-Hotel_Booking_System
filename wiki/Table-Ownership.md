# Table Ownership

Every MySQL table has exactly **one owning module** that may write to it. Other
modules read it through the owner's public interface (`<module>/index.js`) or a
read projection. Analytics and media moved back into Node, so the two Go DB
accounts are retired.

## Current ownership

| Tables | Owner | Notes |
|---|---|---|
| `users`, `auth_accounts`, `roles`, `permissions`, `user_roles`, `role_permissions`, `hotels`, `hotel_users`, `rooms`, `room_inventory`, `amenities`, `hotel_amenities`, `room_amenities`, `hotel_policies`, `hotel_cancellation_rules`, `nearby_places`, `cities`, `countries`, `destinations`, `hotel_search_snapshots` | **Node (catalog + identity)** | `modules/catalog`, `modules/identity` |
| `bookings`, `booking_rooms`, `holds`, `hold_rooms` | **Node (booking)** | `modules/booking` |
| `transactions`, `payments`, `invoices`, `refunds`, `ledger_accounts`, `ledger_entries`, `payouts`, `payout_items`, `connected_payment_accounts`, `idempotency_keys`, `webhook_event_logs` | **Node (payment)** | `modules/payment` |
| `reviews`, `review_replies`, `review_media`, `review_helpful_votes`, `hotel_rating_summaries` | **Node (review module)** | `modules/review` |
| `audit_logs` | **Node (platform)** | `platform/audit` |
| `images`, `image_variants` | **Node (media)** | `modules/media`; originals/variants in MinIO/S3 |
| `notifications`, `notification_*` | **Node (notification module)** | `modules/notification` |
| `analytics_search_logs`, `analytics_hotel_view_events` | **Node (analytics)** | `modules/analytics`; direct inserts + Redis trending cache |
| `saved_hotels`, `viewed_hotels` | **Node (core)** | |

## Retired shared writes

The former Go `media` and `analytics` services no longer exist. Their tables are
now written by the Node media/analytics modules with the main application DB
account:

| Former service | Tables | Now |
|---|---|---|
| media (Go) | `images`, `image_variants`, `users`, `rooms` | Node media module owns images/variants; identity updates `users.profile_picture_url` |
| analytics (Go) | `analytics_search_logs`, `analytics_hotel_view_events` | Node analytics module inserts directly (`INSERT IGNORE`) and purges in the worker |

## Least-privilege accounts

There are no extracted-service accounts. The Node API and worker use the main
application user, which owns these tables directly. `deploy/k8s/infra/mysql/app-users.sql`
documents how to drop the retired `travelnest_media` / `travelnest_analytics`
users on existing clusters after the migration soak.

## Rules for new tables

- A table is owned by exactly one bounded context (module).
- Only the owner runs migrations for it (`server/infra/database/migrations`).
- Cross-context access goes through the owner's public interface
  (`<module>/index.js`) or domain events — never a direct query into another
  owner's tables.
- A module that only reads another owner's table gets a documented read-only
  projection; reads are not a substitute for an API contract.
