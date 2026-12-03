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

## Not covered yet

Cloudflare DNS, the tunnel, Access applications and R2 stay manual. The resource
names differ between Cloudflare provider v4 and v5 (`tunnel_config` vs
`zero_trust_tunnel_cloudflared`, `record` vs `dns_record`), so that half needs a
pinned provider major and an explicit decision before it lands. Until then the
edge remains in `deploy/hetzner/` and `deploy/k8s/infra/cloudflared/`.
