# Encore Terraform

Use a separate encrypted, locked S3 state for each of the AWS, primary Cloudflare, marketing Cloudflare, edge Cloudflare and legacy Cloudflare roots. Do not point one root at another root's state.

- **[`aws/`](aws/)** describes the ECS app and PostgreSQL services, network, EFS storage, ECR retention and signing profile. Secrets Manager containers are read-only metadata lookups. ECS retrieves secret values at task launch; Terraform does not manage secret versions.
- **[`cloudflare-demo/`](cloudflare-demo/)** describes the primary DNS record, Access application, named reviewer policy and tunnel ingress for `dancewithencore.com`. The dedicated tunnel is a metadata lookup, not a managed tunnel. The separate visitor approval policy is not managed here. Do not add approver addresses to Terraform inputs, plans or state.
- **[`cloudflare-marketing/`](cloudflare-marketing/)** owns the marketing hostnames: it attaches `hitsbyencore.com` and `www.hitsbyencore.com` to the `hitsbyencore` Cloudflare Pages project, points both at it with proxied CNAMEs and can permanently redirect `www` to the canonical apex (`www_redirect`). The `marketing-pages` GitHub workflow publishes the site; this root never uploads content and never manages `app.hitsbyencore.com` (the home tunnel).
- **[`cloudflare-edge/`](cloudflare-edge/)** owns zone-wide security for `hitsbyencore.com`: TLS settings (Full strict, HTTPS only, TLS 1.2 minimum, TLS 1.3, no 0-RTT, no HTML-rewriting or script-injecting features, WebSockets on for chat), DNSSEC, CAA records limited to Cloudflare's certificate authorities, WAF custom rules (scanner probes blocked; GET and HEAD only on the marketing site; the app's methods only on the app), the app API rate limit (per IP, `requests_per_period` requests to `/api/*` in 10 seconds, default 300, blocked for 10 seconds; on the Free plan the rule can match only the path, which only the app serves) and the response security headers. It owns the zone's single ruleset in each of those phases.
- **[`cloudflare/`](cloudflare/)** is the separate legacy root for the `hitsbyencore.com` zone. It refuses to route or gate the marketing hostnames (variable validation and `tests/`), and its Access gate is created only when `domain` names a non-marketing host. Its security headers and DNSSEC moved to `cloudflare-edge`; what remains (the dead tunnel and the apex Access gate) is due for deletion, after which the root is retired. It is not a second owner of the primary edge. Its provider requests a tunnel credential during normal refresh. Do not refresh this root or enable legacy routing or bypass policies as part of reconciliation.
- **[`bootstrap/`](bootstrap/)** describes the state bucket and lock table. Its owning state is unverified; do not recreate or adopt the backend resources as part of reconciliation.

## Reconciliation checks

Initialise with the existing lock file and approved backend settings. Use private inputs and supply `CLOUDFLARE_API_TOKEN` only through the environment, including when planning the AWS root. Keep credentials, private inputs, state and plan artefacts out of Git.

The [reconciliation](https://github.com/jwilliams99/corto-challenge/issues/297) requires a fresh, locked `terraform plan -detailed-exitcode` returning `0` (`No changes`) for each root. An import preview is not a no-change plan. Run only independently reviewed, explicitly authorised CLI imports. Do not run `terraform apply` for this reconciliation.

## Marketing site cutover

Each step that changes Cloudflare or GitHub needs the owner's authorisation for that instance.

1. **Publish.** Add `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` (Cloudflare Pages: Edit) to the `marketing-pages` GitHub environment, which accepts deployments from `main` only and holds `ENCORE_PAGES_PROJECT=hitsbyencore`. A push to `main` touching the site then publishes the Pages production branch; check `https://hitsbyencore.pages.dev`.
2. **Release the apex from the legacy root.** In its private inputs set `domain = ""` and remove the marketing hostnames from `domains`; the root fails validation until this is done. Without refreshing that root, move the apex record out of its state: `terraform state rm cloudflare_record.encore` (done 2026-12-27). The apex "Encore Gate" Access application and its two policies are still in that state; they no longer block the site (the bypass policy admits everyone) and are removed separately with an Access-scoped token.
3. **Attach the marketing hostnames.** Initialise `cloudflare-marketing/` with the approved backend and its private inputs, using a token with Zone Read, DNS Edit and Cloudflare Pages Edit (plus Single Redirect Edit when `www_redirect` is true). Adopt the existing apex record rather than recreating it: `terraform import 'cloudflare_record.marketing["hitsbyencore.com"]' <zone-id>/<record-id>`. Plan, review, then apply. Applied 2026-12-27 with `www_redirect = false` (3 added, 1 changed, 0 destroyed), then with `www_redirect = true` once the token had Single Redirect: Edit (1 added).
4. **Verify.** `https://hitsbyencore.com` returns the marketing site over HTTPS; `https://www.hitsbyencore.com/about` returns the site (or, with `www_redirect`, 301 to `https://hitsbyencore.com/about`); `https://app.hitsbyencore.com` is unchanged.

Run each root's tests with Terraform 1.9 or later: `terraform init -backend=false && terraform test`. They use mocked providers and need no credentials.

## Edge hardening cutover

Each step that changes Cloudflare needs the owner's authorisation for that instance.

1. **Token.** Zone (`hitsbyencore.com`): Zone Read, Zone Settings Edit, DNS Edit, Zone WAF Edit, Transform Rules Edit. For retiring the legacy root, also Account: Access: Apps and Policies Edit, Cloudflare Tunnel Edit.
2. **Move ownership without recreating.** Without refreshing the legacy root: `terraform state rm cloudflare_ruleset.security_headers cloudflare_zone_dnssec.encore` there. In `cloudflare-edge/`, initialise with the approved backend and private inputs, then `terraform import cloudflare_ruleset.security_headers zone/<zone-id>/<ruleset-id>` (the ID is in the legacy state) and `terraform import cloudflare_zone_dnssec.edge <zone-id>`.
3. **Plan, review, apply** the edge root. Then check the app (sign-in, room, chat over WebSockets, playback) and the marketing site still work, `http://` redirects to `https://`, and a probe such as `/.env` is blocked.
4. **Retire the legacy root.** Delete the dead `encore-production-tunnel` and the apex "Encore Gate" Access application in Cloudflare, `terraform state rm` the remaining legacy addresses, and remove the directory.
