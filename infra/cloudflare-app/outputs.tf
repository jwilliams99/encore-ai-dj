output "rate_limit_expression" {
  value       = one(cloudflare_ruleset.app_rate_limit.rules).expression
  description = "What the rate limit matches."
}
