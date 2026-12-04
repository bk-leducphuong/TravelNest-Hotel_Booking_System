# Server + firewall for the single-node TravelNest cluster.
#
# The module deliberately stops at the infrastructure boundary: Argo CD, the
# sops-age Secret and the root Application are applied by
# `make bootstrap-cluster` (deploy/bootstrap/), which is where the age key is
# handed over. That keeps the kubeconfig and the secret out of Terraform state.

resource "hcloud_firewall" "ssh" {
  name = var.firewall_name

  rule {
    direction   = "in"
    protocol    = "tcp"
    port        = "22"
    source_ips  = var.ssh_allow_cidrs
    description = "operator ssh"
  }
}

resource "hcloud_server" "this" {
  name         = var.name
  server_type  = var.server_type
  image        = var.image
  location     = var.location
  ssh_keys     = [var.ssh_key_name]
  firewall_ids = [hcloud_firewall.ssh.id]
  user_data    = var.user_data
  backups      = var.backups
  labels       = var.labels

  public_net {
    ipv4_enabled = true
    ipv6_enabled = var.enable_ipv6
  }

  lifecycle {
    # Rebuilding on purpose means removing this block in the scratch project.
    prevent_destroy = true

    # cloud-init is only read at creation. Changing the pinned versions should
    # be a deliberate server replacement, not an implicit one on apply.
    ignore_changes = [user_data]
  }
}
