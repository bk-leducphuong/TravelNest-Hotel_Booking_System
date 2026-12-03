# Restoring a MySQL dump

`restore-job.template.yaml` is a one-off Job rendered and applied by
`deploy/scripts/restore/restore-prod.sh` (`make restore`). It is deliberately not
part of any kustomization or Argo CD Application, so it can never be reconciled
or pruned by GitOps.

## What the Job does

Three containers coordinate through marker files on a shared `emptyDir`:

| Container | Responsibility |
| --- | --- |
| `transfer` | downloads `s3://travelnest-backups/<DUMP>`, verifies the gzip, uploads the pre-restore snapshot, then waits for the import to finish |
| `predump` | counts existing tables; refuses a non-empty database unless `ALLOW_NONEMPTY=1`; snapshots the current database first |
| `restore` | drops and recreates the database, imports the dump, restores grants for the app user, verifies the table count |

The import runs as `root` with `MYSQL_ROOT_PASSWORD` from `mysql-secret`. The app
user's grants are re-applied after `DROP DATABASE` because the database is
recreated.

## Guards

- `CONFIRM=travelnest` is mandatory; the script refuses otherwise.
- `DUMP` must be a `*.sql.gz` object name, optionally with one prefix such as
  `pre-restore/`; `..` and deeper paths are rejected.
- A non-empty target database is refused unless `ALLOW_NONEMPTY=1`.
- With `ALLOW_NONEMPTY=1`, the current database is dumped to
  `s3://travelnest-backups/pre-restore/<dump>.<timestamp>.sql.gz` before the drop.
- `api` and `worker` must have `0` replicas unless `ALLOW_WRITERS=1`.
- `backoffLimit: 0` and `activeDeadlineSeconds: 7200`: a failure is explicit, not
  silently retried.

## Procedure with downtime

Argo CD reverts a plain `kubectl scale`, so pause automated sync for the two
writing Applications first:

```bash
HOST=travelnest-test
ssh deploy@$HOST 'sudo kubectl -n argocd patch application travelnest-api \
  --type merge -p "{\"spec\":{\"syncPolicy\":{\"automated\":null}}}"'
ssh deploy@$HOST 'sudo kubectl -n travelnest scale deploy/api deploy/worker --replicas=0'

make restore HOST=$HOST DUMP=travelnest-20261201T021500Z.sql.gz \
  ALLOW_NONEMPTY=1 CONFIRM=travelnest

ssh deploy@$HOST 'sudo kubectl -n travelnest scale deploy/api deploy/worker --replicas=1'
ssh deploy@$HOST 'sudo kubectl -n argocd patch application travelnest-api \
  --type merge -p "{\"spec\":{\"syncPolicy\":{\"automated\":{}}}}"'
```

`make restore` checks the replica count itself, so forgetting the scale-down
stops the run before anything is dropped.

## Inspecting and retrying

The script prints every container's logs and describes the Job on failure. The
failed Job is left in place (`restore`), so:

```bash
ssh deploy@$HOST 'sudo kubectl -n travelnest logs job/restore --all-containers --prefix'
make restore ... FORCE=1     # deletes the old Job first
```

`KEEP=1` keeps the Job after a successful run as well.

## Rollback

Re-run the same command with the snapshot the failed attempt uploaded:

```bash
make restore HOST=$HOST \
  DUMP=pre-restore/travelnest-20261201T021500Z.pre-restore.20261204T101500Z.sql.gz \
  ALLOW_NONEMPTY=1 CONFIRM=travelnest
```

`DUMP` accepts a path under the bucket for this case (the plain-name rule applies
to dumps at the bucket root). If the snapshot is not there, the nightly CronJob
keeps 30 days of dumps in `travelnest-backups`.

## Verification after a restore

The Job prints the restored table count in its logs. For a manual look, open the
MySQL client through the documented database access path
([`deploy/hetzner/db-access/README.md`](../../../hetzner/db-access/README.md)) or:

```bash
ssh deploy@$HOST 'sudo kubectl -n travelnest exec -it mysql-0 -- mysql -u root -p'
ssh deploy@$HOST 'sudo kubectl -n argocd get applications'
```

Expect the table count printed by the Job, then a healthy sync once api/worker
are scaled back and automated sync is re-enabled. The API's PreSync migration
Job applies anything newer than the dump on the next sync.
