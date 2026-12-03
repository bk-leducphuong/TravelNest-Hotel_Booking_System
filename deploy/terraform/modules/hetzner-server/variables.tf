variable "name" {
  description = "Server name (must be unique in the Hetzner project)."
  type        = string
}

variable "server_type" {
  description = "Hetzner server type. CAX21 is the 4 vCPU / 8 GB ARM64 plan."
  type        = string
  default     = "cax21"
}

variable "image" {
  description = "OS image name or ID."
  type        = string
  default     = "ubuntu-24.04"
}

variable "location" {
  description = "Hetzner location, e.g. hel1 or nbg1."
  type        = string
  default     = "hel1"
}

variable "ssh_key_name" {
  description = "Existing hcloud SSH key injected into root and copied to the deploy user by cloud-init."
  type        = string
}

variable "ssh_allow_cidrs" {
  description = "CIDRs allowed to reach tcp/22. Everything else stays closed; public traffic uses the tunnel."
  type        = list(string)

  validation {
    condition     = length(var.ssh_allow_cidrs) > 0
    error_message = "At least one CIDR must be allowed for SSH."
  }
}

variable "firewall_name" {
  description = "Name of the hcloud firewall managed by this module."
  type        = string
  default     = "travelnest-ssh"
}

variable "user_data" {
  description = "Rendered cloud-init document. Must not contain secrets."
  type        = string
  default     = ""

  validation {
    condition     = length(var.user_data) <= 32768
    error_message = "Hetzner limits user-data to 32 KiB."
  }
}

variable "backups" {
  description = "Enable Hetzner automatic server backups."
  type        = bool
  default     = true
}

variable "enable_ipv6" {
  description = "Assign a public IPv6 address (the firewall covers both families)."
  type        = bool
  default     = true
}

variable "labels" {
  description = "Labels applied to the server."
  type        = map(string)
  default = {
    project = "travelnest"
    env     = "prod"
  }
}
