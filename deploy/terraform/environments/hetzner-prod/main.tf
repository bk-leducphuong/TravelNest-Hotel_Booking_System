# Hetzner prod environment: one CAX21 server prepared by cloud-init.
#
# Infrastructure only. Argo CD, k3s secrets and the root Application are applied
# by `make bootstrap-cluster` (deploy/bootstrap/), so the kubeconfig and the age
# key never enter Terraform state. Cloudflare DNS, the tunnel and R2 stay manual
# for now; see README.md.

provider "hcloud" {}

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
