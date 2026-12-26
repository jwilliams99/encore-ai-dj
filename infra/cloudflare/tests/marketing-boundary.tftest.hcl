# The marketing hostnames are on Cloudflare Pages (infra/cloudflare-marketing).
# This legacy root must never route or gate them again.
mock_provider "cloudflare" {}
mock_provider "random" {}

variables {
  cloudflare_account_id = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  cloudflare_zone_id    = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
}

run "safe_inputs_leave_marketing_alone" {
  command = plan
  variables {
    domain  = ""
    domains = ["dancewithencore.com"]
  }
  assert {
    condition = (
      length(cloudflare_zero_trust_access_application.encore) == 0 &&
      !contains(keys(cloudflare_record.encore), "hitsbyencore.com") &&
      !contains(keys(cloudflare_record.encore), "www.hitsbyencore.com")
    )
    error_message = "With no gate and no marketing route, the legacy root must not touch the marketing hostnames."
  }
}

run "apex_route_refused" {
  command = plan
  variables {
    domain  = ""
    domains = ["hitsbyencore.com", "dancewithencore.com"]
  }
  expect_failures = [var.domains]
}

run "www_route_refused" {
  command = plan
  variables {
    domain  = ""
    domains = ["WWW.hitsbyencore.com"]
  }
  expect_failures = [var.domains]
}

run "apex_gate_refused" {
  command = plan
  variables {
    domain  = "hitsbyencore.com"
    domains = ["dancewithencore.com"]
  }
  expect_failures = [var.domain]
}

run "other_gate_allowed" {
  command = plan
  variables {
    domain  = "legacy.example.com"
    domains = ["dancewithencore.com"]
  }
  assert {
    condition     = length(cloudflare_zero_trust_access_policy.evaluators) == 1 && length(cloudflare_zero_trust_access_policy.oauth_callback_bypass) == 1
    error_message = "A non-marketing gate keeps both policies."
  }
}

run "legacy_rate_limit_refused" {
  command = plan
  variables {
    domain               = ""
    domains              = ["dancewithencore.com"]
    enable_rate_limiting = true
  }
  expect_failures = [var.enable_rate_limiting]
}
