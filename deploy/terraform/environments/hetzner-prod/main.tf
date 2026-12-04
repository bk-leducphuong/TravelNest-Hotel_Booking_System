# Hetzner prod environment: one CAX21 server prepared by cloud-init.
#
# Infrastructure only. Argo CD, k3s secrets and the root Application are applied
# by `make bootstrap-cluster` (deploy/bootstrap/), so the kubeconfig and the age
# key never enter Terraform state. Cloudflare DNS, the tunnel and R2 stay manual
# for now; see README.md.

provider "hcloud" {}

# CLOUDFLARE_API_TOKEN from the environment. No API calls happen while the edge
# module is disabled (count = 0).
provider "cloudflare" {}

locals {
  # Read the pinned versions straight out of deploy/versions.env so Terraform
  # and the shell scripts cannot drift.
  version_lines = [
    for line in split("\n", file("${path.module}/../../../versions.env")) : trimspace(line)
    if can(regex("^[A-Z0-9_]+=.*$", trimspace(line)))
  ]
  versions = {
    for line in local.version_lines :
    regex("^([A-Z0-9_]+)=(.*)$", line)[0] => regex("^([A-Z0-9_]+)=(.*)$", line)[1]
  }

  k3s_version  = local.versions["K3S_VERSION"]
  helm_version = local.versions["HELM_VERSION"]

  cloud_init = replace(
    replace(
      file("${path.module}/../../../bootstrap/cloud-init.yaml"),
      "__K3S_VERSION__", local.k3s_version
    ),
    "__HELM_VERSION__", local.helm_version
  )
}

module "server" {
  source = "../../modules/hetzner-server"

  name            = var.server_name
  server_type     = var.server_type
  image           = var.image
  location        = var.location
  ssh_key_name    = var.ssh_key_name
  ssh_allow_cidrs = var.ssh_allow_cidrs
  user_data       = local.cloud_init
  backups         = var.backups
}

# Opt-in: see the toggles in variables.tf. The tunnel itself is not managed
# here because it is locally-managed by cloudflared's config file.
module "edge" {
  source = "../../modules/cloudflare-edge"
  count  = var.enable_cloudflare ? 1 : 0

  zone_id    = var.cloudflare_zone_id
  account_id = var.cloudflare_account_id
  tunnel_id  = var.cloudflare_tunnel_id

  hostnames        = var.cloudflare_hostnames
  manage_dns       = var.manage_dns
  manage_access    = var.manage_access
  access_hostnames = var.access_hostnames
  access_emails    = var.access_emails
  manage_r2        = var.manage_r2
  r2_buckets       = var.r2_buckets
}
