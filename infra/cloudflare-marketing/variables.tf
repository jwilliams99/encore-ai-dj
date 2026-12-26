variable "account_id" {
  type        = string
  description = "Cloudflare account that owns the zone and the Pages project."
}

variable "zone_id" {
  type        = string
  description = "Cloudflare zone ID for the marketing apex domain."
}

variable "apex" {
  type        = string
  default     = "hitsbyencore.com"
  description = "Canonical marketing hostname. www redirects here."
}

variable "pages_project" {
  type        = string
  default     = "hitsbyencore"
  description = "Cloudflare Pages project published by the marketing-pages GitHub workflow. The workflow creates and owns its deployments; this root only attaches hostnames."
}

variable "app_hostname" {
  type        = string
  default     = "app.hitsbyencore.com"
  description = "The Encore app hostname, served by the home tunnel. This root never manages it; it is checked only to keep the marketing hostnames apart from it."
}

variable "www_redirect" {
  type        = bool
  default     = true
  description = "301-redirect www to the apex. Needs the Single Redirect: Edit token permission; when false, www serves the site directly (pages carry a canonical link to the apex)."
}
