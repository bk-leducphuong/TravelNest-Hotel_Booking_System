# Keycloak User Reconciliation

A repeatable BullMQ job (`keycloakUserSync`, every 6 hours by default) reconciles
MySQL users with the Keycloak realm. It reuses the reviewed CLI helpers in
`server/scripts/keycloak/lib`.

## Safe automatic repairs

- Bind an unbound local user to an existing Keycloak account with the same email.
- Recreate a bound Keycloak user that no longer exists
  (`KEYCLOAK_SYNC_MISSING_USER_POLICY=recreate`), or deactivate/report instead.
- Add missing managed realm roles (`user`, `admin`, `support_agent`).
- Create a Keycloak account for an unbound local user when
  `KEYCLOAK_SYNC_CREATE_UNBOUND=true` (default off; reports
  `UNBOUND_LOCAL_USER` otherwise).
- Optionally deactivate local users whose Keycloak account is disabled
  (`KEYCLOAK_SYNC_DEACTIVATE_DISABLED=true`; default off).

Catalog owners are ordinary unbound users. When `KEYCLOAK_SYNC_CREATE_UNBOUND`
is enabled, they get a Keycloak account using their
`catalog+<hotelId>@travelnest.local` email. No email is deliverable and the
accounts are inert until a real owner claims the hotel; that is intentional.

## Never automatic

- Changing emails, removing Keycloak roles, deleting users, or reactivating
  locally inactive users.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `KEYCLOAK_SYNC_ENABLED` | `false` | Schedule the repeatable job |
| `KEYCLOAK_SYNC_INTERVAL_MS` | `21600000` | Run cadence (6 hours) |
| `KEYCLOAK_SYNC_BATCH_SIZE` | `500` | Local users per batch |
| `KEYCLOAK_SYNC_MAX_BATCHES` | `100` | Batch safety cap |
| `KEYCLOAK_SYNC_DRY_RUN` | `false` | Report would-repairs without writing |
| `KEYCLOAK_SYNC_CREATE_UNBOUND` | `false` | Create Keycloak accounts for unbound local users |
| `KEYCLOAK_SYNC_MISSING_USER_POLICY` | `recreate` | `recreate`, `deactivate`, or `report` |
| `KEYCLOAK_SYNC_DEACTIVATE_DISABLED` | `false` | Deactivate local users when Keycloak is disabled |
| `KEYCLOAK_SYNC_REPORT_DIR` | `server/logs/keycloak-sync` | JSON report export directory |

The worker also needs `KEYCLOAK_BASE_URL`, `KEYCLOAK_REALM`,
`KEYCLOAK_ADMIN_REALM`, `KEYCLOAK_ADMIN_CLIENT_ID`, and admin credentials. In
production these are the `keycloak-config` values plus the `keycloak-secret`
keys `KEYCLOAK_ADMIN_USER` / `KEYCLOAK_ADMIN_PASSWORD`.

## Alerts and reports

- Unresolved drift is logged at `error` with `event=keycloak_user_sync` and up to
  50 issues.
- Prometheus metrics: `keycloak_user_sync_unresolved_issues` (gauge) and
  `keycloak_user_sync_repairs_total{action}` (counter).
- Each run writes a JSON report to `KEYCLOAK_SYNC_REPORT_DIR`.

## Manual run / verification

The same logic is available as a one-off invocation in the worker pod:

```bash
kubectl -n travelnest exec deploy/worker -- node -e \
  "require('./register-aliases'); require('./modules/identity/jobs/keycloakUserSync').processKeycloakUserSync().then(s=>{console.log(JSON.stringify(s,null,2));process.exit(0)}).catch(e=>{console.error(e);process.exit(1)})"
```

Start with `KEYCLOAK_SYNC_DRY_RUN=true`, inspect the report, then enable writes.
