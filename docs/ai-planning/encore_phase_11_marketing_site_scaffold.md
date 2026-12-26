# Encore phase 11 · Marketing site scaffold

Created: 2026-12-26 Australia/Sydney
Approved by: Jason Williams
Approved date: 2026-12-26 Australia/Sydney (owner request to implement repository scaffolding)

## Outcome

Establish an independent, static marketing site for `hitsbyencore.com` and `www.hitsbyencore.com` in this monorepo, ready for Cloudflare Pages deployment.

## Scope

- Add a top-level `site/` npm workspace with a deterministic static build to `site/dist`.
- Use the approved logo and favicon from `brand/` in the generated output.
- Implement the approved, people-led homepage composition with editorial typography, a warm hero photograph, a queue vignette and three product features.
- Add a shared footer with About, Terms of Service, Privacy, Accessibility and Contact pages.
- Add marketing-only GitHub Actions automation to publish the static output to Cloudflare Pages after site changes merge to `main`.
- Publish a Pages preview from the marketing pull request before owner merge approval, so the owner can inspect the live page.
- Use `hitsbyencore.com` as the canonical URL for both Pages custom domains.
- Document the site build command and Cloudflare Pages output directory.

## Boundaries and risks

- Do not change the Encore app, API, Docker deployment, live DNS or Terraform in this phase. A Pages preview project deployment is authorised before the marketing PR merges.
- Do not add application secrets or credentials to the static site or its build output.
- Do not link the marketing page to `app.hitsbyencore.com`, per the owner's direction.
- The approved concept's “Open the app” buttons become in-page navigation because the owner prohibited links to the application.
- Advanced interactions are a later phase; this site is not a production launch.
- Legal pages use conspicuously fictional sample operator and contact details at the owner's request. The owner accepted their temporary publication; replace them before relying on these pages as final legal and contact information.
- Cloudflare Web Analytics is the only planned analytics tool. Do not embed a beacon without a project configuration or claim tracking is active before it is enabled.
- Publishing uses scoped Cloudflare credentials from GitHub secrets. Project creation and cutover of the apex and `www` custom domains are separate one-time setup steps; do not change the existing tunnel or legacy Terraform in this phase.
- Preview deployment uses a separate GitHub environment and a non-production Pages branch. Keep the apex and `www` domains on their current routes until the owner approves the marketing PR.
- Coordinate merge order with branches that also change the root npm workspace files.

## Approved deviation

- **PR:** [#301](https://github.com/jwilliams99/encore-ai-dj/pull/301).
- **Accepted by:** Jason Williams, 2026-12-26 Australia/Sydney.
- **Finding:** The implementation did not commit a red-first automated test cycle before the site code. The [independent review](https://github.com/jwilliams99/encore-ai-dj/pull/301#issuecomment-8090706364) classified this as a high process finding. Its retroactive pre-implementation check failed for the expected missing pages and workflow; the reviewer observed the head pass `npm run check` and `npm run test:e2e`.
- **Decision:** The owner explicitly accepted this process deviation for PR #301. It does not waive the remaining verification, independent review at the current head, owner PR approval or Cloudflare configuration requirements.

## Phase 11 · Static scaffold

- **Status:** 🟡 In Progress
- **Acceptance criteria:** `npm run build:site` generates the approved visual direction, supporting pages and brand assets from committed source; the root workspace resolves `@encore/site`; every footer link resolves within the static output; the output contains no runtime dependency on the Encore API and no link to `app.hitsbyencore.com`. A site-scoped workflow builds and uploads a reviewable Pages preview for the marketing PR and publishes to production after an eligible `main` push.
- **Required validation:** clean `npm ci`, successful site build and output inspection, workflow syntax, `npm run check` and browser checks before push.
- **Merge boundary:** one pull request, independent review by a different model, and owner approval at the current head. The owner explicitly authorised continuous publishing for this marketing site; the workflow requires one-time Cloudflare project and credential configuration.

## Evidence

- 2026-12-26: Owner requested repository scaffolding for the marketing site.
- 2026-12-26: Owner directed that the marketing page must not link to `app.hitsbyencore.com`.
- 2026-12-26: Owner expanded this phase to include a footer and standard supporting pages. Operator identity, contact and tracking details were requested before finalising legal copy.
- 2026-12-26: Owner requested sample identity and contact details, and specified Cloudflare Web Analytics as the only planned analytics tool.
- 2026-12-26: Owner supplied the approved people-led homepage concept and directed implementation to follow it; the no-app-link requirement continues to apply.
- 2026-12-26: Owner requested automated publication to Cloudflare for this marketing site. This authorisation is site-specific and does not cover Encore app deployments.
- 2026-12-26: `npm ci --offline`, `npm run build:site` and byte-for-byte comparison of the built logo and favicon with `brand/` passed.
- 2026-12-26: The initial scaffold's `npm run check` passed with 536 tests, a successful Encore production build and the static site build. The first sandboxed run could not reach local PostgreSQL; the full suite then passed with loopback access.
- 2026-12-26: After the supporting pages were added, `npm run check` passed with 536 tests and `npm run test:e2e` passed the existing browser journey.
- 2026-12-26: The approved homepage was rendered at desktop and mobile widths. Browser navigation to every footer page and in-page section passed; no app link or mobile horizontal overflow was found. Built logo, favicon and hero assets matched their source bytes.
- 2026-12-26: The marketing-only Pages workflow passed `actionlint`. Cloudflare credentials, project creation and domain cutover remain outstanding.
- 2026-12-26: Owner explicitly directed automatic publication on site changes merged to `main` and accepted temporary publication of the visibly fictional legal details. The legal-content deployment guard was removed from scope.
- 2026-12-26: Owner specified `hitsbyencore.com` and `www.hitsbyencore.com` as the marketing site's two public hostnames. The apex is canonical; both custom domains attach to the same Pages project.
- 2026-12-26: Owner requested a live workflow-published preview before approving PR #301. Preview publication is authorised; merge approval and production domain cutover remain separate.
- Independent review and merge remain pending. Record the preview deployment result on PR #301 before requesting owner merge approval.
