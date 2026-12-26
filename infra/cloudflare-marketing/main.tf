# The marketing site (hitsbyencore.com and www) is served by Cloudflare Pages.
# The GitHub workflow publishes the site; this root attaches the hostnames,
# points DNS at the Pages project and makes the apex canonical. The app
# hostname (app.hitsbyencore.com, home tunnel) is deliberately not managed.

locals {
  www         = "www.${var.apex}"
  hostnames   = toset([var.apex, local.www])
  pages_cname = "${var.pages_project}.pages.dev"
}

data "cloudflare_zone" "marketing" {
  zone_id = var.zone_id
  lifecycle {
    postcondition {
      condition = (
        self.name == var.apex && self.account_id == var.account_id &&
        self.status == "active" && !self.paused
      )
      error_message = "Check active zone ownership and the marketing apex before planning."
    }
    postcondition {
      condition     = !contains(local.hostnames, var.app_hostname)
      error_message = "The app hostname must stay on its tunnel; it cannot be a marketing hostname."
    }
  }
}

resource "cloudflare_pages_domain" "marketing" {
  for_each     = local.hostnames
  account_id   = var.account_id
  project_name = var.pages_project
  domain       = each.value
}

# A proxied CNAME at the apex is flattened by Cloudflare.
resource "cloudflare_record" "marketing" {
  for_each = local.hostnames
  zone_id  = data.cloudflare_zone.marketing.zone_id
  name     = each.value
  content  = local.pages_cname
  type     = "CNAME"
  proxied  = true
  ttl      = 1
  comment  = "Marketing site on Cloudflare Pages (managed by infra/cloudflare-marketing)"
}

# www is attached to Pages too; with www_redirect, visitors are sent to the
# canonical apex.
resource "cloudflare_ruleset" "www_to_apex" {
  count       = var.www_redirect ? 1 : 0
  zone_id     = data.cloudflare_zone.marketing.zone_id
  name        = "Marketing canonical host"
  description = "Redirect www to the canonical marketing apex"
  kind        = "zone"
  phase       = "http_request_dynamic_redirect"

  rules {
    action      = "redirect"
    description = "www to apex, keeping path and query"
    enabled     = true
    expression  = "(http.host eq \"${local.www}\")"

    action_parameters {
      from_value {
        status_code           = 301
        preserve_query_string = true
        target_url {
          expression = "concat(\"https://${var.apex}\", http.request.uri.path)"
        }
      }
    }
  }
}
