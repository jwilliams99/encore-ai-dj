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

run "api_flood_rule_within_free_plan" {
  command = apply
  assert {
    condition = (
      cloudflare_ruleset.app_rate_limit.phase == "http_ratelimit" &&
      length(cloudflare_ruleset.app_rate_limit.rules) == 1 &&
      one(cloudflare_ruleset.app_rate_limit.rules).action == "block" &&
      one(cloudflare_ruleset.app_rate_limit.rules).expression == "(http.request.uri.path wildcard \"/api/*\")"
    )
    error_message = "One block rule must match only the API path."
  }
  assert {
    condition = (
      one(one(cloudflare_ruleset.app_rate_limit.rules).ratelimit).period == 10 &&
      one(one(cloudflare_ruleset.app_rate_limit.rules).ratelimit).mitigation_timeout == 10 &&
      one(one(cloudflare_ruleset.app_rate_limit.rules).ratelimit).requests_per_period == 300 &&
      contains(one(one(cloudflare_ruleset.app_rate_limit.rules).ratelimit).characteristics, "ip.src")
    )
    error_message = "The limit must count per IP over the Free plan's 10 s period."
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
    target = data.cloudflare_zone.app
    values = {
      name       = "example.com"
      account_id = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
      status     = "active"
      paused     = false
    }
  }
  expect_failures = [data.cloudflare_zone.app]
}
