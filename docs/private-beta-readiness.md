# Private beta release decision

**Decision: GO for internal testing with test data; NO-GO for real customer data until the gates below pass.** The owner confirmed that the hosted environments are pre-launch. Railway's environment named `production` is the public-facing test installation, not evidence that customers have been onboarded. The findings below describe the original audit, not a customer incident or a security certification.

**Pre-launch release (2026-12-01, Atlantic):** the hardening branch was fast-forwarded onto `main` for the test installation, without a schema migration. Before release, 285 focused authorization, export, sharing, decision, job and configuration tests passed. The candidate's configuration checks passed against the hosted API settings. These checks use test identities; they do not verify a live Clerk user switching workspaces. Before external onboarding, complete the staged sign-in/report/export/share workflow and the database-plus-object recovery drill below.

**Deployment evidence:** revision `89a0a5f5` deployed successfully to Vercel and the Railway environments. The public-facing API reported its database, ingestion worker and analysis worker ready. [Release Checks passed](https://github.com/akpome/decisionate/actions/runs/46782976085). A subsequent dependency scan on this revision flagged the web development dependency `cross-spawn` 7.0.6. The follow-up lockfile selects 7.1.2; the local npm audit then had no findings.

**Recovery status after release:** the owner authorized increasing the existing hosted PostgreSQL volume from 500 to 1,000 MB. Its size and ready state were verified after the in-place change. Railway still rejected both a snapshot and a daily schedule: its API explicitly requires a Pro workspace for these operations on this account. The plan was not changed. There is no separate R2 backup destination yet. The original synthetic PostgreSQL restore is **not** a backup of this installation. Before storing real data, enable provider backups or schedule encrypted logical database backups to a protected destination, back up the R2 bytes separately, and prove they restore together.

Review date: 2026-11-30 (Atlantic). Scope: existing product, no new connectors, no custom-domain launch, no credential rotation. Branch: `hardening/private-beta-checks`. Verified baseline: Railway production API and the successful Vercel production deployment both pointed to `4e76eafae6e70e1581eded52b9735b3ff8e0138a`. The other services' rollout SHAs were not independently verified. Final application/runner and test revision: `fa84970c`.

## Decision register

| Priority | Finding | Disposition and required evidence |
|---|---|---|
| P0 | Some workspace queries admitted the signed-in user's legacy personal records (no workspace ID) in a different authorized workspace. This could mix private evidence into a client report or summary. Ingestion result reads had the same issue. | Fixed in candidate, not in baseline production. Legacy records remain available in their creator's personal workspace only. No destructive migration. Test both intended visibility and absence in foreign results, including decision exports. Before enabling beta: operator reviews whether historical stored snapshots, shared links or emails included unintended records. The change fixes future reads, not previously sent copies. Revoke or regenerate affected shares as appropriate. |
| P1 | Production's default Clerk configuration had a signing key endpoint but no explicit issuer. Signature verification alone is not explicit issuer binding. | Candidate binds the issuer to the operator-configured canonical HTTPS key endpoint, never a claim from the token. Other endpoint shapes require explicit issuer. Signed test tokens cover wrong and missing issuer, expiration, wrong key and configured audience. Check a genuine primary and satellite sign-in in staging before release. |
| P1 release gate | Operator confirmed no production backup or recovery drill. Railway's production Postgres service returned **0 backups, 0 scheduled backups, PITR disabled** on a read-only check. | PostgreSQL synthetic dump/restore passed. No verified recoverable production DB/object pair. Do not admit customer data until a backup and representative isolated restore pass. |
| P1 | Provider and transport error text could reach OAuth failures or connector logs; URLs or identifiers could be included. | Removed raw upstream response bodies from token failures and account discovery errors. Only recognized token error codes pass through. Removed URLs, raw exceptions and business IDs from relevant connector log paths. Tested using synthetic private markers. Review existing logs under restricted operator access; these changes do not scrub past entries. |
| P1 | Some connector retry paths slept for an uncapped provider-specified interval, tying up a worker. | Sage and Shopify now defer rather than sleeping longer than 60 seconds or retrying before a valid provider delay. A simulated long delay makes one request and never sleeps. |
| P2 | Local keyed writes lacked destination containment; public health could return driver details. | Added resolved destination containment for local file and directory writes, including symlinked destinations, and a fixed public health message. Added filesystem and degraded-health tests. Historical, server-supplied local references used by cleanup are a separate trust boundary; see below. |
| P2 | Baseline CI failed at a month boundary, after moving a migration function, on a stale help label, and on browser installation. | Fixed the fixtures/expectations and pinned the web runner to Ubuntu 24.04; no application feature removed or test disabled. |
| P2 | Raw driver exception text could be printed by the standalone restore verifier. | Verifier now reports exception class and remediation, not the underlying DSN/driver message. |
| P2 | Combined scheduler output included API response details from individual workspaces. | Runner logs only known nonnegative numeric counters, status and a safe failure hint. All 12 scheduler/billing-runner tests passed, including marker redaction and preservation of deferred/failure counts. Review log access, retention and any separate operational runners. |
| P2 remaining | The separate operator-only MVP readiness script can still include the analytics exception message when run with JSON output. | Do not publish raw diagnostics or attach them to support tickets. Run with restricted access and redact before sharing; public health and the restore verifier use safe failure messages. |
| P3 | Runner action deprecation warnings. | Track separately; not treated as a test failure. |

**Responsibility:** engineering owns the fixes and integration suite. Platform operator owns release authorization, backups, staging and incident triage. A P0, an untriaged high-impact finding on an enabled path, or a failed recovery drill blocks onboarding. A feature outside the beta is not "disabled" just because it is not advertised: require a verified server-side control, otherwise keep the beta closed.

**Data scope:** internal testers may continue using these features with synthetic data and test recipients. No customer incident review or service shutdown is indicated solely by this finding under the confirmed test-only scope. If real business records or external recipients are discovered, restrict the affected paths and review historical exports and deliveries before reopening them.

## Test ledger

The per-test records are in the verbose `unittest`, Node and Playwright steps. Each named test records its own pass/fail/skip; a later skipped CI step is not a passed test. The local focused and CI counts overlap and must not be added.

| Run | Status | Evidence |
|---|---|---|
| Production-revision Release Checks | **Failed** | [Baseline run](https://github.com/akpome/decisionate/actions/runs/46551936877): API 2,646 run, one assertion failure and two errors. Web unit suite passed, Chromium installation failed; browser/lint/type/build steps were skipped in that run. |
| Production-revision local web | **Passed** | 1,330 Node tests; one real Chromium decision-review workflow; lint, TypeScript and production build succeeded. Not an end-to-end Clerk, provider or payment test. |
| Production-revision local API | **Incomplete** | The full local invocation was interrupted (exit 143); its log is not a passing suite. The complete authenticated GitHub baseline above is authoritative. |
| Candidate focused API | **Passed** | 418 tests across applications, security config, performance analysis, decision scope and choices, connector history, relationship filters, support, AI learning, dataset auth/shares, forecasting, public dashboards and knowledge sync; two additional tests for decision export contents and signed-token rejection passed. |
| Candidate domain suites (local) | **Passed with one skip** | 524 tests run, one PostgreSQL-only concurrency case skipped on SQLite. Includes financial tooling, report/forecast/impact fixtures, joins, billing, limits and connector families. Separate focused run of 140 tests for connector/health/storage/OAuth changes passed; five dataset deletion/active ingestion tests passed. |
| Intermediate release suite | **Failed** | [First candidate](https://github.com/akpome/decisionate/actions/runs/46554860419): web passed; one of 2,651 API tests failed because deletion was correctly denied before checking ingestion in a foreign workspace. Updated the fixture to assert both this denial and the owning workspace's conflict. |
| Final candidate release suite | **Passed** | [Release run at `fa84970c`](https://github.com/akpome/decisionate/actions/runs/46557792763): 2,658 API tests in 391.756 s, no skips; CI uses SQLite plus a PostgreSQL 16 service for integration tests. Migration and migration check passed. All 1,330 web unit tests and one Chromium workflow passed, as did lint, types and the production build. |
| Candidate static and dependency checks | **Executed successfully; alerts remain** | [Pre-fix scan with detailed locations](https://github.com/akpome/decisionate/actions/runs/46555927780), [final application scan](https://github.com/akpome/decisionate/actions/runs/46557792758). All five jobs succeeded; CodeQL still reports 33 Python and nine JS/TS results. One intermediate secret scan failed at tool download, not on a finding; added retry with verified checksum. |
| Live providers and end-to-end notification receipt | **Not run / requires operator verification** | No live payment, ad account, email, expired customer token, destructive restore or synthetic production fault was triggered. |

CI additions: branch release checks; dependency audits on pull requests and pushes; high-severity Bandit; full Git history Gitleaks with redacted output; Python and JS/TS CodeQL where supported. Existing release gates remain. Baseline local audits found no known vulnerable pinned packages; Bandit reported no high-severity findings at its configured confidence threshold. The 81 initial Gitleaks matches were documentation checksum entries (80) and one public example frontend key. Exceptions are constrained by rule, file **and** full line, not a repository-wide exclusion. The configured scan of 834 baseline commits reported zero remaining matches.

**Static findings triage.** Before the last fixes CodeQL reported 38 Python and nine JS/TS results, not 47 proven defects. Eight Python URL-substring checks and five JS markup-matching findings were in tests. Three JS sites rendered images; one navigated to a dataset route with a fixed local path prefix. No arbitrary script execution was established. Python findings included the logging/health/OAuth and local file operations addressed above. Remaining review items include legacy local file reads/deletes (including during a move to remote storage), email/identifier regex input bounds, production log sinks and branding asset validation. Keep these open for path-specific review; the candidate does not certify every source-to-sink path. Do not accept caller-supplied filesystem references for cleanup or add object-provider credentials for unrelated buckets.

At `826a17f6` all five scanner jobs completed successfully. CodeQL still emitted 33 Python and nine JS/TS results, including ten local-path results and five logging results. One logging result led to the additional scheduled-runner change. A tool status of "success" means it ran, not that it cleared any outstanding finding. Per-location output is in the scanner job logs; operator review is required before enabling an affected path.

### Authorization and authentication

- New independent signed fixture identities: two Professional owners, two agencies, two client owners per agency, an outsider, and an authorized platform admin. Matrix: 10 actors x 8 workspace destinations, private client data not implicitly accessible to the managing agency or a platform admin. Separate checks cover an explicitly scoped agency portal and the actual admin guard.
- Real organization routes exercise GET, POST, PATCH and DELETE with foreign workspace context; denied requests do not alter invitations or workspace name. Saved analysis/jobs reject foreign detail, save and delete; own results survive. Legacy ingestion-result and JSON/CSV export boundaries have explicit tests. Matrix does not claim every possible role/route permutation.
- Other coverage: `test_dataset_auth`, `test_dataset_sharing`, `test_public_dashboard`, `test_applications`, `test_decision_filters`, `test_analysis_jobs`, `test_billing_upgrade`, `test_oauth_service`, `test_hosted_subdomains`, `test_secret_protection`. Resource identity, portal/application binding, stored worker context, scoped shares, signed events, encryption and callback handling are distinct controls. Origin and frontend menu visibility never grant workspace access.
- Read-only production settings check: PostgreSQL, remote R2, OAuth credential encryption, Sentry configuration, exact HTTPS CORS origins, canonical JWKS endpoint, production worker mode and billing enforcement. No secret values recorded. Default JWT audience was not explicitly configured. Do not invent an audience incompatible with Clerk session tokens: first agree the intended recipient with the identity provider and verify accepted/rejected tokens in staging. Review any other consumers sharing the same issuer before allowing beta access.
- New production CORS validation rejects wildcard, path-bearing, credential-bearing, plaintext and loopback origins. Verify deployment ingress overwrites untrusted forwarded-host headers and does not accept an unregistered host for a tenant; local routing tests are not proof of the real proxy configuration. Verify the dedicated review account is isolated to synthetic data.

### Financial and analytical accuracy

| Independent control or fixture | Expected result / limitation |
|---|---|
| Cross-source refund and costs | CAD sales 240 - 40 + 100 = 300; separately recorded expenses 30 + 20 + 25 = 75; amount left 225; 75% margin on those costs; 4 CAD revenue per CAD spent. Missing or USD cost currency withholds the amount. This is gross profit only if the supplied expense series represents all cost of goods sold, not net profit. |
| Ratios and missing costs | Return is sum of revenue divided by sum of spend, not mean of row ratios. Duplicated selections, overlapping costs, zero spend, missing dates/amounts, ties and negative values have separate cases. Generic files cannot identify duplicate real-world transactions without a business key. |
| Weekly comparisons and recommendations | Independent Decimal check of the normal report path: 546 to 595 = +49 (+8.9744%); 161 to 112 = -49 (-30.4348%). Both matched. Incomplete coverage is not a zero; no unsupported recommendation is emitted. UTC and Halifax can fall in different last-completed reporting weeks. Stable series may produce no action at all. |
| Joins / identifiers / grain | Join and receipt tests cover ambiguous or unmatched identifiers, source deduplication, many-side aggregation and retention of prior items on incomplete orders. Retention tests handle conflicting purchase IDs. Different grains, partial weeks and missing matched dates are not a license to fabricate observations. |
| Impact and forecasts | Synthetic positive, zero and negative interventions; baseline fit cannot see assessment data. Unavailable or weak comparisons withhold amounts. Correlation is not proof of causation. Forecasts test limited history, missing periods, partial months and out-of-sample validation. Population calibration of uncertainty against actual beta businesses was **not tested**. |
| Decisions | Recorded-action/metric-target checks, prior-period comparisons and evidence-linked recommendations are tested. The analysis is not a guarantee that the recommended action causes profit or that external reporting is complete. |

### Connector reliability

Registry inventory: 27 sources; four file formats and 23 connector entries. Source/adapter contracts and common guardrails reviewed; this is not a claim each vendor's current service was tested. Do not infer enablement from implementation.

| Family | Entries considered | Checks and remaining limits |
|---|---|---|
| Ads and analytics | Google Analytics, Google Ads, Search Console, Business Profile, Meta Ads | Common worker and HTTP limits; provider fixtures for campaign metrics, delayed/finalized data, empty results and date selection. Live approvals, pagination, 429 and refresh require acceptance per enabled connector. |
| Commerce / payments | Shopify, Square, WooCommerce, Stripe, Lightspeed Retail R and X; Lightspeed Restaurant K and O remain planned | Bounded backfill, cursor/offset, receipt identity, retry and partial-response preservation. Not every provider supports the same historical depth or available fields. |
| Accounting / CRM | QuickBooks, FreshBooks, Sage, Xero, Zoho Books, HubSpot, Salesforce | Object selection, OAuth handling, shared paging budgets, multi-object checkpointing; exact account entitlements and provider retry semantics require tenant-consented staging exercises. |
| Database | PostgreSQL, MySQL, SQL Server | Bounded query chunks and row/cell limits. Local PostgreSQL queue tests are **not** a live connector certification for any of the three database products. No warehouse ingestion was added. |
| Files | CSV, Excel, JSON, Parquet | Streaming/body cap, staging cleanup and pre-decode checks; compressed-workbook and Parquet metadata checks; full parse runs in worker in production. |

The initial historical policy for date-capable connectors is up to 90 inclusive days, then bounded checkpoints within three-year retention. Object snapshots are not time-series backfills. Failed chunks must not advance; a successful empty interval may advance. Controlled oversized fixtures lower limits to cross the same rejection branches without consuming production resources. Defaults include 100 MiB upload, one million rows, 500 columns, ten million cells, 16 MiB per connector page and 128 MiB per fetch. Per-request limits are **not** a simultaneous-user load test. Before admitting an enabled source, test a short real sync, a bounded backfill/resume, credential expiry and a scoped failure using provider test assets; capture only outcome, timing and counts.

At the actual row limit, an ephemeral single-column CSV containing integers 0 through 999,999 loaded locally: 1,000,000 records, sum 499,999,500,000 (0.75 s). The 1,000,001-row equivalent returned HTTP 413 before the dataframe parser was called (0.65 s). Timings exclude fixture generation and are not a throughput promise for wider files, shared servers, or concurrent tenants.

### Billing

Billing tests exercise signature verification, duplicate events, incomplete/open checkout versus a verified paid subscription, pending/failed payments, paid renewal, grace, cancellation and resumption, trial expiry and preservation of workspace data. Entitlement tests cover Professional/Agency limits, included versus extra clients, legacy prices, hosted portal gating and the custom-domain commercial switch. An app redirect does not prove payment. Provider responses in fixtures do not validate live Price IDs, tax, invoice collection or webhook registration.

Before enabling paid signups, run Stripe **test mode** against staging: completed and abandoned checkout, duplicate signed delivery, failed and recovered renewal, cancellation at period end, both directions of a plan change with existing data, included client limit and one paid extra workspace. Confirm invoice amount, effective entitlement, workspace IDs and preserved fixture records. Custom-domain sales must remain closed. Do not use live cards or replay real customer events into staging.

**Evidence trail:** `test_billing_upgrade` checks that neither a checkout session nor a subscription belonging to another workspace/customer grants access; `test_billing_renewals` covers incomplete payments, cancellation timing and idempotent renewal credits. `test_subscription_plans` checks closed-plan rejection before Stripe is called, one base price and existing add-ons; `test_agency_plan_upgrade` covers the isolated legacy agency transition. A full customer journey across both plan changes, including the resulting invoice, remains a manual staging gate.

## Recovery, monitoring and operations

- **Passed:** isolated PostgreSQL 16 custom-format dump and restore into a second empty database using single-transaction restore with exit-on-error. Verified the real migrated schema, fixture counts for identities/workspaces/datasets/decisions and joined values/object reference matched. No restore touched production; no object bytes were recovered from R2. [Restore runbook](backup-restore-verification.md).
- **Passed, point-in-time only:** production `GET /ready` reported database, ingestion worker and analysis worker ready. Presence of a Sentry DSN and worker heartbeat does not prove an alert reaches an operator.
- **Production, read-only:** Railway returned CPU and memory summaries for the API, PostgreSQL, ingestion worker and analysis worker in the one-hour window; no such samples were returned for the cron service in that window. Production PostgreSQL metadata showed no backup or schedule and point-in-time recovery disabled. The CLI checkout was linked to staging; all three backup reads were explicitly scoped to production and the Postgres service. No provider settings or data were changed.
- **Operator required:** record backup schedule, retention, last successful snapshot, protected separate object copy/version, matched DB/object restore point, achieved recovery time/data loss window, operator and next drill. Open representative restored dataset, partition, joined dashboard and decision from staging. Verify counts/checksums and cross-workspace denial. Lack of evidence is not a pass.
- **Alert receipt required in staging:** induce one controlled connector reauthorization condition, ingestion failure, stopped worker, failed report job and rejected test Stripe delivery. Confirm customer-safe status, sanitized server event, request/job correlation, destination, human receipt and recovery. Set operational thresholds for stale heartbeat, queue age, RSS, disk, error rates and high-duration jobs against measured service capacity. Do not inject production faults.

### First backup and recovery drill

1. In the production Railway project's **PostgreSQL service**, inspect **Backups**, take the first backup and record its successful completion. Set a recurring schedule matched to the maximum data loss the business can tolerate. Use [Railway's backup guide](https://docs.railway.com/volumes/backups); it applies to the database volume, not to the R2 objects it references.
2. Protect the **actual dataset bytes** separately. Use an access-controlled backup destination the application's normal credentials cannot overwrite or delete. Preserve older copies for the approved recovery window instead of mirroring deletions immediately. Agree retention and customer-deletion handling before copying real data. A lock on the live bucket alone is not a second copy.
3. Choose a consistent recovery point. In an approved maintenance window, coordinate writers and workers or use a versioned object manifest tied to the database snapshot. Record only timestamps, counts and checksum verification results in release evidence, not customer data, keys or storage URLs.
4. Restore into a separate database and **separate object destination**. Use staging-only credentials; disable outbound email, Stripe, OAuth, schedulers and production storage access. Do not start a restored application pointed at live buckets. Verify workspace membership, open a report and chart built from recovered bytes, and check that an unrelated test identity cannot see them.
5. Record when the drill started and finished, the most recent recoverable change, any missing objects and who verified the result. Set the next drill date and alert on missed backups. This gate passes only when the restored application can read the data, not when a backup job simply says "success."

### Rollout and rollback

1. Review CodeQL alerts and the evidence register. Run release checks on the precise intended merge revision. Take independently recoverable DB **and object** snapshots before rollout. Confirm the expected Clerk issuer in staging, especially where a custom/proxied key endpoint is used. No new database schema or data migration is introduced by this branch.
2. In staging use a home workspace containing a legacy fixture and a separate client fixture: sign in through primary and portal URLs, open a client report, download the decision export, run a worker job, open a limited share, then switch back home. Only the appropriate records should appear. Check subscription context and confirm custom-domain sales are off.
3. After approval, release matching API, ingestion worker, analysis worker and web revisions. Verify health/readiness, first successful imports, reports and billing events before inviting a small cohort. Stop onboarding on a tenant mismatch, duplicate charge, data loss or unexpected disclosure. Preserve sanitized evidence; do not publish customer records.
4. One failing connector: disable automatic sync on its configured connection and defer manual sync. Before removing the connection check its data-retention/deletion consequences. For a broader incident, pause the connector schedule (omit `connectors` from `SCHEDULED_JOBS`), stop admission at the operator/edge boundary and drain or stop the ingestion service; preserve queue rows and checkpoints. Do **not** move parsing to the API. Resume one source first and verify its checkpoint and row counts. [Worker runbook](railway-scheduling.md).
5. To suspend a workflow, use its existing server-side feature/commercial gate if present; otherwise temporarily deny the affected API paths at ingress and pause their job submissions/schedulers. A hidden navigation item or a maintenance banner alone does not suspend access. Do not turn off billing enforcement or tenant authorization as a workaround.
6. For a regression, freeze onboarding and affected paths, retain snapshots/logs, and redeploy the last **isolation-safe**, compatible revisions in Railway and Vercel. The recorded baseline has the legacy-record issue: do not simply reopen exports/sharing on that baseline. If needed keep the affected paths unavailable and roll forward with a fix. Do not reverse migrations or restore over a live database to roll back this code change.

## Changed files

Compared with the verified production SHA; `git diff --name-only 4e76eafa...HEAD` is the reproducible inventory:

- `.github/workflows/ci.yml`
- `.github/workflows/dependency-security.yml`
- `.gitleaks.toml`
- `apps/api/app/application_context.py`
- `apps/api/app/configuration.py`
- `apps/api/app/infrastructure/object_storage.py`
- `apps/api/app/main.py`
- `apps/api/app/modules/ai/learning.py`
- `apps/api/app/modules/auth_context.py`
- `apps/api/app/modules/correlation/service.py`
- `apps/api/app/modules/datasets/router.py`
- `apps/api/app/modules/datasets/services/connectors.py`
- `apps/api/app/modules/datasets/services/ownership.py`
- `apps/api/app/modules/decisions/router.py`
- `apps/api/app/modules/forecasting/router.py`
- `apps/api/app/modules/oauth/service.py`
- `apps/api/app/modules/public_dashboard.py`
- `apps/api/app/modules/reports/decision_reviews.py`
- `apps/api/app/security/config.py`
- `apps/api/app/security/workspace_rows.py`
- `apps/api/scripts/run_scheduled_jobs.py`
- `apps/api/scripts/verify_backup_restore.py`
- `apps/api/tests/test_applications.py`
- `apps/api/tests/test_connector_history.py`
- `apps/api/tests/test_dataset_deletion_ingestion.py`
- `apps/api/tests/test_decision_filters.py`
- `apps/api/tests/test_forecasting_router.py`
- `apps/api/tests/test_health.py`
- `apps/api/tests/test_impact_decision_choices.py`
- `apps/api/tests/test_oauth_service.py`
- `apps/api/tests/test_object_storage.py`
- `apps/api/tests/test_performance_analysis.py`
- `apps/api/tests/test_relationship_dimension_filters.py`
- `apps/api/tests/test_scheduled_jobs_runner.py`
- `apps/api/tests/test_security_configuration.py`
- `apps/api/tests/test_support_guidance.py`
- `docs/knowledge-base/source-snapshot.json`
- `docs/private-beta-readiness.md`
