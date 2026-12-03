output "server_id" {
  description = "Hetzner server ID."
  value       = hcloud_server.this.id
}

output "server_name" {
  description = "Server name."
  value       = hcloud_server.this.name
}

output "server_ip" {
  description = "Public IPv4 address."
  value       = hcloud_server.this.ipv4_address
}

output "server_ipv6" {
  description = "First public IPv6 address."
  value       = hcloud_server.this.ipv6_address
}

output "firewall_id" {
  description = "Firewall ID attached to the server."
  value       = hcloud_firewall.ssh.id
}
