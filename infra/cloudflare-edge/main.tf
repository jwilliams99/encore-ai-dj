# Zone-wide edge security for hitsbyencore.com: TLS settings, CAA, DNSSEC,
# WAF custom rules, rate limiting and response security headers. DNS records
# and Pages hostnames for the marketing site are in infra/cloudflare-marketing;
# the app hostname's DNS belongs to the home tunnel and is not managed here.

locals {
  marketing_hosts = join(" ", [for h in var.marketing_hostnames : "\"${h}\""])
  app_methods     = join(" ", [for m in var.app_methods : "\"${m}\""])
  probe_paths     = ["/.env", "/.git", "/wp-", ".php", "/cgi-bin", "/.aws", "/.ssh", "/server-status"]
}

data "cloudflare_zone" "edge" {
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

# TLS and HTTPS. Full (strict) validates origin certificates (Pages; the app
# is reached through a tunnel). 0-RTT is off because early data can be
# replayed. Custom TLS 1.2 cipher suites need Advanced Certificate Manager
# (paid), so Cloudflare's defaults apply. Settings that rewrite HTML or inject scripts stay off so the
# sites' Content-Security-Policies hold. WebSockets are needed for chat.
resource "cloudflare_zone_settings_override" "edge" {
  zone_id = data.cloudflare_zone.edge.zone_id

  settings {
    ssl                      = "strict"
    always_use_https         = "on"
    automatic_https_rewrites = "on"
    min_tls_version          = "1.2"
    tls_1_3                  = "on"
    zero_rtt                 = "off"
    opportunistic_encryption = "on"
    http3                    = "on"
    websockets               = "on"
    security_level           = "medium"
    browser_check            = "on"
    email_obfuscation        = "off"
    server_side_exclude      = "off"
    rocket_loader            = "off"
  }

  # The provider never fills initial_settings on this zone, which otherwise
  # shows as a change on every plan even when no setting differs.
  lifecycle {
    ignore_changes = [initial_settings]
  }
}

resource "cloudflare_zone_dnssec" "edge" {
  zone_id = data.cloudflare_zone.edge.zone_id
}

# Only the certificate authorities Cloudflare uses may issue for the zone.
resource "cloudflare_record" "caa" {
  for_each = { for pair in setproduct(["issue", "issuewild"], var.caa_issuers) : "${pair[0]}-${pair[1]}" => pair }
  zone_id  = data.cloudflare_zone.edge.zone_id
  name     = var.zone_name
  type     = "CAA"
  ttl      = 3600
  comment  = "Managed by infra/cloudflare-edge"

  data {
    flags = 0
    tag   = each.value[0]
    value = each.value[1]
  }
}

# WAF custom rules (the Free plan allows five; four are used).
resource "cloudflare_ruleset" "waf_custom" {
  zone_id     = data.cloudflare_zone.edge.zone_id
  name        = "Encore edge firewall"
  description = "Blocks scanner probes and methods the sites do not serve"
  kind        = "zone"
  phase       = "http_request_firewall_custom"

  rules {
    action      = "block"
    description = "Block scanner probes for secrets and admin paths"
    enabled     = true
    expression  = join(" or ", [for p in local.probe_paths : "(lower(http.request.uri.path) contains \"${p}\")"])
  }

  rules {
    action      = "block"
    description = "The marketing site is static: GET and HEAD only"
    enabled     = true
    expression  = "(http.host in {${local.marketing_hosts}} and not http.request.method in {\"GET\" \"HEAD\"})"
  }

  rules {
    action      = "block"
    description = "The app accepts only the methods it serves"
    enabled     = true
    expression  = "(http.host eq \"${var.app_hostname}\" and not http.request.method in {${local.app_methods}})"
  }

  rules {
    action      = "managed_challenge"
    description = "Challenge app visitors arriving through Tor"
    enabled     = var.challenge_tor_on_app
    expression  = "(http.host eq \"${var.app_hostname}\" and ip.src.continent eq \"T1\")"
  }
}

# Bots: AI crawlers are blocked, JavaScript detections are on and Bot Fight
# Mode stays on (as it already was). On the Free plan Bot Fight Mode cannot be
# bypassed per path; see var.bot_fight_mode.
resource "cloudflare_bot_management" "edge" {
  zone_id            = data.cloudflare_zone.edge.zone_id
  enable_js          = true
  fight_mode         = var.bot_fight_mode
  ai_bots_protection = "block"
}

# The zone sends and receives no email. Publish that, so mail claiming to be
# from it is rejected: null MX (RFC 7505), SPF that authorises no sender,
# DMARC reject and an empty DKIM key for every selector.
resource "cloudflare_record" "null_mx" {
  count    = var.domain_sends_email ? 0 : 1
  zone_id  = data.cloudflare_zone.edge.zone_id
  name     = var.zone_name
  type     = "MX"
  content  = "."
  priority = 0
  ttl      = 3600
  comment  = "No mail (RFC 7505). Managed by infra/cloudflare-edge"
}

resource "cloudflare_record" "no_mail_txt" {
  for_each = var.domain_sends_email ? {} : {
    spf   = { name = var.zone_name, content = "\"v=spf1 -all\"" }
    dmarc = { name = "_dmarc.${var.zone_name}", content = "\"v=DMARC1; p=reject; sp=reject; adkim=s; aspf=s\"" }
    dkim  = { name = "*._domainkey.${var.zone_name}", content = "\"v=DKIM1; p=\"" }
  }
  zone_id = data.cloudflare_zone.edge.zone_id
  name    = each.value.name
  type    = "TXT"
  content = each.value.content
  ttl     = 3600
  comment = "No mail. Managed by infra/cloudflare-edge"
}

# Per-IP flood protection for the app API. The Free plan cannot match on
# hostname, so the rule matches the API path, which only the app serves. The
# Free plan allows one rate limiting rule; this replaced the leaked-credential
# check, which never fires because Encore has no passwords (Spotify sign-in).
resource "cloudflare_ruleset" "app_rate_limit" {
  zone_id     = data.cloudflare_zone.edge.zone_id
  name        = "default" # Cloudflare's entrypoint name; renaming would force a replacement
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

# Response security headers on every host. Each site also sends its own
# Content-Security-Policy (the app from its server, the marketing site from
# Pages _headers). Adopted from the legacy root unchanged.
resource "cloudflare_ruleset" "security_headers" {
  zone_id     = data.cloudflare_zone.edge.zone_id
  name        = "Encore HTTP Security Headers"
  description = "Injects strict HTTP security headers and removes server fingerprint headers"
  kind        = "zone"
  phase       = "http_response_headers_transform"

  rules {
    action      = "rewrite"
    expression  = "true"
    description = "Add HSTS, nosniff, frame denial, referrer policy, permissions policy, and strip server headers"
    enabled     = true

    action_parameters {
      headers {
        name      = "Permissions-Policy"
        operation = "set"
        value     = "camera=(), microphone=(), geolocation=()"
      }
      headers {
        name      = "Referrer-Policy"
        operation = "set"
        value     = "strict-origin-when-cross-origin"
      }
      headers {
        name      = "Strict-Transport-Security"
        operation = "set"
        value     = "max-age=63072000; includeSubDomains; preload"
      }
      headers {
        name      = "X-Content-Type-Options"
        operation = "set"
        value     = "nosniff"
      }
      headers {
        name      = "X-Frame-Options"
        operation = "set"
        value     = "DENY"
      }
      headers {
        name      = "X-Powered-By"
        operation = "remove"
      }
    }
  }
}
