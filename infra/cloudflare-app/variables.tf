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
  description = "The zone the app hostname lives in."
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

# Free plan limits (Cloudflare docs, December 2026): one rule, path-only
# expressions, counting by IP, a 10 s period and a 10 s block.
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
