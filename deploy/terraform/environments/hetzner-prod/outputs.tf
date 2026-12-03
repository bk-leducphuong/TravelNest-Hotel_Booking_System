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
