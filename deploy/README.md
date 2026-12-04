# TravelNest Deployment & Infrastructure

This directory contains the Kubernetes manifests and the supporting infrastructure
for running TravelNest.

## Deployment

Deployment is **Kubernetes + Argo CD GitOps** only — manifests live in
`deploy/k8s/` and Argo CD auto-syncs them. Argo CD itself is an Application in
that tree (`deploy/k8s/environments/prod/argocd.yaml`), so its chart version and
KSOPS config change through Git too.

| Track                           | Directory           | Status                 |
| ------------------------------- | ------------------- | ---------------------- |
| **Kubernetes + Argo CD**        | `deploy/k8s/`       | **Active** (only path) |
| Hetzner VPS (k3s + cloudflared) | `deploy/hetzner/`   | Active                 |
| Terraform (Hetzner VPS)         | `deploy/terraform/environments/hetzner-prod/` | Active |
| Terraform (managed cloud tier)  | `deploy/terraform/` (AWS) | Optional / alternate |

The live cluster is a single-node **k3s** cluster on a Hetzner CAX21 VPS (ARM64).
MySQL, Redis, NATS and Keycloak run **in-cluster**; media and MySQL backups live
in **Cloudflare R2** (external, S3-compatible). Hotel search is MySQL-only, so
there is no external search engine. Public traffic arrives through a
**Cloudflare Tunnel**.

## Kubernetes GitOps Layout

```
deploy/k8s/
├── apps/                  Application workloads (base + local/prod overlays)
│   ├── admin-client/      Nuxt 4 admin dashboard
│   ├── analytics/         Go analytics microservice
│   ├── api/               Express API
│   ├── frontend/          Vue 3 user app
│   ├── media/             Go media microservice
│   ├── notification/      Go notification microservice
│   ├── superadmin-client/ Nuxt 4 superadmin console
│   └── worker/            BullMQ worker
├── infra/                 In-cluster stateful services (base + overlays)
│   ├── keycloak/          Identity provider
│   ├── minio/             Object storage (local environment only)
│   ├── mysql/             Primary database (+ prod backup CronJob)
│   ├── nats/              Message bus
│   └── redis/             Cache and queues
├── environments/          One root per cluster
│   ├── base/              Shared namespace + AppProject
│   ├── prod/              Prod root kustomization + ApplicationSet
│   └── local/             Local root kustomization + ApplicationSet
├── monitoring/            Grafana Cloud (Alloy) monitoring Application
├── local/                 Dev-only maintenance jobs
└── bootstrap/argocd/      Argo CD bootstrap manifests (+ KSOPS patch)
```

Each cluster applies **one environment root** (`environments/<env>`), which
renders the namespace, the shared `AppProject`, and a single `ApplicationSet`.
The application-set controller turns each list element into an `Application`,
labelled by sync-wave (`10` infra → `20` services → `30` api/worker → `40`
frontends); the children converge via `selfHeal`.

To bootstrap Argo CD on a cluster:

```bash
# prod — first install only; afterwards Argo CD manages itself from
# deploy/k8s/environments/prod/argocd.yaml (bump the chart there to upgrade)
source deploy/versions.env
helm upgrade --install argocd argo/argo-cd -n argocd --create-namespace \
  --version "$ARGOCD_CHART_VERSION" \
  -f deploy/helm/platform/argo-cd/values-prod-k3s.yaml
kubectl apply -n argocd -f deploy/k8s/bootstrap/argocd/root-application.yaml

# local (k3d) — bootstrapped from upstream manifests
kubectl apply -n argocd -f deploy/k8s/bootstrap/argocd/root-application-local.yaml
```

## CI/CD Model

GitHub Actions build, test, and push a multi-arch (`amd64` + `arm64`) image per
component. Every image gets an immutable `sha-<short-commit>` tag (plus `latest`
on `master`), and public base images are pulled through `mirror.gcr.io` to avoid
Docker Hub rate limits. **Only `master` publishes** — `develop` runs are
build-only.

After a successful **master** build, the same workflow **promotes** the image by
committing the `sha-*` tag into the matching
`apps/*/overlays/prod/kustomization.yaml` (via
`deploy/scripts/ci/update-image-tag.sh`). Argo CD's automated sync then rolls the
workload out — no manual tag edits and no in-cluster image poller. (Argo CD Image
Updater was retired: it could not tell `develop` from `master` `sha-*` tags and
hit Docker Hub rate limits.)

See [`deploy/k8s/README.md`](k8s/README.md#image-promotion-gitops) for the
manifest-level detail and [`deploy/docs/CICD.md`](docs/CICD.md) for the pipeline.

## Infrastructure Services

| Service           | Where      | Purpose                                              |
| ----------------- | ---------- | ---------------------------------------------------- |
| **MySQL 8.0**     | in-cluster | Primary application database                         |
| **Redis 7**       | in-cluster | Caching, sessions, BullMQ queues                     |
| **Cloudflare R2** | external   | S3-compatible object storage (media + MySQL backups) |
| **NATS**          | in-cluster | JetStream event bus for microservices                |
| **Keycloak**      | in-cluster | Identity and access management                       |

MinIO is **not** part of production. `deploy/k8s/infra/minio/` is used only by the
local k3d environment; prod reads and writes R2 through the `MINIO_*` variables
in the sealed secrets (see [`docs/R2_MIGRATION.md`](docs/R2_MIGRATION.md)).

## External Managed Services

- **Cloudflare Tunnel** — public ingress, plus Cloudflare **Access** in front of
  `argocd.trestay.com`.
- **Cloudflare R2** — buckets `uploads` (media) and `travelnest-backups` (nightly
  MySQL dumps). Objects are served from the `uploads` custom domain,
  `https://media.trestay.com`. The old Hetzner `/mnt/minio` volume is gone.

## Scripts

`deploy/versions.env` pins every version the deployment path installs (k3s,
Helm, the Argo CD chart, cloudflared, and the MySQL/AWS CLI images). Shell
scripts source it; the chart version is mirrored in
`deploy/k8s/environments/prod/argocd.yaml` and must be kept in sync.

`deploy/bootstrap/` stages a brand-new VPS in two commands
([README](bootstrap/README.md)):

- `cloud-init.yaml` — host preparation plus pinned k3s and Helm; no secrets.
- `bootstrap-host.sh` — creates the server and the 22-only firewall via `hcloud`.
- `bootstrap-cluster.sh` — Argo CD, the `sops-age` Secret and the root Application.
- `render-cloud-init.sh` — fills the pinned versions into the template.
- `push-sops-age.sh` (in `scripts/secrets/`) — streams the age key into the cluster.

`deploy/scripts/` contains:

- `ci/update-image-tag.sh` — rewrites a `newTag` in a kustomization file (used by
  the CI promotion step).
- `restore/restore-prod.sh` — guarded restore of a nightly dump
  (`make restore`); see
  [`k8s/maintenance/restore/README.md`](k8s/maintenance/restore/README.md).
- `verify-prod.sh` — read-only end-to-end check of a deployed environment
  (`make verify-prod`): nodes, PVCs, rollouts, Argo CD Applications, backups,
  public HTTP endpoints, Grafana Cloud and the local age key.
- `secrets/` — SOPS + age key generation and prod/local secret sealing.
- `validate-manifests.sh` — renders every Kustomize target and schema-checks it
  with `kubeconform` (run in the `Validate Deploy Manifests` workflow).
- `build-local-frontend.sh` — build + import the local `travelnest-frontend:local`
  image into k3d.
- `enable-local-edge.sh` — publish host `:80` to the local k3d load balancer.

---

📖 See [`deploy/k8s/README.md`](k8s/README.md), [`deploy/docs/CICD.md`](docs/CICD.md),
[`deploy/docs/SECRETS.md`](docs/SECRETS.md), and the
**[Wiki: Deployment](https://github.com/bk-leducphuong/TravelNest/wiki/Deployment)**
and **[Wiki: CI-CD](https://github.com/bk-leducphuong/TravelNest/wiki/CI-CD)**.
