output "server_ip" {
  description = "Public IPv4 address of the new server."
  value       = module.server.server_ip
}

output "server_name" {
  description = "Server name."
  value       = module.server.server_name
}

output "next_step" {
  description = "What to run once cloud-init has finished."
  value       = "make bootstrap-cluster HOST=${module.server.server_ip} SSH_USER=deploy"
}

output "cloudflare_dns_records" {
  description = "DNS records managed by the edge module (empty when disabled)."
  value       = var.enable_cloudflare ? module.edge[0].dns_record_names : []
}

output "cloudflare_tunnel_cname" {
  description = "Tunnel target used by the DNS records, when enabled."
  value       = var.enable_cloudflare ? module.edge[0].tunnel_cname : ""
}
