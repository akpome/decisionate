# Marketing and application domain routing

## Audit and behavior

The same Next.js 16 project serves all three primary domains. Previously,
`app/page.tsx` always rendered the marketing page and `proxy.ts` skipped Clerk
for `/` on every hostname. Marketing sign-in and signup links were relative.
There were no hostname redirects or rewrites in `next.config.ts`.

The existing proxy now applies these rules to the primary product only:

| Request | Result |
| --- | --- |
| `https://decisionate.ca/` | Existing marketing page, without an auth requirement |
| `https://www.decisionate.ca/<path>?<query>` | 308 permanent redirect to the same path/query on `decisionate.ca` |
| `https://app.decisionate.ca/`, signed out | 307 redirect to `/sign-in` on the app domain |
| `https://app.decisionate.ca/`, signed in | 307 redirect to `/auth/redirect` on the app domain |
| Old auth, onboarding, dashboard or platform-admin paths on the apex | 307 redirect to the same path/query on the app domain |
| Protected paths on the app domain | Existing Clerk protection and workspace authorization |

## Root-level application URLs

Navigation uses `/connections`, `/decisions`, `/datasets`, `/dashboards`,
`/business-analysis`, `/weekly-reports`, `/relationships`, `/forecasts`, `/alerts`,
`/action-needed`, `/budget-planner`, `/entity-matching`, `/settings`, `/billing`
and `/help`. The main dashboard remains `/dashboard`. Detail URLs keep their
resource hierarchy, for example `/decisions/6` and `/datasets/104`.

`lib/application-routes.ts` is the shared route map. The existing Clerk proxy
protects these URLs and then explicitly rewrites authorized requests to the
existing `app/dashboard/...` pages. Document requests and RSC navigation/prefetch
requests use this same destination; they do not rely on a later configuration
rewrite resolving the public alias. Clerk decorates the rewrite with its verified
authentication headers, and Next.js forwards the Flight headers and cache key.
The configuration rewrites remain consistent with this map. This preserves the
shared dashboard layout and workspace permission checks without duplicating
pages. The shell normalizes
internal and visible paths so active navigation and restricted workspace states
remain consistent.

Old `/dashboard/...` links permanently redirect to their canonical URLs with
query parameters intact. `/dashboard/reports/weekly` and `/reports/weekly` both
redirect to `/weekly-reports`. Safe authentication returns accept both formats
and normalize old destinations before sign-in or onboarding. New email links,
Stripe return URLs and connector OAuth frontend returns use the clean paths;
the backend API paths, OAuth callback endpoints and Stripe webhooks are unchanged.
The same paths work on existing branded portals without enabling new hosts or
changing their identity, billing or email configuration.

Business Analysis and its tools use `/business-analysis` and child paths such
as `/business-analysis/impact`. Both `/reports/...` and `/dashboard/reports/...`
bookmarks permanently redirect to those destinations, preserving report IDs,
workspace selections and analysis-job parameters. Backend report API routes
and saved report identities are unchanged.

The existing `/auth/redirect` resolver still chooses an authorized workspace,
onboarding or platform administration. The proxy never chooses a workspace or
grants access based on a hostname. App-root redirects are private and uncached.

Old invitation links with a valid absolute `redirect_url` on the previous host
are converted to safe relative application paths before crossing hosts. Workspace
IDs, checkout parameters and OAuth return parameters are preserved. External or
unsafe return destinations remain rejected by the existing auth flow.

Marketing navigation, trial buttons, footer and policy sign-in links explicitly
use `https://app.decisionate.ca/sign-in` and `/sign-up`. Authentication's internal
links, password recovery, logout and post-auth destinations remain relative to
the app host. Root routing does not capture API handlers, shared links or Clerk
callbacks. Static assets retain the existing proxy exclusions.

No application IDs, credentials, user records, subscriptions,
workspaces or connector registrations are changed. This does not add a Vercel
project or Clerk instance. The existing hosted-portal branch runs first;
`*.decisionate.app`, other custom hosts, previews and localhost do not receive
these primary-host redirects. Custom-domain white labeling is not enabled.

## Deployment requirements

### PWA placement

Only protected workspace pages on `app.decisionate.ca`, such as `/dashboard`,
`/connections` and `/decisions`, advertise the Decisionate manifest and initiate
service-worker registration. The manifest and Apple standalone metadata belong
to the dashboard layout, not the shared root layout. Sign-in, signup, password
recovery, onboarding, shared links and marketing pages do not advertise an
installation. The client suppresses `beforeinstallprompt` outside workspace
routes, including after client-side navigation. The manifest endpoint still
rejects the apex and `www` hosts.

Workspace-branded manifests retain the existing `/dashboard` app identity and
start URL, `/` scope and root-level application shortcuts. Narrowing the scope
to `/dashboard` would exclude `/connections` and the other root-level routes.
Signing out does not unregister an existing installation or erase its caches.
Browser-controlled menu commands, cached install badges and "open installed app"
controls cannot be forcibly removed by site code; check fresh tabs after a
deployment, not just a tab that still has the previous layout loaded.

The client cleanup and replacement worker remove only old `decisionate-pwa-*`
caches and Decisionate's `/sw.js` registration on marketing origins. They do not
clear cookies, local storage, sessions, or other workers. The replacement script
must remain available for old registrations to retire themselves. A Vercel
domain-level `www` redirect can prevent a worker on that old origin from fetching
the replacement script; its browser site data may need manual removal.

Previously installed apps or home-screen shortcuts cannot move between origins
or be uninstalled by the website. Remove an old marketing-domain installation
and install again from `https://app.decisionate.ca`.

### Vercel

At the time of this audit, `https://decisionate.ca/` returned an HTTP 308 to
`https://www.decisionate.ca/`. Remove that existing domain redirect **before
deploying** the proxy change; otherwise apex-to-www and www-to-apex form a loop.
Both apex and app must serve the project directly, not redirect to another host.

- Keep `decisionate.ca`, `www.decisionate.ca` and `app.decisionate.ca` assigned
  to this same project with valid HTTPS certificates.
- Remove any dashboard-level redirect from `decisionate.ca` to `www` or from
  `app.decisionate.ca` to the marketing host. Those would conflict with the proxy.
  A `www`-to-apex redirect is compatible; the proxy also implements it.
- Keep the current Clerk publishable/secret keys and Railway API URL. Do not set
  `NEXT_PUBLIC_PORTAL_ID` or create another backend application for the app host.
- If explicit Clerk route variables are used, keep them relative:
  `NEXT_PUBLIC_CLERK_SIGN_IN_URL=/sign-in` and
  `NEXT_PUBLIC_CLERK_SIGN_UP_URL=/sign-up`. The existing provider/card props keep
  successful authentication at `/auth/redirect` and logout at `/sign-in`.
- Let Vercel manage deployment IDs. Do not manually define `NEXT_DEPLOYMENT_ID`
  with a commit SHA or fixed value in project settings. Preview, production and
  redeploys of the same commit need distinct deployment IDs; reusing the SHA
  causes an "already exists in this project" deployment failure. The Next.js
  configuration no longer overrides Vercel's ID. Railway/standalone builds still
  accept an explicit ID or use the Railway commit SHA for asset versioning.

### Existing Clerk production instance

- Keep the same production instance, keys, Frontend API hostname and JWT issuer.
  Moving the UI to a subdomain does not require a new identity store.
- In the instance's application-path settings, point the application/home URL to
  `https://app.decisionate.ca`, sign-in to `https://app.decisionate.ca/sign-in`,
  and signup to `https://app.decisionate.ca/sign-up`.
- If a subdomain allowlist or allowed redirect origins is configured, include
  `app.decisionate.ca` / `https://app.decisionate.ca` as appropriate for that
  setting. Check that email-verification and password-recovery links use the
  intended application paths.
- Do not replace existing social-login callback URLs merely because the UI moved;
  keep the Clerk callback endpoints already configured with those providers.

Clerk documents shared production sessions across subdomains of a configured
root domain: [production deployment](https://clerk.com/docs/guides/development/deployment/production).
See [redirect URL configuration](https://clerk.com/docs/guides/development/customize-redirect-urls)
for the distinction between sign-in paths and post-auth destinations.

### Existing Railway settings, without changing hosting

The backend must recognize the app origin as the **existing** default application,
not as a white-label application. If it is not already allowed, add
`https://app.decisionate.ca` to the existing `CORS_ALLOWED_ORIGINS`, preserving
other approved origins. For example, the primary production entries are:

```dotenv
CORS_ALLOWED_ORIGINS=https://decisionate.ca,https://www.decisionate.ca,https://app.decisionate.ca
DECISIONATE_WEB_APP_URL=https://app.decisionate.ca
```

The second value makes new invitations, billing returns and worker-generated
application links point directly at the app. Keep API, scheduler and worker
references consistent. Old links still redirect through the compatibility rules.
Do not change `DECISIONATE_APPLICATIONS`, JWT issuer/JWKS, Stripe customer/price
IDs or connector credentials. Connector OAuth callbacks and Stripe webhooks stay
on their existing Railway endpoints. No Railway deployment settings were changed
by this repository patch.

## Search and sharing

The canonical public website is `https://decisionate.ca`. The homepage, live demo,
security, privacy and terms pages have distinct titles and descriptions, canonical
URLs, Open Graph metadata and Twitter sharing cards. `/social-preview.png` is a
1200 by 630 branded preview generated from the local logo, with no external image
or font request at render time. The homepage emits Organization, WebSite and
SoftwareApplication JSON-LD. No ratings, customer counts or prices are invented.

`/sitemap.xml` lists only those five canonical public URLs. It contains neither
workspace routes nor query-string variants and does not fabricate fresh
modification dates on each request. `/robots.txt` advertises that sitemap only
on the production marketing host. Neither endpoint needs Clerk sign-in.

Root metadata defaults to `noindex, nofollow`. Only explicitly approved public
pages on the marketing host opt into indexing. App, sign-in, shared-dashboard,
hosted-portal and preview pages remain noindex; the app host also sends an
`X-Robots-Tag` response header. Pages remain crawlable so crawlers can read the
noindex directive; robots rules exclude API, Clerk proxy and sample-data paths.
Neither robots nor noindex is an access-control mechanism.

After deployment:

1. Verify the `decisionate.ca` property in Google Search Console and Bing
   Webmaster Tools. DNS verification needs no code configuration. For HTML-tag
   verification, set `GOOGLE_SITE_VERIFICATION` and/or `BING_SITE_VERIFICATION`
   to the provider's token in the Vercel production environment and redeploy.
   These public verification tokens are emitted only on the marketing site.
2. Submit `https://decisionate.ca/sitemap.xml` and inspect the homepage's rendered
   canonical URL, indexing status and structured data with the providers' tools.
3. Monitor indexing and Core Web Vitals after real traffic accumulates. These
   technical changes do not guarantee indexing, rich results or ranking.

Client-side English/French translation does not create distinct crawlable language
URLs, so no alternate-language URLs are invented. Legal text, prices and product
claims remain unchanged by this SEO work.

References: [Google's noindex guidance](https://developers.google.com/search/docs/crawling-indexing/robots-meta-tag),
[sitemap guidance](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap),
and [browser installation criteria](https://web.dev/articles/install-criteria).

## Optional GA4 website analytics

1. In Google Analytics, open **Admin > Data streams** and use a Web stream for
   `https://decisionate.ca`. Copy its public **Measurement ID** (`G-...`), not a
   property ID or a Measurement Protocol secret.
2. Turn off **Enhanced measurement** for that stream and do not add a separate
   Google tag or Tag Manager container for the same measurement. The app sends
   its own page views, so automatic history tracking can double-count or
   include URLs the app does not send. Keep this stream separate from any app
   or customer analytics property.
3. Set `GA4_MEASUREMENT_ID` in the Vercel **Production** environment and deploy.
   Leaving it unset disables the banner and tracking. No Railway or Clerk
   settings change.
4. In a clean browser, open the marketing site and verify that Google receives
   no requests when you decline. Use **Cookie settings** to allow analytics and
   verify `page_view`, `live_demo_click`, and `start_trial_click` in Google
   Analytics Realtime or Tag Assistant. The trial event measures a button
   click, not a completed account signup. Reopen **Cookie settings** and decline
   again to verify collection stops. The app, auth pages, share links and agency
   domains should send none of these events.

See [Google's manual page view guide](https://developers.google.com/analytics/devguides/collection/ga4/views)
and [Google's consent mode overview](https://developers.google.com/tag-platform/security/concepts/consent-mode).

## Optional GA4 usage inside the app

App usage is independent of the marketing tag. Create a separate GA4 Web
stream for `https://app.decisionate.ca` so its events can be distinguished from
site acquisition. In the stream's **Measurement Protocol API secrets**, create
a secret. Set `GA4_PRODUCT_MEASUREMENT_ID` and `GA4_PRODUCT_API_SECRET` on
Railway's **decisionate-api** service. Keep the secret out of Vercel, Git and
the browser. Both variables are required; no migration or worker is needed.

After deployment, sign in at `app.decisionate.ca` and open **Usage analytics**
at the bottom of the sidebar. If it says **not configured**, check both
variables on the production API service and deploy the changes. If the
availability check failed, use **Check again**. The preference cannot enable
tracking until the API confirms configuration.
In GA4, create an event-scoped custom dimension called **Decisionate tool** with
event parameter `tool` to compare activity between tools in Explorations.
Use these event names:

- `product_screen_view`: a tool or screen was opened.
- `dataset_imported`: a file, link or practice dataset finished importing.
- `analysis_previewed`, `relationship_previewed`, `budget_previewed`: a preview returned.
- `forecast_generated`: the selected forecast returned.
- `report_saved`, `weekly_report_saved`, `decision_created`: a save or creation completed.

The app uses [GA4 Measurement Protocol](https://developers.google.com/analytics/devguides/collection/protocol/ga4)
without loading Google's tag in a workspace. Some traffic attribution and
Realtime reports can be incomplete with server-only events; verify the event
names in GA4's Events report. This setup does not link marketing visits to
specific app users or identify a customer by name.

## Verification

Automated frontend tests cover public/apex routing, permanent `www` redirects,
signed-in/out app-root routing, legacy links, invitation account switching,
private dashboard protection, callback/recovery route reachability, static-asset
exclusions, hosted-portal behavior and rendered marketing links. Authentication
states in these tests are mocked; they do not prove a live Clerk session works.
The navigation regression tests also exercise the installed Next.js proxy/Flight
adapter and Clerk response decoration with fixture session states, including all
root aliases, nested paths, hosted portals and preservation of query parameters.

After deployment and configuration, verify in an incognito browser:

1. Apex landing page and `www` redirect, including a URL with query parameters.
2. App root while logged out; email/social sign-in; app root after signing in.
3. Signup, email verification, password recovery and logout to app `/sign-in`.
4. Direct authorized dashboard links and denial of an unauthorized workspace.
5. A client invitation, including switching from an unrelated signed-in account.
6. An existing connector OAuth round trip and Stripe's supported billing test
   procedures, including return links and signed webhooks.

Provider emails, live credentials, billing and third-party OAuth transactions
must be checked in the configured environment; do not report route tests as
completed live provider tests.

For the root-URL migration, also check direct navigation to `/connections`,
`/decisions/6`, `/business-analysis`, `/weekly-reports` and `/settings`, their corresponding
old `/dashboard/...` bookmarks, browser Back/Forward, and the selected sidebar
item. No additional Vercel or Clerk configuration is required if the existing
app host is already configured as above; deploy both web and API changes so
newly generated links use the new paths immediately.
