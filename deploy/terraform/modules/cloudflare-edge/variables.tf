variable "zone_id" {
  description = "Cloudflare zone ID for the TravelNest domain."
  type        = string
}

variable "account_id" {
  description = "Cloudflare account ID (needed for R2 buckets)."
  type        = string
}

variable "tunnel_id" {
  description = "Existing Cloudflare Tunnel ID. DNS CNAMEs target <id>.cfargotunnel.com."
  type        = string
}

variable "hostnames" {
  description = "Hostnames to point at the tunnel when manage_dns is true."
  type        = list(string)
  default     = []
}

variable "manage_dns" {
  description = "Create the tunnel CNAMEs. Import existing records before enabling this on a live zone."
  type        = bool
  default     = false
}

variable "manage_access" {
  description = "Create Cloudflare Access applications for access_hostnames."
  type        = bool
  default     = false
}

variable "access_hostnames" {
  description = "Hostnames that should sit behind Access (Argo CD, MySQL, Redis)."
  type        = list(string)
  default     = []
}

variable "access_emails" {
  description = "Emails allowed through the Access policy. Required when manage_access is true."
  type        = list(string)
  default     = []
}

variable "access_session_duration" {
  description = "Access session lifetime, e.g. 24h."
  type        = string
  default     = "24h"
}

variable "manage_r2" {
  description = "Create R2 buckets. Existing buckets must be imported first."
  type        = bool
  default     = false
}

variable "r2_buckets" {
  description = "R2 bucket names to create when manage_r2 is true."
  type        = list(string)
  default     = []
}

variable "r2_location" {
  description = "R2 location hint (apac, eeur, enam, weur, wnam, oc)."
  type        = string
  default     = "weur"
}

variable "comment_prefix" {
  description = "Comment written on DNS records managed here."
  type        = string
  default     = "managed by terraform (travelnest)"
}
