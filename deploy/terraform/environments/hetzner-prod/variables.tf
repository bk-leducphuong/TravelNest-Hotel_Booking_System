variable "server_name" {
  description = "Server name. Must be unique in the Hetzner project."
  type        = string
  default     = "travelnest-test"
}

variable "server_type" {
  description = "Hetzner server type (CAX21 = 4 vCPU / 8 GB ARM64)."
  type        = string
  default     = "cax21"
}

variable "image" {
  description = "OS image name or ID."
  type        = string
  default     = "ubuntu-24.04"
}

variable "location" {
  description = "Hetzner location."
  type        = string
  default     = "hel1"
}

variable "ssh_key_name" {
  description = "Existing hcloud SSH key name."
  type        = string
}

variable "ssh_allow_cidrs" {
  description = "CIDRs allowed to reach tcp/22."
  type        = list(string)
}

variable "backups" {
  description = "Enable Hetzner automatic backups."
  type        = bool
  default     = true
}
