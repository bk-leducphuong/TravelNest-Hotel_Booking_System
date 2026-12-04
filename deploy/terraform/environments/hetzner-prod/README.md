# Hetzner prod environment (Terraform)

Provisions the single CAX21 server and its 22-only firewall, with the same
cloud-init the shell bootstrap uses. It replaces step 1
(`make bootstrap-host`) for anyone who prefers Terraform; step 2 stays:

```bash
terraform apply
make bootstrap-cluster HOST=<server_ip> SSH_USER=deploy
```

Terraform deliberately does **not** install Argo CD or apply the root
Application. Doing that would put the kubeconfig and the age key into state or
require fetching a kubeconfig over SSH; `deploy/bootstrap/` already owns that
step and treats the key as a bootstrap secret.

## Prerequisites

- `terraform` >= 1.9 (remote state with `use_lockfile` needs >= 1.10).
- `HCLOUD_TOKEN` exported from an API token for the TravelNest project.
- An existing hcloud SSH key (`hcloud ssh-key list`).
- The versions and cloud-init come from `deploy/versions.env` and
  `deploy/bootstrap/cloud-init.yaml`; nothing is duplicated here.

## Apply

```bash
cd deploy/terraform/environments/hetzner-prod
cp terraform.tfvars.example terraform.tfvars   # edit ssh_key_name / CIDRs
terraform init
terraform plan
terraform apply
terraform output next_step
```

Wait for cloud-init before bootstrapping:

```bash
ssh deploy@<ip> 'cloud-init status --wait'
make bootstrap-cluster HOST=<ip> SSH_USER=deploy
```

The cloud-init content is read only at creation (`ignore_changes = [user_data]`).
Changing the pinned k3s or Helm version therefore needs a deliberate
replacement, not a side effect of `terraform apply`.

## State

Local `terraform.tfstate` by default (gitignored). For shared use:

```bash
cp backend.tf.example backend.tf
cp backend.hcl.example backend.hcl      # real bucket + endpoint
terraform init -backend-config=backend.hcl -migrate-state
```

`use_lockfile` requires Terraform >= 1.10; the CI validator pins a recent
version. Object Storage credentials come from `AWS_ACCESS_KEY_ID` /
`AWS_SECRET_ACCESS_KEY`, never from the committed example.

## Destroy protection

The module sets `prevent_destroy` on the server. To tear down a scratch project,
remove that block from `../../modules/hetzner-server/main.tf` first — this is
intentional friction for the prod environment.

## Cloudflare edge (opt-in)

`enable_cloudflare = true` instantiates
[`modules/cloudflare-edge`](../../modules/cloudflare-edge/) with the pinned
Cloudflare provider **5.29**:

| Toggle | Creates |
| --- | --- |
| `manage_dns` | proxied CNAMEs for `cloudflare_hostnames` pointing at `<tunnel-id>.cfargotunnel.com` |
| `manage_access` | Access applications for `access_hostnames` with an allow-list of `access_emails` |
| `manage_r2` | the `r2_buckets` (import existing buckets first) |

It is **off by default** and that matters for the live zone: Terraform does not
know about objects created by hand, so enabling DNS or Access before importing
the existing records/policies creates duplicates (or fails on conflicting
CNAMEs). Recommended order for the current zone:

```bash
# read the existing IDs with the cf CLI, then adopt them
terraform import 'module.edge[0].cloudflare_dns_record.tunnel["api.trestay.com"]' <zone>/<record>
terraform import 'module.edge[0].cloudflare_zero_trust_access_application.protected["argocd.trestay.com"]' <account>/<app>
```

A scratch zone needs no imports.

Not managed here, by design:

- **Tunnel config.** The live tunnel is locally-managed; its ingress rules live
  in `deploy/k8s/infra/cloudflared/config.yml`. Pushing a remote config from
  Terraform would fight that file.
- **R2 custom domain and S3 keys.** R2 S3 credentials are created in the
  dashboard, not by the provider; `media.trestay.com` stays manual.
- **Cloudflare Access identity providers** and the zone SSL/paused settings.
