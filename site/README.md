# Encore marketing site

`site/` is the independent static website for `hitsbyencore.com` and `www.hitsbyencore.com`. The apex domain is canonical on every page. The site follows the approved people-led homepage concept, with a shared footer and supporting pages. Advanced interactions will follow separately.

From the repository root, run `npm ci` and `npm run build:site`. The build writes `site/dist`, ready for Cloudflare Pages with:

- Root directory: repository root
- Build command: `npm run build:site`
- Build output directory: `site/dist`

The build copies the approved horizontal logos and favicon from `brand/`, together with the generated hero photograph. Edit the layout and page sources in `site/src/`; do not hand-edit `site/dist`. The site uses no runtime API or secrets. DNS and Pages project configuration are outside this scaffold.

The Terms, Privacy and Contact pages contain conspicuously fictional sample operator and contact details. They are temporary draft copy, accepted for this site stage; replace them before relying on these pages as final legal or contact information. Cloudflare Web Analytics is planned but no beacon is included in this build.

The marketing page must not link to `app.hitsbyencore.com`.

## Publishing

The `Publish marketing site` GitHub Actions workflow builds and publishes the site after an eligible change merges to `main`. It can also be run manually against `main`. PR #301 builds a separate Pages preview before merge. The workflow uses scoped Cloudflare Pages API tokens and never reads the Encore app's runtime secrets.

For a pull request preview, configure a separate GitHub `marketing-pages-preview` environment with `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` secrets, plus an `ENCORE_PAGES_PROJECT` variable naming the same Direct Upload project. Give this environment its own Pages Edit token and a required reviewer. The pull request build job has no Cloudflare secrets; the approved publish job downloads only its checked static output. The preview uses a non-production `pr-<number>` branch and is available at `https://pr-<number>.<project>.pages.dev/`. Approving this environment deployment allows a preview without approving or merging the pull request. No custom-domain DNS changes are needed for a preview.

One-time setup:

1. Create a Cloudflare Pages project for **Direct Upload** with production branch `main`. Leave its Git build integration disabled so GitHub Actions is the sole publisher. This project is also used for non-production previews.
2. In the GitHub `marketing-pages` environment, set `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` secrets and an `ENCORE_PAGES_PROJECT` variable containing the exact Pages project name. The token needs **Account → Cloudflare Pages → Edit** for the relevant Cloudflare account.
3. Run `npm run check:publish --workspace @encore/site` after the build to verify all expected pages exist, use the apex canonical URL and contain no application link. The workflow runs this check automatically. The draft legal pages do not block publication.
4. Attach both `hitsbyencore.com` and `www.hitsbyencore.com` as custom domains on the same Pages project. Reconcile any existing apex DNS record that points to the legacy tunnel before cutover, and ensure `www` points to Pages too. Keep `app.hitsbyencore.com` and its tunnel route separate. The site advertises the apex as canonical, while both hostnames can serve it.

The workflow does not create or change DNS records. See [Cloudflare's Direct Upload CI guide](https://developers.cloudflare.com/pages/how-to/use-direct-upload-with-continuous-integration/) and [custom-domain guide](https://developers.cloudflare.com/pages/configuration/custom-domains/) for the account setup.
