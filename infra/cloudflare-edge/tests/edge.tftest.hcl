mock_provider "cloudflare" {
  mock_data "cloudflare_zone" {
    defaults = {
      name       = "hitsbyencore.com"
      account_id = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
      status     = "active"
      paused     = false
    }
  }
}

variables {
  account_id          = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  zone_id             = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
  requests_per_period = 300
}

run "hardened_zone" {
  command = apply

  assert {
    condition = (
      one(cloudflare_zone_settings_override.edge.settings).ssl == "strict" &&
      one(cloudflare_zone_settings_override.edge.settings).always_use_https == "on" &&
      one(cloudflare_zone_settings_override.edge.settings).min_tls_version == "1.2" &&
      one(cloudflare_zone_settings_override.edge.settings).zero_rtt == "off" &&
      one(cloudflare_zone_settings_override.edge.settings).websockets == "on"
    )
    error_message = "TLS must be strict, HTTPS-only, at least 1.2, without 0-RTT, and keep WebSockets for chat."
  }
  assert {
    condition = (
      one(cloudflare_zone_settings_override.edge.settings).email_obfuscation == "off" &&
      one(cloudflare_zone_settings_override.edge.settings).rocket_loader == "off"
    )
    error_message = "Script-injecting features would break the sites' Content-Security-Policies."
  }
  assert {
    condition = (
      length(cloudflare_record.caa) == 6 &&
      alltrue([for r in cloudflare_record.caa : r.type == "CAA" && r.name == "hitsbyencore.com"])
    )
    error_message = "CAA must allow only Cloudflare's certificate authorities, for names and wildcards."
  }
  assert {
    condition     = length(cloudflare_ruleset.waf_custom.rules) <= 5 && alltrue([for r in cloudflare_ruleset.waf_custom.rules : r.action == "block" && r.enabled])
    error_message = "WAF custom rules must fit the Free plan's five and all block."
  }
  assert {
    condition     = strcontains(cloudflare_ruleset.waf_custom.rules[0].expression, "\"/.env\"") && strcontains(cloudflare_ruleset.waf_custom.rules[0].expression, "\"/.git\"")
    error_message = "Scanner probes for secrets must be blocked."
  }
  assert {
    condition     = cloudflare_ruleset.waf_custom.rules[1].expression == "(http.host in {\"hitsbyencore.com\" \"www.hitsbyencore.com\"} and not http.request.method in {\"GET\" \"HEAD\"})"
    error_message = "The static marketing site must accept GET and HEAD only."
  }
  assert {
    condition     = strcontains(cloudflare_ruleset.waf_custom.rules[2].expression, "http.host eq \"app.hitsbyencore.com\"") && strcontains(cloudflare_ruleset.waf_custom.rules[2].expression, "\"POST\"")
    error_message = "The app method allowlist must cover what it serves."
  }
  assert {
    condition = (
      cloudflare_ruleset.app_rate_limit.phase == "http_ratelimit" &&
      length(cloudflare_ruleset.app_rate_limit.rules) == 1 &&
      one(cloudflare_ruleset.app_rate_limit.rules).expression == "(http.request.uri.path wildcard \"/api/*\")" &&
      one(one(cloudflare_ruleset.app_rate_limit.rules).ratelimit).period == 10 &&
      one(one(cloudflare_ruleset.app_rate_limit.rules).ratelimit).requests_per_period == 300 &&
      contains(one(one(cloudflare_ruleset.app_rate_limit.rules).ratelimit).characteristics, "ip.src")
    )
    error_message = "One per-IP API rate limit within the Free plan's limits."
  }
  assert {
    condition     = contains([for h in one(one(cloudflare_ruleset.security_headers.rules).action_parameters).headers : h.name], "Strict-Transport-Security")
    error_message = "HSTS must be set on every host."
  }
}

run "too_strict_for_a_shared_party_ip" {
  command = plan
  variables {
    requests_per_period = 20
  }
  expect_failures = [var.requests_per_period]
}

run "wrong_zone_is_refused" {
  command = plan
  override_data {
    target = data.cloudflare_zone.edge
    values = {
      name       = "example.com"
      account_id = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
      status     = "active"
      paused     = false
    }
  }
  expect_failures = [data.cloudflare_zone.edge]
}
