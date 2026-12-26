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
  account_id   = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  zone_id      = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
  www_redirect = true
}

run "apex_and_www_on_pages" {
  command = apply
  assert {
    condition = (
      toset(keys(cloudflare_pages_domain.marketing)) == toset(["hitsbyencore.com", "www.hitsbyencore.com"]) &&
      alltrue([for d in cloudflare_pages_domain.marketing : d.project_name == "hitsbyencore" && d.account_id == var.account_id])
    )
    error_message = "Both marketing hostnames must be attached to the hitsbyencore Pages project."
  }
  assert {
    condition = alltrue([
      for host, r in cloudflare_record.marketing :
      r.type == "CNAME" && r.content == "hitsbyencore.pages.dev" && r.proxied && r.zone_id == var.zone_id && r.name == host
    ])
    error_message = "Marketing records must be proxied CNAMEs to the Pages project."
  }
  assert {
    condition     = !contains(keys(cloudflare_record.marketing), "app.hitsbyencore.com")
    error_message = "The app hostname must never be managed by the marketing root."
  }
  assert {
    condition = (
      one(cloudflare_ruleset.www_to_apex).phase == "http_request_dynamic_redirect" &&
      one(one(cloudflare_ruleset.www_to_apex).rules).expression == "(http.host eq \"www.hitsbyencore.com\")" &&
      one(one(one(one(cloudflare_ruleset.www_to_apex).rules).action_parameters).from_value).status_code == 301
    )
    error_message = "www must permanently redirect to the apex."
  }
}

run "www_served_directly_without_redirect" {
  command = plan
  variables {
    www_redirect = false
  }
  assert {
    condition     = length(cloudflare_ruleset.www_to_apex) == 0 && contains(keys(cloudflare_record.marketing), "www.hitsbyencore.com")
    error_message = "Without the redirect, www must still point at Pages and no ruleset is created."
  }
}

run "wrong_zone_is_refused" {
  command = plan
  override_data {
    target = data.cloudflare_zone.marketing
    values = {
      name       = "example.com"
      account_id = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
      status     = "active"
      paused     = false
    }
  }
  expect_failures = [data.cloudflare_zone.marketing]
}

run "app_hostname_cannot_be_marketing" {
  command = plan
  variables {
    app_hostname = "www.hitsbyencore.com"
  }
  expect_failures = [data.cloudflare_zone.marketing]
}
