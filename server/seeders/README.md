# Seed data

Start with `index.js` for the complete dataset or `images.js` for image uploads.
Run package commands from the repository root:

```bash
yarn workspace @travelnest/server seed:all:quick
yarn workspace @travelnest/server seed:all:finance
yarn workspace @travelnest/server seed:images --help
```

`seed:all` uses Sequelize for reference data and bulk loading for large tables.
It runs the steps in dependency order and refreshes the inventory, ratings, and
search projections afterward. Existing `seed:*` and `analytics:seed:*` command
names are unchanged. Use these custom runners for seeding; `migrate:*` commands
are for schema migrations.

| Location        | Data or responsibility                                                         |
| --------------- | ------------------------------------------------------------------------------ |
| `identity/`     | Users, permissions, hotel staff, catalog owners, saved hotels                  |
| `catalog/`      | Locations, hotels, rooms, amenities, policies, nearby places, search snapshots |
| `inventory/`    | Daily room inventory                                                           |
| `booking/`      | Bookings, booking rooms, pricing, booked-room totals                           |
| `payment/`      | Transactions, payments, invoices; enabled by `--with-finance`                  |
| `review/`       | Reviews, replies, media, helpful votes, rating summaries                       |
| `notification/` | Notification data                                                              |
| `promotion/`    | Demo promotions                                                                |
| `analytics/`    | Search and hotel-view events                                                   |
| `media/`        | Image generation/upload support and city images; fixtures in `media/assets/`   |
| `media/assets/` | Nested photo albums (`hotels/<album>/`, `rooms/<type>-<n>/`); see `CREDITS.md` |
| `pipeline/`     | CSV, database bulk loading, manifests, worker threads, table runners           |
| `legacy/`       | Alternate all-data and image runners retained for existing commands            |

A `*.seed.js` file is a standalone database seeder. A `*.gen.js` file builds rows
for bulk loading. Keep both beside their feature's other seeding code. Helpers
used by one feature stay there; shared bulk-loading mechanics belong in
[`pipeline/`](pipeline/README.md).

Common options for `seed:all` include `--quick`, `--with-finance`,
`--skip-images`, `--skip-analytics`, `--skip-keycloak`, and `--keep-indexes`.
Use `--help` for the full list. `--clear` clears tables before writing them, and
`demo:reset` clears application data and seed media before rebuilding the demo.

The image runner uploads directly to object storage and writes image metadata.
Use `node seeders/images.js --resume` after an interrupted run to keep entities
that already have active images and resume only the missing ones. `seed:images:legacy`
retains the older API/worker path; `seed:all:legacy` retains the older
orchestration. New work should use the default runners.

Scratch manifests and CSV shards live in the gitignored `.seed-tmp/` directory.
Fixture files live in `media/assets/` and are separate from runtime uploads.
