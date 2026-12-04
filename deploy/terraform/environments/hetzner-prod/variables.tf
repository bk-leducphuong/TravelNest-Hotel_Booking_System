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

# --- Cloudflare edge (opt-in) -------------------------------------------------
# Off by default: enabling DNS/Access against the live zone creates duplicates
# unless the existing objects are imported first. Intended for a scratch zone
# or a rebuild where the edge is rebuilt too.

variable "enable_cloudflare" {
  description = "Instantiate the Cloudflare edge module."
  type        = bool
  default     = false
}

variable "cloudflare_zone_id" {
  description = "Zone ID for the TravelNest domain (required when enable_cloudflare)."
  type        = string
  default     = ""
}

variable "cloudflare_account_id" {
  description = "Cloudflare account ID (required when enable_cloudflare)."
  type        = string
  default     = ""
}

variable "cloudflare_tunnel_id" {
  description = "Existing tunnel ID; DNS CNAMEs target <id>.cfargotunnel.com."
  type        = string
  default     = ""
}

variable "cloudflare_hostnames" {
  description = "Hostnames that should CNAME to the tunnel when manage_dns is true."
  type        = list(string)
  default = [
    "trestay.com",
    "api.trestay.com",
    "admin.trestay.com",
    "superadmin.trestay.com",
    "keycloak.trestay.com",
    "argocd.trestay.com",
    "mysql.trestay.com",
    "redis.trestay.com",
  ]
}

variable "manage_dns" {
  description = "Let Terraform own the tunnel CNAMEs."
  type        = bool
  default     = false
}

variable "manage_access" {
  description = "Let Terraform own the Access applications."
  type        = bool
  default     = false
}

variable "access_hostnames" {
  description = "Hostnames behind Cloudflare Access."
  type        = list(string)
  default = [
    "argocd.trestay.com",
    "mysql.trestay.com",
    "redis.trestay.com",
  ]
}

variable "access_emails" {
  description = "Emails allowed through the Access policy."
  type        = list(string)
  default     = []
}

variable "manage_r2" {
  description = "Let Terraform create R2 buckets. Import existing buckets first."
  type        = bool
  default     = false
}

variable "r2_buckets" {
  description = "R2 bucket names."
  type        = list(string)
  default     = ["uploads", "travelnest-backups"]
}
