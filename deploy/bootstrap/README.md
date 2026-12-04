# New-VPS bootstrap

Two commands take a blank Hetzner server to a k3s cluster managed by Argo CD:

```bash
make bootstrap-host SSH_KEY_NAME=my-key
make bootstrap-cluster HOST=travelnest-test
```

Everything after that is GitOps: Argo CD renders `deploy/k8s/environments/prod`
from `master` and converges the 13 ApplicationSet children plus the
`monitoring` and `argocd` Applications.

## Prerequisites

| Requirement | Why |
| --- | --- |
| `hcloud` CLI, authenticated | creates the server and firewall |
| An hcloud SSH key registered (`hcloud ssh-key list`) | injected for `root`, then copied to `deploy` |
| An age key for the cluster (`deploy/k8s/.age/keys.txt`, backed up offline) | decrypts the committed `secret.enc.yaml` files |
| `deploy/k8s/.env.prod` | only needed to re-seal secrets; not read by the bootstrap |
| Cloudflare account access | DNS, tunnel, Access and R2 are outside this flow |

The scripts never read `.env.prod` and never write the age key to the host disk.

## Step 1 — host (`bootstrap-host.sh`)

Creates the server, then cloud-init:

- creates the `deploy` user, copies the Hetzner-injected key to it, disables
  root login and password auth;
- 4 GB swap, `vm.swappiness=10`, unattended upgrades;
- `ufw` default-deny with only `22/tcp` open (scoped to `SSH_ALLOW_CIDR`);
- installs **pinned** k3s (`deploy/versions.env`) and the pinned Helm CLI;
- writes `/var/lib/travelnest/cloud-init-complete` only after all of it works.

| Variable | Default | Notes |
| --- | --- | --- |
| `SSH_KEY_NAME` | — | required |
| `NAME` | `travelnest-test` | |
| `TYPE` | `cax21` | ARM64 |
| `IMAGE` | `ubuntu-24.04` | |
| `LOCATION` | `hel1` | |
| `SSH_ALLOW_CIDR` | current public IPv4 `/32` | **set this explicitly** if your IP changes |
| `FIREWALL_NAME` | `travelnest-ssh` | reused if it already exists |
| `CLOUD_INIT_TIMEOUT` | `900` | seconds |
| `DRY_RUN` | `0` | `1` prints the hcloud commands only |

The script refuses to reuse an existing server name or SSH key, prints the
detected CIDR, and streams `cloud-init status` plus the last 100 log lines if it
times out.

## Step 2 — cluster (`bootstrap-cluster.sh`)

Run from the operator machine:

1. preflight: SSH, k3s node `Ready`, Helm present, no existing `travelnest-root`
   (override with `ADOPT=1`);
2. downloads the repo tarball at `REF` to `/tmp/travelnest-bootstrap` **on the
   host** — no Git checkout, no credentials;
3. `helm upgrade --install` Argo CD `ARGOCD_CHART_VERSION` with
   `deploy/helm/platform/argo-cd/values-prod-k3s.yaml` (KSOPS baked in);
4. creates the `sops-age` Secret by piping the age key over stdin
   (`deploy/scripts/secrets/push-sops-age.sh`), refusing a recipient that does
   not match `.sops.yaml` unless `ROTATE=1`;
5. pre-applies the ConfigMaps and Secrets the PreSync hooks mount
   (`api-config`, `keycloak-config`, `api-secret`, `keycloak-secret`,
   `mysql-secret`): the plain YAML from the repo and the Secrets decrypted
   locally with `sops` and streamed over SSH;
6. applies the root Application and waits for `travelnest-root` to report
   `Synced`, then prints the Application table.

| Variable | Default | Notes |
| --- | --- | --- |
| `HOST` | — | required; server name or IP |
| `SSH_USER` | `deploy` | |
| `REF` | `master` | branch, tag or commit used for the chart values and root Application |
| `SKIP_SECRETS` | `0` | `1` skips the key handoff |
| `PRE_APPLY` | `1` | `0` skips the hook ConfigMaps/Secrets step |
| `ADOPT` | `0` | `1` re-applies over an existing root Application |

`REF` pins the tarball this script reads; it does **not** pin the ApplicationSet,
whose `targetRevision` is committed in
`deploy/k8s/environments/prod/applicationset.yaml`. To pin the children, change
that file in Git before bootstrapping.

Re-running is safe: the chart install is a no-op, the Secret is re-applied, and
the root Application is re-applied.

## First-sync ordering (handled)

The API migration and the Keycloak `db-init-job` are `PreSync` hooks, so they run
before their own Application creates the ConfigMaps and Secrets they mount. On a
blank cluster that deadlocks the sync: the hook pod waits for objects the sync
never reaches.

`bootstrap-cluster.sh` closes the gap by pre-applying exactly those objects
(`PRE_APPLY=1`, the default). It uses `sops` directly on the committed
`secret.enc.yaml` files, so it needs neither kustomize nor ksops on the operator
machine. Values are piped to `kubectl apply` over SSH and never printed.

To unblock a sync that is already stuck:

```bash
make preapply-secrets HOST=travelnest-test          # add DRY_RUN=1 to preview
```

Argo CD adopts the same objects on its next sync, so no manual cleanup follows.
This and the `sops-age` Secret are the only sanctioned out-of-band applies
besides the root Application.

## Still manual

Provider-console work is not automated here (Terraform covers it in a later
phase): DNS records, the Cloudflare Tunnel and Access applications, R2 buckets
and the `media` custom domain, the Grafana Cloud token, Stripe webhook endpoint,
OAuth redirect URIs, and Keycloak users. Treat that list as a pre-flight
checklist and tick it off before declaring a rebuild finished.

## Troubleshooting

```bash
ssh deploy@<ip> 'sudo cloud-init status --long'
ssh deploy@<ip> 'sudo tail -100 /var/log/cloud-init-output.log'
ssh deploy@<ip> 'sudo k3s kubectl get nodes'
ssh deploy@<ip> 'sudo systemctl status cloudflared'      # edge, after step 3
```

`ufw` blocks everything except 22. If the tunnel is still host-based, the site
stays unreachable until `deploy/hetzner/cloudflared/install-cloudflared.sh`
runs — that is expected, not a bootstrap failure. Copy the whole `deploy/` tree
(`scp -r deploy <host>:/tmp/`) so the installer can source
`deploy/versions.env`.

## Security notes

- User-data contains **no secrets**; Hetzner user-data is readable through the
  API and console.
- Root SSH login and password authentication are disabled after the `deploy`
  key is in place.
- Only `22/tcp` is reachable from the allow-listed CIDR; public traffic is
  outbound through the tunnel.
- The age key travels over stdin and is stored only as the `sops-age` Secret.
