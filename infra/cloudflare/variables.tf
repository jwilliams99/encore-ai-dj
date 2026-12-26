variable "cloudflare_account_id" {
  type        = string
  description = "Cloudflare Account ID"
}

variable "cloudflare_zone_id" {
  type        = string
  description = "Cloudflare Zone ID for the domain"
}

variable "domain" {
  type        = string
  default     = ""
  description = "Hostname gated by the legacy Access application. Empty creates no gate. The marketing hostnames belong to infra/cloudflare-marketing (Cloudflare Pages) and are refused here."

  validation {
    condition     = !contains(["hitsbyencore.com", "www.hitsbyencore.com"], lower(var.domain))
    error_message = "hitsbyencore.com and www.hitsbyencore.com are the marketing site on Cloudflare Pages (infra/cloudflare-marketing); do not gate or route them here."
  }
}

variable "domains" {
  type        = list(string)
  default     = ["dancewithencore.com"]
  description = "Hostnames routed to the legacy tunnel. The marketing hostnames belong to infra/cloudflare-marketing and are refused here."

  validation {
    condition     = length(setintersection([for d in var.domains : lower(d)], ["hitsbyencore.com", "www.hitsbyencore.com"])) == 0
    error_message = "hitsbyencore.com and www.hitsbyencore.com are the marketing site on Cloudflare Pages (infra/cloudflare-marketing); do not route them to the legacy tunnel."
  }
}

variable "domain_zone_ids" {
  type        = map(string)
  default     = {}
  description = "Optional mapping of domain names to Cloudflare Zone IDs for multi-zone deployments. Falls back to cloudflare_zone_id if not mapped."
}

variable "alb_dns_name" {
  type        = string
  default     = ""
  description = "Optional legacy DNS name of ALB (superseded by Cloudflare Tunnel)"
}

variable "session_duration" {
  type        = string
  default     = "24h"
  description = "Cloudflare Access authenticated session duration"
}

variable "allowed_user_emails" {
  type        = list(string)
  default     = []
  description = "List of evaluator/reviewer emails allowed through Cloudflare Access"
}

variable "origin_secret_header" {
  type        = string
  default     = ""
  sensitive   = true
  description = "Shared secret header value sent by Cloudflare to ALB to authenticate origin requests (X-Encore-Origin-Secret)"
}

variable "enable_rate_limiting" {
  type        = bool
  default     = false
  description = "Retired. Edge rate limiting is owned by infra/cloudflare-app; a zone has one http_ratelimit entrypoint."

  validation {
    condition     = !var.enable_rate_limiting
    error_message = "Edge rate limiting is owned by infra/cloudflare-app; enabling it here would fight over the zone's single rate-limit ruleset."
  }
}
