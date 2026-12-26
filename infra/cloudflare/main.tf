provider "cloudflare" {}

# Random secret for Cloudflare Tunnel encryption
resource "random_id" "tunnel_secret" {
  byte_length = 32
}

# Cloudflare Zero Trust Tunnel (outbound-only encrypted tunnel)
resource "cloudflare_zero_trust_tunnel_cloudflared" "encore" {
  account_id = var.cloudflare_account_id
  name       = "encore-production-tunnel"
  secret     = random_id.tunnel_secret.b64_std
}

# Tunnel ingress configuration routing domains directly to app container port 3000
resource "cloudflare_zero_trust_tunnel_cloudflared_config" "encore" {
  account_id = var.cloudflare_account_id
  tunnel_id  = cloudflare_zero_trust_tunnel_cloudflared.encore.id

  config {
    warp_routing {
      enabled = false
    }

    dynamic "ingress_rule" {
      for_each = var.domains
      content {
        hostname = ingress_rule.value
        service  = "http://127.0.0.1:3000"
      }
    }

    # Catch-all rule (required by Cloudflare Tunnel)
    ingress_rule {
      service = "http_status:404"
    }
  }
}

# DNS records pointing configured domains to the Cloudflare Tunnel
resource "cloudflare_record" "encore" {
  for_each = toset(var.domains)
  zone_id  = lookup(var.domain_zone_ids, each.value, var.cloudflare_zone_id)
  name     = each.value
  content  = "${cloudflare_zero_trust_tunnel_cloudflared.encore.id}.cfargotunnel.com"
  type     = "CNAME"
  proxied  = true
  ttl      = 1 # Automatic when proxied
}

# Cloudflare Zero Trust Access Application gating Encore (Zone-level application)
resource "cloudflare_zero_trust_access_application" "encore" {
  count                     = var.domain == "" ? 0 : 1
  zone_id                   = var.cloudflare_zone_id
  name                      = "Encore Gate"
  domain                    = var.domain
  type                      = "self_hosted"
  session_duration          = var.session_duration
  auto_redirect_to_identity = false

  cors_headers {
    allowed_origins   = [for d in var.domains : "https://${d}"]
    allow_all_methods = true
    allow_all_headers = true
    allow_credentials = true
  }
}

# The gate became optional when the apex moved to the marketing site; keep
# existing state addresses.
moved {
  from = cloudflare_zero_trust_access_application.encore
  to   = cloudflare_zero_trust_access_application.encore[0]
}

moved {
  from = cloudflare_zero_trust_access_policy.evaluators
  to   = cloudflare_zero_trust_access_policy.evaluators[0]
}

moved {
  from = cloudflare_zero_trust_access_policy.oauth_callback_bypass
  to   = cloudflare_zero_trust_access_policy.oauth_callback_bypass[0]
}

# Cloudflare Zero Trust Access Policy: Allow authenticated evaluators
resource "cloudflare_zero_trust_access_policy" "evaluators" {
  count          = length(cloudflare_zero_trust_access_application.encore)
  application_id = cloudflare_zero_trust_access_application.encore[count.index].id
  zone_id        = var.cloudflare_zone_id
  name           = "Encore Reviewers & Evaluators"
  decision       = "allow"
  precedence     = 1

  include {
    email = var.allowed_user_emails
  }
}

# Cloudflare Zero Trust Access Policy: Bypass Spotify and MusicBrainz OAuth callbacks
# This ensures external OAuth redirects from accounts.spotify.com return cleanly without login prompts
resource "cloudflare_zero_trust_access_policy" "oauth_callback_bypass" {
  count          = length(cloudflare_zero_trust_access_application.encore)
  application_id = cloudflare_zero_trust_access_application.encore[count.index].id
  zone_id        = var.cloudflare_zone_id
  name           = "OAuth Callbacks Bypass"
  decision       = "bypass"
  precedence     = 2

  include {
    everyone = true
  }
}
