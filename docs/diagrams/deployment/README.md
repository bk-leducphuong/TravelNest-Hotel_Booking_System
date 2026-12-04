# Deployment setup diagrams

How to stand up TravelNest on a brand-new VPS, and where each piece of configuration ends
up living. Documented on 2026-12-04 against the manifests in `deploy/`; it describes the
current GitOps setup, not the older plan in
[`deploy/docs/HETZNER_DEPLOYMENT_PLAN.md`](../../../deploy/docs/HETZNER_DEPLOYMENT_PLAN.md),
which still mentions Elasticsearch, in-cluster MinIO and the legacy `deployserver.work`
domain.

| Diagram | Editable source | Preview | Scalable image |
| --- | --- | --- | --- |
| Setup and configuration flow | [Mermaid](setup-flow.mmd) | [PNG](setup-flow.png) | [SVG](setup-flow.svg) |
| Runtime topology and secret locations | [Mermaid](runtime-topology.mmd) | [PNG](runtime-topology.png) | [SVG](runtime-topology.svg) |

## Setup and configuration flow

![TravelNest setup flow](setup-flow.svg)

The flow is a required order, not a menu: each phase assumes the previous one finished.
Colours encode who performs the step:

- **Orange** — manual work on the VPS host or in the cloud consoles.
- **Green** — Argo CD / GitOps; the step is only initiated by hand once.
- **Blue** — verification.
- **Red** — traps that break a first install.

Phases 0–7 build an empty cluster and are wrapped by the bootstrap scripts:
`make bootstrap-host` (or `terraform apply` for the server half), then
`make bootstrap-cluster` (Argo CD, `sops-age`, hook pre-apply, root Application).
Phase 8 branches on whether the old MySQL data must be restored (`make restore`).
Phases 9–12 add the edge, identity, observability, verification (`make verify-prod`)
and backups.

Two traps are drawn as dashed side nodes:

1. **The age private key is not in Git.** Losing `deploy/k8s/.age/keys.txt` makes every
   committed `secret.enc.yaml` unreadable; recovery means a new key, a `.sops.yaml` update,
   `sops updatekeys` on every encrypted file and a re-seal. See
   [`deploy/docs/SECRETS.md`](../../../deploy/docs/SECRETS.md).
2. **The API migration is a PreSync hook.** It runs before the sync creates `api-secret`
   and before any restore, so a blank cluster deadlocks until those objects exist. The
   bootstrap pre-applies them (`preapply-prod-secrets.sh`, also available as
   `make preapply-secrets`); a dump must still be restored before the API Application
   syncs. See [`deploy/k8s/README.md`](../../../deploy/k8s/README.md#database-migrations).

## Runtime topology

![TravelNest runtime topology](runtime-topology.svg)

The topology answers "where does this run, and where do the secrets live":

- **Operator laptop** — the age private key and `deploy/k8s/.env.prod` exist only here
  (both gitignored). The seal scripts turn templates into committed `secret.enc.yaml`
  files.
- **k3s** — Traefik, Argo CD with the KSOPS plugin, the `sops-age` Secret, and the
  two-replica `cloudflared` Deployment that terminates the tunnel inside the cluster.
  Its credentials Secret is pushed from the host file with
  `make secrets-push-cloudflared`. MySQL, Redis, NATS and Keycloak run in-cluster on
  node-local storage.
- **VPS host** — only the fallback pieces: the systemd `cloudflared` unit (cutover source
  and rollback) and the MySQL/Redis loopback port-forwards. Ports 80/443 are never
  opened.
- **Managed services** — GitHub is the source of truth, Docker Hub supplies multi-arch
  images, Cloudflare provides DNS, the tunnel, Access and R2, and Grafana Cloud receives
  metrics.

Provisioning is either `make bootstrap-host` (hcloud + cloud-init) or the optional
`deploy/terraform/environments/hetzner-prod/`; both render the same cloud-init.

The VPS never needs a Git checkout: Argo CD clones the public repository in-cluster and
renders the manifests there.

## Regeneration

The diagrams use the repo's usual Mermaid CLI flow, with a `%%{init}%%` block that widens
label wrapping so the long file paths stay readable:

```sh
for source in docs/diagrams/deployment/*.mmd; do
  mmdc -i "$source" -o "${source%.mmd}.svg" -b white
  mmdc -i "$source" -o "${source%.mmd}.png" -b white -s 2
done
```

If Chrome must be selected explicitly, pass `-p <puppeteer-config.json>` with an
`executablePath` pointing at the installed browser. Keep the `%%{init}%%` block and the
node text in sync when editing.

Related walkthroughs: [`deploy/README.md`](../../../deploy/README.md),
[`deploy/bootstrap/README.md`](../../../deploy/bootstrap/README.md),
[`deploy/k8s/README.md`](../../../deploy/k8s/README.md),
[`deploy/k8s/infra/cloudflared/README.md`](../../../deploy/k8s/infra/cloudflared/README.md),
[`deploy/k8s/maintenance/restore/README.md`](../../../deploy/k8s/maintenance/restore/README.md),
[`deploy/terraform/environments/hetzner-prod/README.md`](../../../deploy/terraform/environments/hetzner-prod/README.md),
[`deploy/docs/CICD.md`](../../../deploy/docs/CICD.md) and
[`deploy/docs/SECRETS.md`](../../../deploy/docs/SECRETS.md).
