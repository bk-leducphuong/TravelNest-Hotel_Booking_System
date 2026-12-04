# In-cluster Cloudflare Tunnel

The tunnel runs as a two-replica Deployment in the `travelnest` namespace instead
of a systemd unit on the VPS. Benefits: GitOps-managed ingress rules, a rolling
restart instead of a host outage, no `cf` CLI on the server, and the database
hostnames point straight at the in-cluster Services (so the
`travelnest-portforward@` units are no longer needed).

The tunnel stays **locally-managed**: its ingress rules are the committed
[`config.yml`](config.yml) mounted as a ConfigMap, not dashboard configuration.

## Why the credentials are not in Git

The tunnel credentials JSON (`AccountTag`, `TunnelID`, `TunnelSecret`) already
exists on the VPS at `/etc/cloudflared/<tunnel-id>.json`. Sealing it would mean
copying that file out of the host and into a new `secret.template.yaml`, which
adds a mandatory variable to every `seal-prod-secrets.sh` run for a value that
changes almost never.

Instead the Secret is created from the host file, in place, exactly like
`sops-age`:

```bash
make secrets-push-cloudflared HOST=travelnest-test
```

The file never leaves the host: `kubectl create secret --from-file` runs there
under `sudo`. The Secret is `cloudflared-credentials` with key `credentials.json`.

If the host file is gone, re-issue the tunnel credentials in Cloudflare before
using this path.

## Cutover

The host unit and the in-cluster Deployment can serve the same tunnel at the same
time (Cloudflare load-balances across all connectors), so the switch is not
downtime.

1. Push the credentials (before the Deployment syncs, otherwise its pods sit in
   `CreateContainerConfigError`):

   ```bash
   make secrets-push-cloudflared HOST=travelnest-test DRY_RUN=1
   make secrets-push-cloudflared HOST=travelnest-test
   ```

2. Let Argo CD sync the `travelnest-cloudflared` Application (wave 10).

3. Verify both replicas are Ready and the tunnel reports the extra connectors:

   ```bash
   ssh deploy@travelnest-test 'sudo kubectl -n travelnest rollout status deploy/cloudflared'
   ssh deploy@travelnest-test 'sudo kubectl -n travelnest logs deploy/cloudflared --tail=50'
   curl -sI https://trestay.com | head -1
   ```

4. Stop the host unit:

   ```bash
   ssh deploy@travelnest-test 'sudo systemctl disable --now cloudflared'
   ```

5. Only after that, retire the database port-forwards when convenient:

   ```bash
   ssh deploy@travelnest-test 'sudo systemctl disable --now travelnest-portforward@mysql travelnest-portforward@redis'
   ```

`mysql.trestay.com` / `redis.trestay.com` keep working because the tunnel now
reaches `mysql:3306` / `redis:6379` directly; Cloudflare Access still gates them.

## Rollback

```bash
ssh deploy@travelnest-test 'sudo systemctl enable --now cloudflared'   # host connector back
ssh deploy@travelnest-test 'sudo kubectl -n travelnest scale deploy/cloudflared --replicas=0'
```

Argo CD reverts the scale, so to roll back properly remove the
`travelnest-cloudflared` entry from
[`applicationset.yaml`](../../../environments/prod/applicationset.yaml) and let
it prune, or pause automated sync for that Application first.

## Notes

- Ingress rules match the host config for the `trestay.com` hostnames, plus
  `mysql`/`redis`. Legacy `deployserver.work` rules and the retired `storage/`
  (MinIO) rule are intentionally dropped; that zone is paused.
- While both connectors run, a hostname present in only one `config.yml` may
  404 intermittently. Keep the rule sets aligned until the host unit is stopped.
- The image is pinned in `deployment.yaml`; keep it equal to
  `CLOUDFLARED_VERSION` in `deploy/versions.env`.
- `reloader.stakater.com/auto: "true"` rolls the Deployment when the credentials
  Secret is replaced.
