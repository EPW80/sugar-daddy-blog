# Sugar Daddy development

The application follows layout 1a in [the original handoff](README.md). It uses
vanilla HTML, CSS and JavaScript with Vite for development and static builds.
The original `reference/`, artwork, tokens and supplied screenshots are retained.

See [Sugar Daddy workflows](docs/WORKFLOWS.md) for PR review, release
approval and the status of each workflow gate.

## Run and verify

Use Node 24 (`nvm use`), then:

```sh
npm ci
npm run dev
```

Open http://127.0.0.1:5173. Without an email backend, homepage newsletter links show
“Sign-up coming soon.” Ordinary clicks open the dialog. Opening the link in a new tab
or following it with JavaScript disabled reaches the dedicated `/inner-circle/` page.

For a design demo, copy `.env.example` to `.env.local`, set `VITE_SIGNUP_DEMO=true`,
and restart Vite. The page identifies demo mode; its completion screen confirms
that no email was sent and no subscription was created. To use a real integration,
set `VITE_SIGNUP_ENDPOINT` instead. A configured endpoint takes precedence over demo.
For builds, export the signup settings explicitly in the shell. Local Vite env
files can configure the dev server. Builds default to signup unavailable.

```sh
npx playwright install chromium webkit  # once per environment
npm run lint                           # Biome lint + format check (no writes)
npm run format                         # apply Biome formatting and safe lint fixes
npm run check:secrets                  # scan tracked files for credential patterns
npm run preflight -- origin/main       # scan tracked files, check committed branch and route review
npm run check                          # lint, secret scan, Worker tests, Chromium + WebKit suites
npm test -- --project=chromium          # Chromium only; still builds fresh output
npm run test:ui                         # interactive runner; also uses a fresh build
npm run build                          # deployment output in dist/
npm run preview                        # inspect deployment output locally
npm run smoke:routes -- http://127.0.0.1:4173  # checks a running preview or staging host
npm run perf                           # isolated mobile benchmark, traces, screenshots and budget gate
npm run perf:check                     # same benchmark; fails on a budget regression
```

### Projects analytics

The Projects links use `utm_source=sugar_daddy`, `utm_medium=referral`,
`utm_campaign=projects`, and a separate `utm_content` for each app. To enable
Plausible after review, turn on outbound link measurement in the Plausible site
settings and export its site script URL as `SD_PROJECTS_PLAUSIBLE_SCRIPT` when
building. Use a separate site configuration for analytics testing in staging.
The script runs only on `/projects/`; the same setting adds the disclosure to
the privacy notice. Clear the setting and rebuild to turn analytics off.

Use the Outbound Link goal grouped by destination to report app referrals. Keep
purchase or task activity counts with the app that records them.

See the [Sunday Reset launch notes](docs/SUNDAY-RESET-LAUNCH.md) for checkout,
newsletter and reporting setup.

Tests build the editorial preview in a separate directory from `dist/` with an empty
endpoint and demo disabled. Tests that need demo explicitly call `SDSignup.init({ demo: true })`;
API tests mock the endpoint. The runner starts its own server on port 4173 and fails
if it is occupied instead of reusing an unrelated or stale process. Traces and failure
screenshots are in ignored `test-results/`; the HTML report is in `playwright-report/`.

For a Linux CI machine, install browser system dependencies as part of setup:

```sh
npm ci
npx playwright install --with-deps chromium webkit
CI=1 npm run check
```

Upload `test-results/` and `playwright-report/` as CI artifacts even on failure.
Installing system dependencies may require administrator access; they are not app
runtime requirements. Use the browser versions installed by the pinned Playwright
package.

On a local Linux machine, WebKit also needs system libraries. If it fails with "Host
system is missing dependencies", run `sudo npx playwright install-deps webkit`. On
Ubuntu 24.04 this installs:

```sh
sudo apt-get install libevent-2.1-7t64 libgstreamer-plugins-bad1.0-0 libavif16
```

Package names vary by distribution; Playwright's error lists the ones it needs. Without
administrator access, run `npm test -- --project=chromium` locally and leave WebKit to CI.

## Source ownership

| Path | Purpose |
| --- | --- |
| `index.html` / `src/intro.css` | Homepage, intro controller and animation, section catalog, modal and footer |
| `inner-circle/index.html` | Standalone signup with a persistent skip-link target |
| `privacy/index.html` / `terms/index.html` | Privacy notice, terms and the non-subscriber contact route |
| `404.html` | Recovery page built for static hosting |
| `src/main.js` | Build-time settings, public QA API and analytics adapter |
| `src/signup-modal.js` | Submission, validation, modal lifecycle and suppression |
| `src/styles.css` / `src/fonts.css` | Application layout and local font faces |
| `tokens/` | Source CSS design values and matching token JSON |
| `assets/` | Original SVG placeholders, packaged by Vite from HTML references |
| `public/` | `_headers`, favicon, social image and font licences copied into deployments |
| `reference/` / `screenshots/` | Original design resources, excluded from production |
| `tests/` | Full Chromium suite, shared WebKit flows and mobile signup checks |
| `scripts/performance.mjs` | Repeatable mobile benchmark, traces, screenshots and budget gate |
| `scripts/smoke-routes.mjs` | Route, metadata, health and header checks against a running host |
| `scripts/check-secrets.mjs` | CI secret-pattern scan over tracked files |

Stylesheets are linked directly in HTML, so reading and recovery layouts still work
when the application script fails. Forms start with a disabled fieldset, a POST
method, and visible reload instructions. Handlers are installed before controls are
enabled. An unavailable or failed initialization cannot submit an email in a GET URL.
Change the application sources while retaining the original reference for comparison.
Update both token formats when changing shared design values.

## Signup API contract

```dotenv
VITE_SIGNUP_ENDPOINT=/api/newsletter/subscribe
VITE_SIGNUP_DEMO=false
```

These are public, build-time values; restart or rebuild after changing them. Keep ESP
credentials on the server. The Cloudflare Worker implements this endpoint on the website
origin. Use the Cloudflare preview to exercise the Worker and Vite's standalone preview
to inspect the static site.

The client sends:

```http
POST /api/newsletter/subscribe
Content-Type: application/json
Accept: application/json

{"email":"reader@example.com","source":"homepage-popup","page":"/"}
```

The source and page pairs are `homepage-popup` with `/` and `inner-circle-page`
with `/inner-circle/`. The standalone HTML alias uses the same canonical page value.
A filled `website` honeypot is rejected before Mailchimp is contacted.

| Response | Client behavior |
| --- | --- |
| 202, `Content-Type: application/json`, JSON object with `ok: true` | Confirmation view, popup suppression timestamp and success event. New, pending, subscribed, and successfully resubscribed contacts all receive this same response so the endpoint does not reveal list membership. |
| 409 with `code: "resubscribe_required"` | Truthful “previously removed” message. No success view or suppression timestamp. |
| 422 | Address rejection message; field marked invalid |
| 429 | Wait-and-retry message with the delay when `Retry-After` provides seconds. The address is preserved. |
| 503 with `code: "disabled"` | Sign-up unavailable; form disabled until redeploy |
| 503 with `code: "provider_unavailable"` or `code: "unavailable"` | Temporary retry message. The address is preserved. |
| Redirect, HTML, empty/malformed JSON, missing or false acknowledgement, other failures | Generic retry message. The address is preserved. |
| No response within 15 seconds, including a stalled response body | Timeout message; form enabled for retry |

An empty 204 response is not an acknowledgement under this contract. API/network errors do not
incorrectly mark the address as invalid. Validation occurs on submit and clears as the reader
types. The input becomes read-only during submission to keep the visible address consistent
with the request being sent. Reinitialization cancels outstanding API or demo work.

A successful response means the double-opt-in confirmation was accepted for delivery. When
Mailchimp reports `Member Exists`, the Worker looks up the member: subscribed/pending members
receive the same 202, unsubscribed/cleaned members are patched back to `pending`, and an
unmailable record returns the resubscribe-required error rather than a false success.
Provider failures are refunded from the IP/email rate-limit counters so transient outages do
not lock a reader out. A request rejected by the email limit releases its IP attempt and
preserves the email counter and `Retry-After`. If the refund write fails, the Worker logs
the request ID and returns the same `429`. “Use a different email” opens a blank form while
preserving popup suppression for the current browser.

### Live signup launch gate

1. Approve the newsletter provider and the consent copy.
2. Replace the placeholder `@sugardaddy.example` addresses in `/privacy/` and
   `/editorial-standards/` with monitored inboxes, and obtain legal approval for the privacy
   notice and terms.
3. Configure staging with server validation, IP/email rate limits, bot protection,
   consent recording and the provider integration.
4. Submit a staging request through the signup form to a test inbox. Verify the
   email arrives, follow its link, and confirm the provider marks the address opted in.
   Add one already-subscribed and one unsubscribed test address; the duplicate must return
   the same acceptance response, and the unsubscribed address must receive a fresh
   confirmation or a truthful resubscribe message.
5. After those checks pass, set `SD_PRODUCTION_DOMAIN` and rebuild with the production
   `VITE_SIGNUP_ENDPOINT`. Run `npm run smoke:routes -- <origin> --cloudflare
   --signup-enabled --editorial=published` and check the security headers with `curl -I`.

## Homepage intro

The Pulse plays on the first eligible homepage load per tab session. Use
`?sd_intro=1` to replay it or `?sd_intro=0` to bypass it. Reduced motion bypasses
both modes, and normal links to a section open directly at the anchor. The
homepage is immediately usable without JavaScript. The inline controller keeps
the skip controls and 4.6-second fallback available independently of the app
bundle. [Intro handoff and storyboards](sugar-daddy-intro-handoff/README.md)

Homepage integrations can await `window.SDIntro.done` before opening UI that
would interrupt playback. `window.SDIntro.playing` reads the current state,
`window.SDIntro.skip()` skips during playback, and `sd:intro-done` is dispatched
once on `document` when the intro finishes or is bypassed. The signup controller
waits for completion before honoring popup triggers.

## Popup rules and integration

Configured or explicit-demo pages open automatically once the reader scrolls 40% of the
scrollable page height, on every viewport. This replaces the handoff's 1.5-second desktop
delay (README §6) so desktop and mobile share one engagement rule; mobile still presents a
bottom sheet. Subscription and 14-day dismissal suppression are rechecked immediately
before automatic opening; another tab's storage changes reschedule or cancel pending
triggers. Automatic opening occurs at most once per visit: a `sessionStorage` marker
(`sd_signup_session_v1`) keeps a reload in the same tab from showing it again, even if the
reader left without closing it. A new tab or browser session counts as a new visit. Explicit
clicks always open the dialog, including when unavailable.

`?sd_popup=0` disables automatic opening. `?sd_popup=1` forces it on load on any viewport,
ignoring suppression, the visit marker and availability so QA can inspect unavailable UI.

```js
window.SDSignup.open();
window.SDSignup.close();
window.SDSignup.reset(); // clears timestamps, the visit marker and form, unless submitting
window.SDSignup.init({ demo: true }); // explicit demo; no real conversion
window.SDSignup.init({
  endpoint: '/api/newsletter/subscribe',
  scrollRatio: 0.4,
  suppressDays: 14,
  source: 'homepage-popup',
  onEvent(name, props) { /* forward to analytics */ },
});
```

`init` replaces the controller and listeners, resets the form view and ignores old results.
The default adapter dispatches `sd:analytics` events on `window` with `{ name, props }`
in `event.detail`. Events are `signup_modal_open`, `signup_modal_close`,
`signup_submit_success`, `signup_submit_error`, `signup_unavailable`, and the separate
`signup_demo_complete`.
No email is included in event props or localStorage. Only suppression timestamps are
persisted under `sd_signup_v1`; demo completion does not set `subscribedAt`.

Automatic opening focuses Close. A click focuses the input if available, otherwise Close.
The dialog traps focus, restores it on dismissal, and respects reduced motion. Success
focuses its heading. Changing addresses focuses the empty email field. The standalone
skip link targets the main landmark in both views.

## Hosting and remaining content

Serve `dist/` at the domain root with directory indexes for `/inner-circle/`, and redirect
`/inner-circle` to `/inner-circle/` (most static hosts do this by default). Configure
unknown page requests to return `dist/404.html` with HTTP 404 while keeping the original
URL. Do not rewrite missing assets or API requests to successful HTML responses. Local
Vite development and preview already provide these recovery semantics. Run
`npm run smoke:routes -- <base-url>` against local preview or the staging origin.
It checks the core pages, privacy and terms, the redirect and query string, the recovery
page and stylesheet, robots/sitemap presence, and missing asset and API routes. With
`--cloudflare` it also checks the health endpoint, signup API responses and security
headers; with `--staging` it requires `noindex` on every public page. The command exits
nonzero if a check fails.

The section menu links to the five catalog cards. A card with a story is one link, stretched
over the artwork; a card without one says so and does not respond. When nothing is published, the
`<!-- editorial:catalog-empty -->` slot points to the free checklist and sample letter, and an
unavailable signup dialog links to the sample too. Every page repeats the same footer; a test compares them.
Local development uses a synthetic Sanity
fixture. Builds default to `SD_EDITORIAL_MODE=hidden`, which skips Sanity and omits editorial
routes and entry links. Set `SD_EDITORIAL_SOURCE=fixture` explicitly for an offline preview or
a fixture-backed published build. Deployments that include editorial content use
`SD_EDITORIAL_SOURCE=sanity` and a private build-time dataset.

## Editorial content and Sanity Studio

Install and build the Studio separately:

```sh
npm ci --prefix studio
npm run check --prefix studio
npm run dev --prefix studio
```

The [hosted Sugar Daddy Studio](https://sugar-daddy-editorial.sanity.studio/) uses the
project's `editorial` dataset. Set
`SANITY_STUDIO_PROJECT_ID` and `SANITY_STUDIO_DATASET` for another project or for a scratch
dataset. Authenticate with a project member account. Studio configuration contains only the public
project and dataset identifiers. The site's build client and write credentials live outside Studio.

The Publishing tab groups publication date and search metadata for issues and articles. For
articles it also includes the byline, sources, medical review and corrections. Article and issue
lists display the publication date and can be sorted newest first. Add articles to an issue's
Stories list before choosing its lead so the picker can show the eligible articles.

Run `npm run editorial:import` to extract and validate the pinned source without contacting Sanity.
Check the nine document IDs, the lead story, story order and review flags before loading content.
Set `SANITY_PROJECT_ID`, `SANITY_DATASET` and a temporary `SANITY_WRITE_TOKEN` for a **private**
scratch dataset, then run `npm run editorial:import -- --apply`. Re-run it and expect nine existing
documents. A clone needs the pinned source commit in its Git history. Use `--output` with a new
private filename to inspect the converted document bodies if needed. Repeat for the intended
editorial dataset once the import is approved. The importer preserves existing editor changes and
checks incoming IDs and type-and-slug pairs for collisions before creating drafts. Revoke the
write credential when finished.

Run `npm run editorial:seed` to validate two draft articles, one each for Daddy Issues and Sugar Coat,
against the imported sections without contacting Sanity. Then run `npm run editorial:seed -- --apply`
with the same variables after the import. Expect two imported documents, then two existing documents on
a re-run. The copy is draft material: before publishing, editors review it, add the publication date
and record the qualified reviewer on the burnout article. The homepage card for a section the current
issue does not cover links to that section's newest article.

Set `SD_EDITORIAL_MODE=preview` and select the staging build mode for real drafts. The build uses
the Sanity drafts perspective and validates the rendered route inventory. For a production artifact,
set `SD_EDITORIAL_MODE=published` and `SD_PRODUCTION_DOMAIN`. The published build ignores draft
edits and validates required fields before generation. Both modes verify the dataset is private
before submitting a single projected query to the uncached Sanity API for current revisions. The
projection keeps the fields used by validation and rendering, including complete Portable Text,
references and nested objects. Hidden and fixture builds make zero Sanity calls. Install separate
read credentials for staging and production.

Editors publish section records first, then reviewed articles, then the issue. Add the publication
date, sources and approved byline. If the article contains medical guidance, record the qualified
reviewer's name, credentials and date, and confirm approval covers the article revision being issued.
Use a dated correction entry when the substance changes. Rebuild and deploy after each approved
publish, correction or withdrawal. To withdraw a required issue story, publish the revised issue
with a valid lead and story list before unpublishing the article. Verify the old URL and incoming
links are gone after deploying. To roll back, redeploy a known approved Worker version and verify
its routes. Choose a version that respects any withdrawals already in force.

## Launch metadata and headers

Staging builds (`--mode staging`) add `noindex` to every page and emit a disallowing
`robots.txt`. Do not reuse the production domain for staging. A published production build
requires `SD_PRODUCTION_DOMAIN`; without it the build fails rather than emitting incorrect
canonical URLs. A `*.workers.dev` value, such as `sugar-daddy.<subdomain>.workers.dev`,
serves production on the Worker's own `workers.dev` URL and attaches no custom domain.
When the domain is set, the build injects canonical, Open Graph, Twitter
card and favicon metadata, and emits `robots.txt` and `sitemap.xml` from the pages actually
included in that editorial mode. Preview and local builds omit the sitemap and disallow
crawling. With the domain set, the home page, articles, issues and section pages also carry
schema.org JSON-LD: `WebSite` on the home page, `Article` with its breadcrumb, sources and any
medical reviewer on articles, and `CollectionPage` on issues and sections. Each section with at
least one story gets a page at `/sections/<slug>/`, linked from its articles' section label.

`public/_headers` is copied into the deployment. It sets `nosniff`, a strict referrer
policy, a restrictive permissions policy, frame denial, HSTS and a CSP limited to
`frame-ancestors`, `base-uri` and `form-action` (no `script-src`, so the inline intro and
fallback watchdog remain valid). Verify it against the Cloudflare preview with `curl -I`.
The privacy and terms pages use placeholder `@sugardaddy.example` contact addresses; replace
them with monitored inboxes and obtain legal approval before launch. `SD_CONTACT_EMAIL` is
not yet a build variable, so the addresses are currently maintained in the HTML.

The site self-hosts seven Latin faces with `font-display: swap`. Barlow is used for headings
and body copy, and Barlow Condensed is used for labels. The homepage and signup page preload
Barlow 400 in regular and italic. Vite rewrites font URLs to hashed assets. Keep `licenses/`
in deployed output. See the
[Fontsource guide](https://fontsource.org/docs/getting-started/install) for package usage;
add appropriate subsets when supporting characters beyond Latin.

## Mobile performance

`npm run perf` builds into ignored `performance-artifacts/site/`, starts a private preview
on port 4180, and closes it afterward. It configures a measurement-only endpoint to observe
form readiness but never submits an address. It leaves deployment `dist/` unchanged.

The custom profile uses a 390×844 viewport, cold cache, 150ms network latency, 1.6Mbit/s
download, 750Kbit/s upload and 4× CPU slowdown. `report.json` contains LCP, FCP, CLS,
font bytes and controller readiness; `*-trace.json` can be opened in Chrome's Performance
panel. Screenshots capture home, standalone signup and the mobile modal. The
home baseline bypasses the intro. A separate first-visit run records
`introReadyMs` from navigation to overlay removal and scroll unlock. Two more runs record
`introSkipToUnlockMs` and `introSkipFocusedMain` for a tap and Escape.

These are local laboratory measurements, not production field metrics or physical-device
validation. See `PERFORMANCE.md` for the recorded baseline and limitations.

## Cloudflare Worker release

Use Node 24.22 or newer within the Node 24 line. The Cloudflare CLI, Cloudflare Vite plugin
and Miniflare are pinned to exact stable versions; upgrade them together. The regular Vite
build and preview still serve the static site from `dist/`. The Cloudflare build produces a
Worker and static assets under `.cloudflare/output/v1/`.

Verify the deployment artifact locally with signup disabled:

```sh
SD_EDITORIAL_SOURCE=fixture SD_EDITORIAL_MODE=preview npm run cloudflare:build -- --mode staging
npm run cloudflare:preview -- --mode staging --port 4182 --strictPort
npm run smoke:routes -- http://127.0.0.1:4182 --cloudflare --editorial=preview
npm run test:newsletter
```

The Worker tests use isolated local D1 and mock provider requests. The local Cloudflare
build uses a placeholder D1 ID when none is configured and signup is disabled.
Enabling signup requires a target D1 UUID, the same-origin newsletter endpoint,
and demo mode off. Disabling signup requires an empty endpoint and demo mode off.

### Automatic staging deploys

Staging deploys are off by default. To turn them on, set the repository variable
`SD_STAGING_DEPLOY_ENABLED=true` (Settings → Secrets and variables → Actions → Variables);
it must be repository-level because the job's condition cannot read environment variables.
When enabled, after lint and tests pass on a push to `main`, GitHub Actions deploys that
revision to `sugar-daddy-staging` and runs route smoke checks against the live staging URL.
The `cloudflare-staging` GitHub environment allows deployments from the `main` branch.
Set `CLOUDFLARE_ACCOUNT_ID`, `SD_D1_DATABASE_ID`, and `SD_STAGING_URL` as environment
variables and store the Cloudflare deployment token as the environment secret
`CLOUDFLARE_API_TOKEN`.

The pipeline builds hidden editorial mode until CMS preview is configured. Enable Cloudflare
Access at the staging Worker level, including static assets and the `workers.dev` deployment
URL. Configure editor access and a CI Service Auth policy. Add
`CF_ACCESS_CLIENT_ID` and `CF_ACCESS_CLIENT_SECRET` as staging environment secrets.
Set the staging variable `SD_STAGING_ACCESS_ENABLED=true` for authenticated smoke tests.
Once the preflight proves anonymous access is blocked, set `SANITY_PROJECT_ID` and
`SANITY_DATASET` as staging variables, store `SANITY_READ_TOKEN` in the staging environment,
and set `SD_STAGING_EDITORIAL_MODE=preview`. Runs record the manifest digest and revision count.
The manifest is kept in the runner workspace and omitted from the public build logs.

To enable staging signup, set
`SD_MAILCHIMP_SERVER` and `SD_MAILCHIMP_AUDIENCE_ID` as staging environment variables
and `MAILCHIMP_API_KEY` and `SIGNUP_LIMIT_KEY` as staging environment secrets. Set
`SD_SIGNUP_ENABLED=true`, then run the CI workflow on `main` or push to `main`.
The workflow uploads both Worker secrets and checks the live signup route.
Set `SD_SIGNUP_ENABLED=false` and rerun CI on `main` to close staging signup.
Apply D1 migrations separately before deploying a change that depends on them.

### Staging and production

Record the approvals, tested revision, recovery steps and verification in the
[release record](docs/WORKFLOWS.md#release-and-recovery). For a manual production deployment,
record written technical-admin approval, the merged PR, and an observer or
private command record before executing the deployment.

1. Select the Sugar Daddy Cloudflare account. Create distinct D1 databases for
   `sugar-daddy-staging` and `sugar-daddy`. Apply the committed schema to the intended
   database with `npx cf d1 migrations apply "$SD_D1_DATABASE_ID"`. The Worker removes
   expired counters daily at 04:00 UTC while signup is enabled; rows left after disabling are
   purged on the next enabled run.
2. Create separate Mailchimp audiences for staging and production. In each, configure
   text fields with merge tags `SDSOURCE` and `SDCONSENT`, with no other required merge
   fields. Set the audience sender and confirmation message, enable the final welcome
   email, and test whether API-created pending contacts receive both messages at the
   appropriate point. Use the real provider's unsubscribe link in the welcome email
   and campaign. Use a reply inbox the editorial team monitors.
3. For the target environment, export `SD_D1_DATABASE_ID`, `SD_MAILCHIMP_SERVER`
   (data center prefix), `SD_MAILCHIMP_AUDIENCE_ID`, and `SD_SIGNUP_ENABLED=true`.
   Set `SD_PRODUCTION_DOMAIN` only for production. Build with
   `SD_EDITORIAL_MODE=preview VITE_SIGNUP_ENDPOINT=/api/newsletter/subscribe npm run cloudflare:build -- --mode staging`.
   For production, set `SD_EDITORIAL_MODE=published` with the production Sanity read credential and
   export `SD_EDITORIAL_RELEASE_FILE` pointing to a private location outside the Worker assets.
   Build once with `npm run cloudflare:build -- --mode production`. Keep the Git SHA and Sanity
   document revisions from the manifest as the release record. Serve that production artifact on
   loopback with `npm run cloudflare:preview -- --mode production --port 4182 --strictPort` and
   run `npm run smoke:routes -- http://127.0.0.1:4182 --editorial=published`. Confirm the approved
   revisions, canonicals, sitemap and absence of drafts. Record its checksum inventory with
   `find .cloudflare/output/v1 -type f -print0 | sort -z | xargs -0 sha256sum > "$SD_EDITORIAL_RELEASE_FILE.sha256"`.
   Verify it with `sha256sum --check "$SD_EDITORIAL_RELEASE_FILE.sha256"` immediately before deploying.
   Keep the same output directory for deploy.
   Build and deploy each mode together because both modes share the output directory.
4. Provide `MAILCHIMP_API_KEY` and a randomly generated `SIGNUP_LIMIT_KEY` as Worker
   secrets. Deploy the matching prebuilt version with
   `npx cf deploy --prebuilt --mode staging --secrets-file /absolute/path/to/secrets.env`.
   Use a separate gitignored or external secrets file for each environment. Leave the
   production custom domain unattached until staging passes and the issue is approved.
5. Run `npm run smoke:routes -- <staging-origin> --cloudflare --signup-enabled --editorial=preview --staging --access` with the Access credentials.
   Test one fresh inbox through the homepage popup and another through the standalone
   form. Verify confirmation, the pending-to-subscribed transition, welcome delivery,
   issue links, first-source attribution across a duplicate, and unsubscribe.
6. After editorial and legal approval, confirm the published revisions match the reviewed release.
   Verify the approved byline and editor bio. Add the final domain to the welcome email links and
   confirm its sender and reply address. Deploy the smoke-tested production build with
   `npx cf deploy --prebuilt --mode production` and the production Worker secrets. Repeat
   `npm run smoke:routes -- <production-origin> --cloudflare --signup-enabled --editorial=published`
   before scheduling the first Sunday letter. Include `--signup-enabled` only when live signup is enabled.

To disable live signup, rebuild and deploy with `SD_SIGNUP_ENABLED=false`,
`VITE_SIGNUP_ENDPOINT=`, and `VITE_SIGNUP_DEMO=false`. Use the current editorial mode
to keep published pages reachable. Review Worker outcomes
and confirmed Mailchimp subscriptions by first source weekly for the first month.

### Welcome email draft

**Subject** Welcome to the Inner Circle

You’re confirmed. Every Sunday we’ll send the training, sleep, and health stories
we think are worth your time. Get started with Issue No. 01. Open with
*The Sunday wind-down* if you have ten minutes tonight.

See you Sunday,

Sugar Daddy Editorial

Link *Issue No. 01* to `/issues/01/` on the production domain and *The Sunday
wind-down* to `/articles/sunday-wind-down/`. Add the Mailchimp unsubscribe link.

### After launch

Invite Ask Daddy questions by newsletter reply once the inbox is staffed. Get
permission for the edited question before publishing, remove identifying details,
and apply the same review standards as articles. Add the public archive after three
issues and add client-side search at 15 published articles.
