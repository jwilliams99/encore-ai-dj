variable "account_id" {
  type        = string
  description = "Cloudflare account that owns the zone."
}

variable "zone_id" {
  type        = string
  description = "Cloudflare zone ID for hitsbyencore.com."
}

variable "zone_name" {
  type        = string
  default     = "hitsbyencore.com"
  description = "The zone this root hardens."
}

variable "app_hostname" {
  type        = string
  default     = "app.hitsbyencore.com"
  description = "The Encore app (home tunnel)."
}

variable "marketing_hostnames" {
  type        = list(string)
  default     = ["hitsbyencore.com", "www.hitsbyencore.com"]
  description = "The static marketing site on Cloudflare Pages."
}

variable "app_methods" {
  type        = list(string)
  default     = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]
  description = "HTTP methods the app accepts; anything else is blocked at the edge."
}

variable "caa_issuers" {
  type        = list(string)
  default     = ["letsencrypt.org", "pki.goog", "ssl.com"]
  description = "Certificate authorities allowed to issue for the zone (those Cloudflare uses for edge certificates)."
}

variable "api_path_prefix" {
  type        = string
  default     = "/api/"
  description = "Path prefix of the Encore API. Only the app serves it; the marketing site has no /api/ paths."

  validation {
    condition     = startswith(var.api_path_prefix, "/") && endswith(var.api_path_prefix, "/")
    error_message = "The API path prefix must start and end with a slash."
  }
}

variable "requests_per_period" {
  type        = number
  default     = 300
  description = "API requests allowed per IP per period. A party on one Wi-Fi shares an IP; each open page makes about 4-6 API calls per 10 s, plus a burst at load."

  validation {
    condition     = var.requests_per_period >= 50
    error_message = "Keep at least 50 requests per period, or a party sharing one IP will be blocked."
  }
}

# Free plan limits (Cloudflare docs, December 2026): one rate limiting rule,
# path-only expressions, counting by IP, a 10 s period and a 10 s block.
variable "period_seconds" {
  type        = number
  default     = 10
  description = "Counting period. The Free plan allows only 10."
}

variable "mitigation_timeout_seconds" {
  type        = number
  default     = 10
  description = "How long an IP stays blocked. The Free plan allows only 10 for block."
}

variable "challenge_tor_on_app" {
  type        = bool
  default     = true
  description = "Show a managed challenge to app visitors arriving through Tor."
}

variable "domain_sends_email" {
  type        = bool
  default     = false
  description = "The zone neither sends nor receives email. While false, null MX, SPF -all, DMARC reject and an empty DKIM key stop anyone spoofing it."
}

variable "bot_fight_mode" {
  type        = bool
  default     = true
  description = "Bot Fight Mode (already on for the zone). On the Free plan it cannot be bypassed per path, so a native client such as a TV app may be challenged; turn off only if that happens."
}
