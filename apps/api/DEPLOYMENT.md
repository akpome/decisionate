# Decisionate Deployment Runbook

This is the initial provider mapping. Product code should use the adapter
settings below rather than provider-specific environment names.

## MVP release gate

Run the readiness check from `apps/api` in the same environment that will
serve production:

```bash
.venv/bin/python scripts/check_mvp_readiness.py --strict
```

The strict gate must pass before public launch. It checks for configured AI,
analytics, portable storage, platform email, alert scheduling, billing and its
webhook, connector scheduling, and production security mode. It does not claim
that a provider account or connector works merely because an environment
variable exists; those still require the staging acceptance checks below.

Before launch, complete these checks in staging:

- Load a real dataset and exercise the dashboard, insight, forecast, report,
  alert, recommendation, decision and outcome-learning workflow.
- Connect and sync at least one representative provider for every connector
  advertised at launch, then verify the resulting Parquet dataset and retry
  behavior.
- Deliver a real alert and system email, receive the Stripe webhook, and run
  the billing lifecycle job.
- Verify negative authorization cases across two workspaces, including
  datasets, decisions, alerts, relationships, shared dashboards and AI context.
- Perform a backup restore drill, verify restored data, and verify workspace
  deletion removes associated users, metadata and stored dataset objects.
- Confirm the production domain, HTTPS, CORS, authentication verification,
  secret encryption, Sentry monitoring and scheduler secrets are active.

The local development configuration is intentionally not a passing release
configuration. It uses SQLite/local storage, memory cache, development auth
behavior and rules-only AI until production services are configured.

## API on Railway

Use the API directory as the Railway service root. On the API and both
persistent worker services, set the Railway [Pre-Deploy Command](https://docs.railway.com/deployments/pre-deploy-command)
to:

```bash
python -m app.db.schema_migrations
```

All three services use the same PostgreSQL database. An advisory lock
serializes overlapping deploys, and a completed revision is not replayed.
Take a fresh backup before the first upgrade. After verifying the pre-deploy
step in staging, set `DATABASE_REQUIRE_MIGRATED_SCHEMA=true` on each runtime
service so startup does not apply pending migrations. Without that setting,
the first rollout can apply a pending revision at startup; later restarts
only read the migration ledger. To check the schema without changing it,
run `python -m app.db.schema_migrations --check`.

Start the API service with:

```bash
python -m uvicorn app.main:app --host 0.0.0.0 --port $PORT
```

Set `APP_ENV` to `staging` or `production`, the deployed web origin in
`CORS_ALLOWED_ORIGINS`, the Railway Postgres `DATABASE_URL`, and a remote
`OBJECT_STORAGE_PROVIDER` such as `r2` or `s3`. Dataset metadata and files must
use shared persistent services; local filesystem storage is rejected for
staging and production. The API normalizes Railway's `postgres://` URL to the
`psycopg` SQLAlchemy driver.

## Parquet on Cloudflare R2

Set:

```text
OBJECT_STORAGE_PROVIDER=r2
OBJECT_STORAGE_BUCKET=<bucket>
OBJECT_STORAGE_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
OBJECT_STORAGE_ACCESS_KEY=<r2-access-key>
OBJECT_STORAGE_SECRET_KEY=<r2-secret-key>
OBJECT_STORAGE_REGION=auto
```

Uploaded and connector datasets are staged locally, converted to Parquet, and
stored in R2. PostgreSQL stores metadata and provider-qualified object
references such as `r2://bucket/key`. Reads materialize only the requested
object or partition directory. The resolver also reads legacy `s3://` R2
references, so the API can move from R2 to AWS S3 without changing dataset
routes.

## Email, AI, billing

- `EMAIL_PROVIDER=resend`, `RESEND_API_KEY`, and `RESEND_FROM_EMAIL` deliver
  Decisionate-owned system mail and workspace alerts. Workspace users do not
  configure a separate mail provider.
- `AI_PROVIDER=openai`, `OPENAI_API_KEY`, and `OPENAI_MODEL` enable AI analysis.
- `BILLING_PROVIDER=stripe` and the Stripe secret, price, and webhook settings
  enable billing.

Secrets may be supplied through the platform admin settings where supported,
but production deployment secrets should live in Railway/Vercel secret stores.

## Jobs

Use Railway cron or an equivalent scheduler to invoke the existing authenticated
runners from `scripts/`:

- `scripts/sync_due_connectors.py`
- `scripts/send_due_weekly_reports.py`
- `scripts/send_due_billing_lifecycle.py`

Each runner calls its API endpoint with its separate scheduler secret. Keep
these secrets distinct so a connector job cannot invoke an alert or billing
job.

## Redis and Sentry

Set `CACHE_PROVIDER=redis` and `REDIS_URL` for Upstash Redis. The AI analysis
cache becomes shared across Railway instances; local memory remains the safe
development fallback. Set `SENTRY_DSN` and optionally
`SENTRY_TRACES_SAMPLE_RATE` to enable API error monitoring.

## Authentication migration seam

Clerk remains the current web authentication provider. The API resolves the
external subject into an internal `usr_...` identity and stores provider
mapping separately. `AUTH_PROVIDER`, `AUTH_JWKS_URL`, `AUTH_JWT_AUDIENCE`, and
`AUTH_JWT_ISSUER` are the provider-neutral names; current `CLERK_*` names are
accepted as compatibility aliases. A future Auth0, WorkOS, or self-managed
adapter should implement the same verified identity contract instead of
rewriting workspace ownership queries.
## Request Logs and Operational Cleanup

Routine signed-in request telemetry is written as JSON Lines to
`USAGE_ACTIVITY_LOG_DIR` (default: the container's temporary directory under
`decisionate-usage`). Files rotate at 4 MiB, with at most five files including
the active file. Only matched route templates, timestamps, HTTP methods,
statuses and durations are recorded. No raw request paths, identifiers,
query strings, headers, or bodies are recorded. AI credit records, admin
audit records and email consent remain in PostgreSQL.

For logs to survive API redeployments, mount a private volume on the API
service and set `USAGE_ACTIVITY_LOG_DIR` to a writable directory on it.
Otherwise logs are local to each container and can disappear on redeploy.
Platform Admin reads the files available to the API instance serving the
request, up to 30 days. It does not combine logs from separate replicas.
For multi-replica deployments collect the JSON Lines files with a log
collector if consolidated history is required.

The ingestion worker's hourly retention pass removes old successful
marketing jobs and successful imports in bounded batches after 30 days.
It also removes processed, routine Resend contact updates that did not
unsubscribe anyone and are not linked to a pending job or consent record.
Pending/retry jobs, opt-outs, delivery records and active import dependencies
remain protected by this shorter retention policy.

The old request-log table is not read or written by the new API. After all
instances have switched, checked file logging, and verified a database
backup, inspect the old log and then explicitly remove it from the intended
environment. From `apps/api`, using that environment's database configuration:

```sh
python -m scripts.retire_legacy_usage_logs
python -m scripts.retire_legacy_usage_logs --apply
```

The second command permanently removes only the superseded request-log
table and its indexes. Batches of ordinary PostgreSQL deletes make space
reusable; they do not necessarily shrink the volume's reported usage.

## Private Report Payloads

Saved reports, current and archived weekly reports, impact assessments, saved
budget and performance analyses, and completed analysis results can use the
configured private object bucket. PostgreSQL keeps the definitions, workspace
authorization, result references and small listing/delivery metadata. Dataset
files already use object storage. Small delivery receipts and ingestion
job state stay in PostgreSQL so retry and billing workflows remain reliable.

1. Deploy the dual readers to every API and worker on the database. Verify
   schema revision 2 is applied; it queues discarded objects for deletion,
   including when reports are deleted in bulk.
2. Set `REPORT_PAYLOAD_OBJECT_STORAGE_ENABLED=true` on the API and analysis
   worker so new report bodies use private storage. Do not apply a public ACL
   or a bucket-wide TTL to the `private/report-payloads/v1/` prefix.
3. In the target environment, run from `apps/api`:

   ```sh
   python -m scripts.migrate_report_payloads
   python -m scripts.migrate_report_payloads --apply --limit 50
   python -m scripts.migrate_report_payloads --verify
   ```

   Each row is copied, downloaded, checksummed and checked for equivalent JSON
   before the inline value is replaced. Re-run for remaining eligible rows;
   active analysis jobs and small delivery receipts aren't backfilled.
4. Test opening a saved report and an analysis result as an authorized user.
   Include the report object prefix when backing up or moving buckets, and
   restore it together with PostgreSQL.

If rolling back to an inline-only release, disable new object writes on all
instances, run `--restore-inline` in batches, and verify no external references
remain before deploying the older version. Leaving the flag off only controls
new writes; dual readers can still open objects.
