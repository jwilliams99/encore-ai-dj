# Edge rate limiting for the Encore app (app.hitsbyencore.com, home tunnel).
# The Free plan cannot match on hostname, so the rule matches the API path,
# which only the app serves. This root owns the zone's http_ratelimit
# entrypoint; the legacy root is barred from creating its own.

data "cloudflare_zone" "app" {
  zone_id = var.zone_id
  lifecycle {
    postcondition {
      condition = (
        self.name == var.zone_name && self.account_id == var.account_id &&
        self.status == "active" && !self.paused
      )
      error_message = "Check active zone ownership before planning."
    }
  }
}

resource "cloudflare_ruleset" "app_rate_limit" {
  zone_id     = data.cloudflare_zone.app.zone_id
  name        = "Encore app rate limiting"
  description = "Per-IP flood protection for the Encore API"
  kind        = "zone"
  phase       = "http_ratelimit"

  rules {
    action      = "block"
    description = "Block an IP that floods the API"
    enabled     = true
    expression  = "(http.request.uri.path wildcard \"${var.api_path_prefix}*\")"

    ratelimit {
      characteristics     = ["cf.colo.id", "ip.src"]
      period              = var.period_seconds
      requests_per_period = var.requests_per_period
      mitigation_timeout  = var.mitigation_timeout_seconds
    }
  }
}
