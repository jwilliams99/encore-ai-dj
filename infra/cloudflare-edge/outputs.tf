output "waf_rules" {
  value       = [for r in cloudflare_ruleset.waf_custom.rules : r.description]
  description = "The edge firewall rules."
}

output "rate_limit_expression" {
  value       = one(cloudflare_ruleset.app_rate_limit.rules).expression
  description = "What the rate limit matches."
}
