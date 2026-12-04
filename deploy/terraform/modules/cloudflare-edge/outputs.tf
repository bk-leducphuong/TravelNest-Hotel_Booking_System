output "zone_id" {
  description = "Zone ID resolved from the input."
  value       = data.cloudflare_zone.this.id
}

output "tunnel_cname" {
  description = "Target of the tunnel CNAME records."
  value       = local.tunnel_cname
}

output "dns_record_names" {
  description = "Managed DNS record names."
  value       = sort([for record in cloudflare_dns_record.tunnel : record.name])
}

output "access_application_ids" {
  description = "Managed Access application IDs."
  value       = { for host, app in cloudflare_zero_trust_access_application.protected : host => app.id }
}

output "r2_bucket_names" {
  description = "Managed R2 buckets."
  value       = sort([for bucket in cloudflare_r2_bucket.this : bucket.name])
}
