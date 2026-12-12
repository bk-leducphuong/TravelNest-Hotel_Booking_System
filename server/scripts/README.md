# Maintenance scripts

Run package commands from the repository root with
`yarn workspace @travelnest/server <command>`.

| Location        | Purpose                                                                             | Package commands                                                                 |
| --------------- | ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `checks/`       | Architecture boundaries, size baseline, schema drift                                | `arch:check`, `arch:baseline`, `schema:check`                                    |
| `database/`     | Clear data, dump schema, clean duplicate indexes, recompute statistics              | `db:clear`, `seed:clear`, `db:schema:dump`, `stats:recompute`                    |
| `infra/`        | Native MySQL, Redis, and object-storage CLI connections                             | Root `make infra-*` helpers                                                      |
| `keycloak/`     | Account audits, migration, verification, provider configuration                     | `keycloak:*`                                                                     |
| `media/`        | Repair/reprocess images, snapshot image backfill, fixture conversion, bucket access | `media:*`, `seed:snapshot-images`                                                |
| `messaging/`    | Backfill booking conversations                                                      | `messaging:backfill`                                                             |
| `notification/` | Replay notification deliveries                                                      | `notification:replay`                                                            |
| `smoke.js`      | HTTP discovery/auth/booking smoke checks                                            | Run from `server/` with `node scripts/smoke.js --base-url=http://localhost:3000` |

Keep a command beside related tasks. Put helpers used by several commands in
that task's folder; Keycloak's shared CLI support lives in `keycloak/lib/`.
Seed-data creation belongs in [seeders](../seeders/README.md).

`db:clear` deletes application records. `seed:clear` also removes objects under
the configured seed-image prefixes. `schema:check` creates and drops temporary
databases on the configured MySQL server. Check the selected environment before
running these commands.

Architecture allowances live beside the checker in
`checks/architecture-baseline.json`; keep the existing size allowances unchanged
when moving files.
