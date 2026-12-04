# Cloudflare edge for the TravelNest zone: tunnel DNS records, Access
# applications and (optionally) R2 buckets.
#
# The tunnel itself is not created or re-configured here. The live tunnel is
# locally-managed (its ingress rules are committed in
# deploy/k8s/infra/cloudflared/config.yml), so pushing a remote tunnel config
# from Terraform would fight that file. Use this module for the records and
# policies around it.

data "cloudflare_zone" "this" {
  zone_id = var.zone_id
}

locals {
  tunnel_cname = "${var.tunnel_id}.cfargotunnel.com"
  dns_names    = var.manage_dns ? toset(var.hostnames) : toset([])
  access_names = var.manage_access ? toset(var.access_hostnames) : toset([])
  r2_names     = var.manage_r2 ? toset(var.r2_buckets) : toset([])
}

resource "cloudflare_dns_record" "tunnel" {
  for_each = local.dns_names

  zone_id = data.cloudflare_zone.this.id
  name    = each.value
  type    = "CNAME"
  content = local.tunnel_cname
  proxied = true
  ttl     = 1
  comment = var.comment_prefix
}

resource "cloudflare_zero_trust_access_application" "protected" {
  for_each = local.access_names

  zone_id          = data.cloudflare_zone.this.id
  name             = "TravelNest ${each.value}"
  domain           = each.value
  type             = "self_hosted"
  session_duration = var.access_session_duration

  lifecycle {
    precondition {
      condition     = length(var.access_emails) > 0
      error_message = "access_emails must contain at least one address when manage_access is true."
    }
  }

  # Policies defined inline stay exclusive to the application; there is no
  # separate cloudflare_zero_trust_access_policy to keep in sync.
  policies = [{
    name     = "Allow listed emails"
    decision = "allow"
    include = [
      for email in var.access_emails : {
        email = { email = email }
      }
    ]
  }]
}

resource "cloudflare_r2_bucket" "this" {
  for_each = local.r2_names

  account_id = var.account_id
  name       = each.value
  location   = var.r2_location
}
