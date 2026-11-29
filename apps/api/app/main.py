import os
import logging

from fastapi import FastAPI
from fastapi import HTTPException

from app.db.database import Base
from app.db.database import engine
from app.db.database import SessionLocal
from app.db.database import get_table_columns
from fastapi.responses import JSONResponse
from sqlalchemy import text
from starlette.middleware.gzip import GZipMiddleware
from starlette.concurrency import run_in_threadpool

from app.modules.datasets.router import (
    router as datasets_router,
)
from app.modules.correlation.router import router as correlation_router
from app.modules.reports.router import router as reports_router
from app.modules.reports.public import router as public_reports_router
from app.modules.share_emails import router as share_emails_router
from app.modules.budget_planner.router import router as budget_planner_router
from app.modules.performance.router import router as performance_router

from app.modules.organizations.router import (
    router as organization_router,
)

from app.modules.alerts.router import (
    router as alerts_router,
)
from app.modules.alerts.email_delivery import (
    is_email_delivery_configured,
)
from app.modules.billing.router import (
    router as billing_router,
)
from app.modules.billing.service import (
    get_billing_config,
    is_billing_configured,
)
from app.modules.billing.lifecycle import (
    billing_enforcement_enabled,
    build_subscription_access_state,
    get_subscription_for_workspace,
    is_subscription_exempt_path,
    subscription_access_error,
)
from app.modules.billing.notifications import (
    get_billing_scheduler_secret,
)
from app.modules.oauth.router import (
    router as oauth_router,
)

from app.modules.ai.router import (
    router as ai_router,
)
from app.modules.ai.service import (
    build_ai_status,
)

from app.modules.forecasting.router import (
    router as forecasting_router,
)

from app.modules.datasets.services.analytics_engine import (
    build_analytics_engine_status,
)
from app.modules.datasets.services.google_analytics import (
    is_google_analytics_connector_available,
)

from app.modules.public_dashboard import (
    router as public_dashboard_router,
)
from app.modules.demo_dashboard import (
    router as demo_dashboard_router,
)

from app.modules.platform_admin import (
    ensure_platform_admin_roles,
    router as platform_admin_router,
)
from app.modules.white_label import router as white_label_router
from app.modules.hosted_portals import router as hosted_portal_router
from app.modules.hosted_subdomains.router import router as hosted_subdomain_router
from app.modules.hosted_subdomains.admin import router as hosted_subdomain_admin_router
from app.modules.white_label_availability import router as white_label_availability_router
from app.modules.maintenance import (
    router as maintenance_router,
)
from app.modules.support.router import (
    router as support_router,
)

from app.modules.decisions import (
    router as decisions_router
)

from app.modules.decisions.models import Decision as Decision
from app.modules.decisions.activity_models import DecisionActivity as DecisionActivity
from app.modules.auth_context import (
    get_auth_context,
    is_organization_management_path,
)
from app.modules.usage_activity import (
    collect_usage_activity,
)
from app.modules.identity.service import (
    ensure_internal_identity_backfill,
)
from app.infrastructure.cache import build_cache_status
from app.infrastructure.object_storage import build_storage_status
from app.configuration import (
    build_runtime_configuration_status,
    get_runtime_configuration,
)
from app.security.config import (
    build_security_configuration_status,
    validate_production_security_configuration,
)
from app.security.request_limits import RequestBodyLimitMiddleware
from app.security.rate_limits import consume_workspace_request
from app.infrastructure.monitoring import configure_error_monitoring
from app.modules.marketing.router import router as marketing_router
from app.modules.marketing.hooks import install_marketing_hooks
from app.application_context import applications, validate_applications
from app.modules.applications import ApplicationContextMiddleware, ApplicationCORSMiddleware, install_api_contract, router as application_router


logger = logging.getLogger(__name__)


configure_error_monitoring()
validate_production_security_configuration()
validate_applications()

# Serialize existing bootstrap migrations when the API and worker deploy
# together. The connection owns the session lock until initialization ends.
_schema_lock_connection = None
if engine.dialect.name == "postgresql":
    _schema_lock_connection = engine.connect()
    _schema_lock_connection.execute(text("SELECT pg_advisory_lock(59831, 2)"))
    _schema_lock_connection.commit()

Base.metadata.create_all(bind=engine)


def ensure_data_ingestion_job_columns():
    with engine.begin() as connection:
        column_names = get_table_columns(
            connection,
            "data_ingestion_jobs",
        )
        if not column_names:
            return
        if "parent_job_id" not in column_names:
            connection.execute(
                text(
                    "ALTER TABLE data_ingestion_jobs "
                    "ADD COLUMN parent_job_id INTEGER"
                )
            )
        if "object_type" not in column_names:
            connection.execute(
                text(
                    "ALTER TABLE data_ingestion_jobs "
                    "ADD COLUMN object_type VARCHAR"
                )
            )
        connection.execute(
            text(
                "CREATE INDEX IF NOT EXISTS "
                "ix_data_ingestion_jobs_parent_job_id "
                "ON data_ingestion_jobs (parent_job_id)"
            )
        )
        connection.execute(
            text(
                "CREATE INDEX IF NOT EXISTS "
                "ix_data_ingestion_jobs_object_type "
                "ON data_ingestion_jobs (object_type)"
            )
        )


ensure_data_ingestion_job_columns()


def ensure_dataset_relationship_columns():
    with engine.begin() as connection:
        column_names = get_table_columns(
            connection,
            "dataset_relationships",
        )
        if not column_names:
            return
        if "lag_mode" not in column_names:
            connection.execute(
                text(
                    "ALTER TABLE dataset_relationships "
                    "ADD COLUMN lag_mode VARCHAR NOT NULL DEFAULT 'manual'"
                )
            )
        for column in ("left_dimension_filter", "right_dimension_filter"):
            if column not in column_names:
                connection.execute(text(f"ALTER TABLE dataset_relationships ADD COLUMN {column} TEXT"))
        for column, default in (("minimum_observations", 24), ("maximum_lag", 12)):
            if column not in column_names:
                connection.execute(text(f"ALTER TABLE dataset_relationships ADD COLUMN {column} INTEGER NOT NULL DEFAULT {default}"))
        if "lag_direction" not in column_names:
            connection.execute(text("ALTER TABLE dataset_relationships ADD COLUMN lag_direction VARCHAR NOT NULL DEFAULT 'a_leads_b'"))


ensure_dataset_relationship_columns()


def ensure_oauth_connection_state_columns():
    with engine.begin() as connection:
        column_names = get_table_columns(
            connection,
            "oauth_connection_states",
        )
        if "code_verifier" not in column_names:
            connection.execute(
                text(
                    "ALTER TABLE oauth_connection_states "
                    "ADD COLUMN code_verifier TEXT"
                )
            )


ensure_oauth_connection_state_columns()


def ensure_data_source_connection_status_columns():
    with engine.begin() as connection:
        column_names = get_table_columns(
            connection,
            "data_source_connections",
        )
        for column_name, column_type in [
            ("authorization_error", "TEXT"),
            ("authorization_error_at", "TIMESTAMP"),
            ("authorization_notification_error", "TEXT"),
            ("authorization_notification_sent_at", "TIMESTAMP"),
        ]:
            if column_name not in column_names:
                connection.execute(
                    text(
                        "ALTER TABLE data_source_connections "
                        f"ADD COLUMN {column_name} {column_type}"
                    )
                )


ensure_data_source_connection_status_columns()


def ensure_platform_admin_role_columns():
    with engine.begin() as connection:
        column_names = get_table_columns(
            connection,
            "platform_admin_roles",
        )
        if "permissions" not in column_names:
            connection.execute(
                text(
                    "ALTER TABLE platform_admin_roles "
                    "ADD COLUMN permissions TEXT"
                )
            )


ensure_platform_admin_role_columns()


def ensure_organization_branding_columns():
    with engine.begin() as connection:
        column_names = get_table_columns(connection, "organizations")

        for column_name, column_type in [
            (
                "logo_url",
                "TEXT",
            ),
            (
                "primary_color",
                "VARCHAR",
            ),
            (
                "accent_color",
                "VARCHAR",
            ),
            (
                "report_display_name",
                "VARCHAR",
            ),
            (
                "agency_owner_access_enabled",
                "BOOLEAN DEFAULT FALSE",
            ),
            ("is_paused", "BOOLEAN NOT NULL DEFAULT FALSE"),
        ]:
            if column_name not in column_names:
                connection.execute(
                    text(
                        f"ALTER TABLE organizations ADD COLUMN {column_name} {column_type}"
                    )
                )


ensure_organization_branding_columns()


def ensure_organization_invite_email_columns():
    with engine.begin() as connection:
        columns = get_table_columns(connection, "organization_invites")
        for name, kind in (("email_status", "VARCHAR"), ("email_attempted_at", "TIMESTAMP"),
                           ("email_sent_at", "TIMESTAMP"), ("email_error", "TEXT")):
            if name not in columns:
                connection.execute(text(f"ALTER TABLE organization_invites ADD COLUMN {name} {kind}"))


ensure_organization_invite_email_columns()


def ensure_agency_relationship_columns():
    with engine.begin() as connection:
        columns = get_table_columns(connection, "organizations")
        for name, kind in (("managing_agency_workspace_id", "VARCHAR"),
                           ("agency_detached_at", "TIMESTAMP"), ("independent_trial_started_at", "TIMESTAMP"),
                           ("client_owner_accepted_at", "TIMESTAMP")):
            if name not in columns:
                connection.execute(text(f"ALTER TABLE organizations ADD COLUMN {name} {kind}"))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_organizations_managing_agency_workspace_id ON organizations (managing_agency_workspace_id)"))
        connection.execute(text("UPDATE organizations SET client_owner_accepted_at = CURRENT_TIMESTAMP WHERE client_owner_accepted_at IS NULL AND (EXISTS (SELECT 1 FROM organization_members m WHERE m.organization_id = organizations.id AND m.role IN ('client', 'client_owner')) OR EXISTS (SELECT 1 FROM organization_invites i WHERE i.organization_id = organizations.id AND i.status = 'accepted' AND i.role IN ('client', 'client_owner')))"))


ensure_agency_relationship_columns()


def ensure_onboarding_profile_columns():
    with engine.begin() as connection:
        for table_name, columns in {
            "app_users": [
                ("first_name", "VARCHAR"),
                ("last_name", "VARCHAR"),
            ],
            "organizations": [
                ("business_type", "VARCHAR"),
                ("country", "VARCHAR"),
                ("industry", "VARCHAR"),
                ("company_size", "VARCHAR"),
                ("agency_client_count", "VARCHAR"),
                ("role", "VARCHAR"),
                ("primary_goal", "VARCHAR"),
            ],
        }.items():
            column_names = get_table_columns(
                connection,
                table_name,
            )
            for column_name, column_type in columns:
                if column_name not in column_names:
                    connection.execute(
                        text(
                            f"ALTER TABLE {table_name} "
                            f"ADD COLUMN {column_name} {column_type}"
                        )
                    )


ensure_onboarding_profile_columns()


def ensure_platform_email_provider_columns():
    with engine.begin() as connection:
        column_names = get_table_columns(
            connection,
            "platform_email_settings",
        )
        for column_name, column_type in [
            ("provider", "VARCHAR"),
            ("resend_api_key", "TEXT"),
            ("resend_from_email", "VARCHAR"),
            ("resend_from_name", "VARCHAR"),
        ]:
            if column_name not in column_names:
                connection.execute(
                    text(
                        "ALTER TABLE platform_email_settings "
                        f"ADD COLUMN {column_name} {column_type}"
                    )
                )


ensure_platform_email_provider_columns()


def ensure_billing_subscription_columns():
    with engine.begin() as connection:
        column_names = get_table_columns(
            connection,
            "workspace_subscriptions",
        )

        added_columns = []
        for column_name, column_type, default_value in [
            ("additional_client_workspaces", "INTEGER", "0"),
            ("provider_addon_subscription_item_id", "VARCHAR", "NULL"),
            ("billing_interval", "VARCHAR", "'month'"),
            ("current_period_start", "TIMESTAMP", "NULL"),
            ("payment_due_at", "TIMESTAMP", "NULL"),
            ("ai_credit_period_start", "TIMESTAMP", "NULL"),
            ("ai_grace_credit_limit", "INTEGER", "NULL"),
            ("provider_checked_at", "TIMESTAMP", "NULL"),
            ("ai_credits_used", "INTEGER", "0"),
            ("ai_recurring_credits_used", "INTEGER", "0"),
            ("additional_ai_credit_packs", "INTEGER", "0"),
            ("ai_credit_topup_credits", "INTEGER", "0"),
            ("ai_credit_low_notice_key", "VARCHAR", "NULL"),
            ("lifecycle_notice_key", "VARCHAR", "NULL"),
            ("lifecycle_notice_at", "TIMESTAMP", "NULL"),
            ("data_purged_at", "TIMESTAMP", "NULL"),
            ("canceled_at", "TIMESTAMP", "NULL"),
        ]:
            if column_name not in column_names:
                default_clause = (
                    ""
                    if default_value == "NULL"
                    else f"NOT NULL DEFAULT {default_value}"
                )
                connection.execute(
                    text(
                        "ALTER TABLE workspace_subscriptions "
                        f"ADD COLUMN {column_name} {column_type} "
                        f"{default_clause}"
                    )
                )
                added_columns.append(column_name)

        if "ai_recurring_credits_used" in added_columns:
            connection.execute(
                text(
                    "UPDATE workspace_subscriptions "
                    "SET ai_recurring_credits_used = ai_credits_used"
                )
            )

        if "ai_credit_period_start" in added_columns:
            connection.execute(
                text(
                    "UPDATE workspace_subscriptions "
                    "SET ai_credit_period_start = current_period_start"
                )
            )


ensure_billing_subscription_columns()


def ensure_platform_billing_columns():
    with engine.begin() as connection:
        column_names = get_table_columns(
            connection,
            "platform_billing_settings",
        )
        if not column_names:
            return

        for column_name, column_type, default_clause in [
            ("agency_client_ai_credits", "INTEGER", "NOT NULL DEFAULT 2500"),
            ("professional_monthly_price_cents", "INTEGER", "NOT NULL DEFAULT 7900"),
            ("professional_annual_price_cents", "INTEGER", "NOT NULL DEFAULT 79000"),
            ("agency_monthly_price_cents", "INTEGER", "NOT NULL DEFAULT 19900"),
            ("agency_annual_price_cents", "INTEGER", "NOT NULL DEFAULT 199000"),
            ("agency_subdomain_monthly_price_cents", "INTEGER", "NOT NULL DEFAULT 0"),
            ("agency_subdomain_annual_price_cents", "INTEGER", "NOT NULL DEFAULT 0"),
            ("agency_custom_domain_monthly_price_cents", "INTEGER", "NOT NULL DEFAULT 0"),
            ("agency_custom_domain_annual_price_cents", "INTEGER", "NOT NULL DEFAULT 0"),
            ("agency_subdomain_price_id", "VARCHAR", ""),
            ("agency_subdomain_annual_price_id", "VARCHAR", ""),
            ("agency_custom_domain_price_id", "VARCHAR", ""),
            ("agency_custom_domain_annual_price_id", "VARCHAR", ""),
            (
                "additional_client_workspace_monthly_price_cents",
                "INTEGER",
                "NOT NULL DEFAULT 2000",
            ),
            (
                "additional_client_workspace_annual_price_cents",
                "INTEGER",
                "NOT NULL DEFAULT 20000",
            ),
            ("ai_credit_pack_price_cents", "INTEGER", "NOT NULL DEFAULT 750"),
            ("ai_credit_topup_price_cents", "INTEGER", "NOT NULL DEFAULT 1000"),
            ("professional_price_id", "VARCHAR", ""),
            ("professional_annual_price_id", "VARCHAR", ""),
            ("agency_price_id", "VARCHAR", ""),
            ("agency_annual_price_id", "VARCHAR", ""),
            ("client_workspace_addon_price_id", "VARCHAR", ""),
            ("client_workspace_addon_annual_price_id", "VARCHAR", ""),
            ("ai_credit_pack_price_id", "VARCHAR", ""),
            ("ai_credit_topup_price_id", "VARCHAR", ""),
        ]:
            if column_name not in column_names:
                connection.execute(
                    text(
                        "ALTER TABLE platform_billing_settings "
                        f"ADD COLUMN {column_name} {column_type} "
                        f"{default_clause}"
                    )
                )


ensure_platform_billing_columns()

from app.modules.billing.agency_upgrade import upgrade_agency_subscriptions

with engine.begin() as _agency_upgrade_connection:
    upgrade_agency_subscriptions(_agency_upgrade_connection)


def ensure_ai_usage_event_columns():
    with engine.begin() as connection:
        column_names = get_table_columns(
            connection,
            "ai_usage_events",
        )
        if "billing_workspace_id" not in column_names:
            connection.execute(text("ALTER TABLE ai_usage_events ADD COLUMN billing_workspace_id VARCHAR"))

        if "actor_user_id" not in column_names:
            connection.execute(
                text(
                    "ALTER TABLE ai_usage_events "
                    "ADD COLUMN actor_user_id VARCHAR"
                )
            )

        if "topup_credits_reserved" not in column_names:
            connection.execute(
                text(
                    "ALTER TABLE ai_usage_events "
                    "ADD COLUMN topup_credits_reserved "
                    "INTEGER NOT NULL DEFAULT 0"
                )
            )

        connection.execute(
            text(
                "CREATE INDEX IF NOT EXISTS "
                "idx_ai_usage_events_actor_user_id "
                "ON ai_usage_events (actor_user_id)"
            )
        )


ensure_ai_usage_event_columns()


def ensure_workspace_column(
    table_name: str,
    owner_column: str,
):
    with engine.begin() as connection:
        column_names = get_table_columns(connection, table_name)

        if "workspace_id" not in column_names:
            connection.execute(
                text(f"ALTER TABLE {table_name} ADD COLUMN workspace_id VARCHAR")
            )

        connection.execute(
            text(
                f"""
                UPDATE {table_name}
                SET workspace_id = {owner_column}
                WHERE workspace_id IS NULL
                """
            )
        )


ensure_workspace_column(
    "decisions",
    "clerk_user_id",
)
ensure_workspace_column(
    "datasets",
    "user_id",
)
ensure_workspace_column(
    "user_preferences",
    "clerk_user_id",
)


# =========================
# Provider-Independent Identity Backfill
# =========================

from app.modules.identity.service import ensure_identity_revocation_column, ensure_user_access_column
ensure_identity_revocation_column()
ensure_user_access_column()
ensure_internal_identity_backfill()
if engine.dialect.name == "postgresql":
    from app.modules.identity.service import ensure_user_email_constraint
    ensure_user_email_constraint()
ensure_platform_admin_roles()


# =========================
# Workspace Lookup Indexes For Shared Workspace Scoped Queries
# =========================

def ensure_workspace_indexes():
    workspace_indexes = [
        (
            "idx_decisions_workspace_id",
            "decisions",
            "workspace_id",
        ),
        (
            "idx_decisions_user_workspace",
            "decisions",
            "clerk_user_id, workspace_id",
        ),
        (
            "idx_datasets_workspace_id",
            "datasets",
            "workspace_id",
        ),
        (
            "idx_datasets_user_workspace",
            "datasets",
            "user_id, workspace_id",
        ),
        (
            "idx_user_preferences_workspace_id",
            "user_preferences",
            "workspace_id",
        ),
        (
            "idx_user_preferences_user_workspace",
            "user_preferences",
            "clerk_user_id, workspace_id",
        ),
    ]

    with engine.begin() as connection:
        for index_name, table_name, column_names in workspace_indexes:
            connection.execute(
                text(
                    f"""
                    CREATE INDEX IF NOT EXISTS {index_name}
                    ON {table_name} ({column_names})
                    """
                )
            )


ensure_workspace_indexes()


# =========================
# Decision Activity Workspace Backfill For Shared Workspace History
# =========================

def ensure_decision_activity_workspace_column():
    with engine.begin() as connection:
        column_names = get_table_columns(
            connection,
            "decision_activities",
        )

        if "workspace_id" not in column_names:
            connection.execute(
                text(
                    "ALTER TABLE decision_activities "
                    "ADD COLUMN workspace_id VARCHAR"
                )
            )

        if "decision_title" not in column_names:
            connection.execute(
                text(
                    "ALTER TABLE decision_activities "
                    "ADD COLUMN decision_title VARCHAR"
                )
            )

        if "actor_user_id" not in column_names:
            connection.execute(
                text(
                    "ALTER TABLE decision_activities "
                    "ADD COLUMN actor_user_id VARCHAR"
                )
            )

        connection.execute(
            text(
                """
                UPDATE decision_activities
                SET workspace_id = (
                    SELECT decisions.workspace_id
                    FROM decisions
                    WHERE decisions.id = decision_activities.decision_id
                )
                WHERE workspace_id IS NULL
                """
            )
        )

        connection.execute(
            text(
                """
                UPDATE decision_activities
                SET decision_title = (
                    SELECT decisions.title
                    FROM decisions
                    WHERE decisions.id = decision_activities.decision_id
                )
                WHERE decision_title IS NULL
                """
            )
        )

        connection.execute(
            text(
                """
                CREATE INDEX IF NOT EXISTS idx_decision_activities_workspace_id
                ON decision_activities (workspace_id)
                """
            )
        )

        connection.execute(
            text(
                """
                CREATE INDEX IF NOT EXISTS idx_decision_activities_decision_workspace
                ON decision_activities (decision_id, workspace_id)
                """
            )
        )

        connection.execute(
            text(
                """
                CREATE INDEX IF NOT EXISTS idx_decision_activities_actor_user_id
                ON decision_activities (actor_user_id)
                """
            )
        )


ensure_decision_activity_workspace_column()


def ensure_decision_activity_delete_history():
    """Allow audit rows to survive deletion of their decision."""
    # The declarative model already creates the correct nullable SET NULL
    # foreign key for new Postgres databases. This legacy table rebuild is
    # SQLite-specific and is retained only for existing local databases.
    if engine.dialect.name != "sqlite":
        return

    with engine.begin() as connection:
        columns = connection.execute(
            text("PRAGMA table_info(decision_activities)")
        ).fetchall()

        if not columns:
            return

        decision_column = next(
            (
                column
                for column in columns
                if column[1] == "decision_id"
            ),
            None,
        )
        foreign_key = next(
            (
                foreign_key
                for foreign_key in connection.execute(
                    text(
                        "PRAGMA foreign_key_list(decision_activities)"
                    )
                ).fetchall()
                if foreign_key[3] == "decision_id"
            ),
            None,
        )

        if (
            decision_column is not None
            and decision_column[3] == 0
            and foreign_key is not None
            and str(foreign_key[6]).upper() == "SET NULL"
        ):
            return

        connection.execute(
            text(
                "ALTER TABLE decision_activities "
                "RENAME TO decision_activities_legacy"
            )
        )
        connection.execute(
            text(
                """
                CREATE TABLE decision_activities (
                    id INTEGER PRIMARY KEY,
                    decision_id INTEGER,
                    workspace_id VARCHAR,
                    actor_user_id VARCHAR,
                    activity_type VARCHAR NOT NULL,
                    decision_title VARCHAR,
                    message VARCHAR NOT NULL,
                    created_at TIMESTAMP,
                    FOREIGN KEY (decision_id)
                        REFERENCES decisions(id)
                        ON DELETE SET NULL
                )
                """
            )
        )
        connection.execute(
            text(
                """
                INSERT INTO decision_activities (
                    id,
                    decision_id,
                    workspace_id,
                    actor_user_id,
                    activity_type,
                    decision_title,
                    message,
                    created_at
                )
                SELECT
                    id,
                    decision_id,
                    workspace_id,
                    actor_user_id,
                    activity_type,
                    decision_title,
                    message,
                    created_at
                FROM decision_activities_legacy
                """
            )
        )
        connection.execute(
            text("DROP TABLE decision_activities_legacy")
        )
        connection.execute(
            text(
                """
                CREATE INDEX IF NOT EXISTS idx_decision_activities_workspace_id
                ON decision_activities (workspace_id)
                """
            )
        )
        connection.execute(
            text(
                """
                CREATE INDEX IF NOT EXISTS idx_decision_activities_decision_workspace
                ON decision_activities (decision_id, workspace_id)
                """
            )
        )
        connection.execute(
            text(
                """
                CREATE INDEX IF NOT EXISTS idx_decision_activities_actor_user_id
                ON decision_activities (actor_user_id)
                """
            )
        )


ensure_decision_activity_delete_history()


# =========================
# Decision Optional Column Backfill For Existing Development Databases
# =========================

def ensure_decision_optional_columns():
    with engine.begin() as connection:
        column_names = get_table_columns(connection, "decisions")

        if "confidence_score" not in column_names:
            connection.execute(
                text(
                    "ALTER TABLE decisions "
                    "ADD COLUMN confidence_score VARCHAR"
                )
            )

        if "metric_column" not in column_names:
            connection.execute(
                text(
                    "ALTER TABLE decisions "
                    "ADD COLUMN metric_column VARCHAR"
                )
            )

        if "assigned_user_id" not in column_names:
            connection.execute(
                text(
                    "ALTER TABLE decisions "
                    "ADD COLUMN assigned_user_id VARCHAR"
                )
            )

        if "updated_at" not in column_names:
            connection.execute(
                text(
                    "ALTER TABLE decisions "
                    "ADD COLUMN updated_at TIMESTAMP"
                )
            )

        for column_name, column_type in [
            ("action", "TEXT"),
            ("recommendation_text", "TEXT"),
            ("recommendation_source", "VARCHAR"),
            ("recommendation_context", "TEXT"),
            ("outcome_dataset_id", "INTEGER"),
            ("evidence_dataset_ids", "TEXT"),
            ("evidence_metrics", "TEXT"),
            ("outcome_baseline_value", "FLOAT"),
            ("outcome_measured_value", "FLOAT"),
            ("outcome_delta_percent", "FLOAT"),
            ("outcome_measured_at", "TIMESTAMP"),
            ("creation_request_key", "VARCHAR(64)"),
            ("creation_payload_hash", "VARCHAR(64)"),
            ("metric_review_json", "TEXT"),
            ("metric_scope_hash", "VARCHAR(64)"),
            ("next_metric_check", "TIMESTAMP"),
            ("planned_start_date", "DATE"),
        ]:
            if column_name not in column_names:
                connection.execute(
                    text(
                        f"ALTER TABLE decisions "
                        f"ADD COLUMN {column_name} {column_type}"
                    )
                )

        connection.execute(text(
            "CREATE UNIQUE INDEX IF NOT EXISTS uq_decisions_creation_request_key "
            "ON decisions (creation_request_key)"
        ))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_decisions_due_metric_check "
                                "ON decisions(next_metric_check) WHERE next_metric_check IS NOT NULL"))
        connection.execute(text("CREATE INDEX IF NOT EXISTS ix_decisions_similar_plan "
                                "ON decisions(metric_scope_hash) WHERE metric_scope_hash IS NOT NULL"))

        # Older decisions predate the explicit action field. Their title is
        # the safest migration value until the owner edits the action.
        connection.execute(
            text(
                "UPDATE decisions SET action = title "
                "WHERE action IS NULL OR trim(action) = ''"
            )
        )


ensure_decision_optional_columns()


# =========================
# Dataset Source Metadata Backfill For CSV And Future Connectors
# =========================

def ensure_dataset_source_columns():
    with engine.begin() as connection:
        column_names = get_table_columns(connection, "datasets")

        if "source_type" not in column_names:
            connection.execute(
                text(
                    "ALTER TABLE datasets "
                    "ADD COLUMN source_type VARCHAR DEFAULT 'csv'"
                )
            )

        if "source_config" not in column_names:
            connection.execute(
                text(
                    "ALTER TABLE datasets "
                    "ADD COLUMN source_config TEXT"
                )
            )

        connection.execute(
            text(
                """
                UPDATE datasets
                SET source_type = 'csv'
                WHERE source_type IS NULL
                OR source_type = ''
                """
            )
        )

        connection.execute(
            text(
                """
                CREATE INDEX IF NOT EXISTS idx_datasets_source_type
                ON datasets (source_type)
                """
            )
        )


ensure_dataset_source_columns()


# =========================
# Canonical Entity Confidence Backfill For Existing Workspaces
# =========================

def ensure_canonical_entity_columns():
    with engine.begin() as connection:
        column_names = get_table_columns(
            connection,
            "canonical_entities",
        )
        if "confidence" not in column_names:
            connection.execute(
                text(
                    "ALTER TABLE canonical_entities "
                    "ADD COLUMN confidence FLOAT DEFAULT 1.0"
                )
            )


ensure_canonical_entity_columns()


def ensure_dataset_storage_columns():
    with engine.begin() as connection:
        column_names = get_table_columns(connection, "datasets")
        if "storage_provider" not in column_names:
            connection.execute(
                text(
                    "ALTER TABLE datasets "
                    "ADD COLUMN storage_provider VARCHAR"
                )
            )


ensure_dataset_storage_columns()


# =========================
# Decision Title Cleanup For Existing Required Records
# =========================

def normalize_existing_decision_titles():
    with engine.begin() as connection:
        connection.execute(
            text(
                """
                UPDATE decisions
                SET title = trim(title)
                WHERE title IS NOT NULL
                """
            )
        )

        connection.execute(
            text(
                """
                UPDATE decisions
                SET title = 'Untitled decision'
                WHERE title IS NULL
                OR title = ''
                """
            )
        )


normalize_existing_decision_titles()


# =========================
# Decision Text Cleanup For Existing Whitespace Only Records
# =========================

def normalize_existing_decision_text_columns():
    text_columns = [
        "description",
        "notes",
        "expected_outcome",
        "actual_outcome",
        "lessons_learned",
        "recommendation_text",
        "recommendation_context",
        "confidence_score",
    ]

    with engine.begin() as connection:
        for column_name in text_columns:
            connection.execute(
                text(
                    f"""
                    UPDATE decisions
                    SET {column_name} = NULL
                    WHERE {column_name} IS NOT NULL
                    AND trim({column_name}) = ''
                    """
                )
            )

            connection.execute(
                text(
                    f"""
                    UPDATE decisions
                    SET {column_name} = trim({column_name})
                    WHERE {column_name} IS NOT NULL
                    """
                )
            )


normalize_existing_decision_text_columns()


# =========================
# Decision Controlled Value Cleanup For Existing Portfolio Metrics
# =========================

def normalize_existing_decision_controlled_columns():
    with engine.begin() as connection:
        connection.execute(
            text(
                """
                UPDATE decisions
                SET status = trim(status)
                WHERE status IS NOT NULL
                """
            )
        )

        connection.execute(
            text(
                """
                UPDATE decisions
                SET status = 'planned'
                WHERE status IS NULL
                OR status = ''
                OR status NOT IN (
                    'planned',
                    'in_progress',
                    'completed',
                    'cancelled',
                    'archived'
                )
                """
            )
        )

        connection.execute(
            text(
                """
                UPDATE decisions
                SET priority = trim(priority)
                WHERE priority IS NOT NULL
                """
            )
        )

        connection.execute(
            text(
                """
                UPDATE decisions
                SET priority = 'medium'
                WHERE priority IS NULL
                OR priority = ''
                OR priority NOT IN (
                    'high',
                    'medium',
                    'low'
                )
                """
            )
        )

        connection.execute(
            text(
                """
                UPDATE decisions
                SET category = trim(category)
                WHERE category IS NOT NULL
                """
            )
        )

        connection.execute(
            text(
                """
                UPDATE decisions
                SET category = 'general'
                WHERE category IS NULL
                OR category = ''
                OR category NOT IN (
                    'general',
                    'marketing',
                    'sales',
                    'operations',
                    'finance',
                    'hiring',
                    'product'
                )
                """
            )
        )

        connection.execute(
            text(
                """
                UPDATE decisions
                SET outcome_status = trim(outcome_status)
                WHERE outcome_status IS NOT NULL
                """
            )
        )

        connection.execute(
            text(
                """
                UPDATE decisions
                SET outcome_status = NULL
                WHERE outcome_status IS NOT NULL
                AND (
                    outcome_status = ''
                    OR outcome_status NOT IN (
                        'successful',
                        'partially_successful',
                        'unsuccessful'
                    )
                )
                """
            )
        )


normalize_existing_decision_controlled_columns()


def ensure_user_preference_columns():
    with engine.begin() as connection:
        column_names = get_table_columns(
            connection,
            "user_preferences",
        )

        if "metric_targets" not in column_names:
            connection.execute(
                text("ALTER TABLE user_preferences ADD COLUMN metric_targets TEXT")
            )

        if "dashboard_preferences" not in column_names:
            connection.execute(
                text(
                    "ALTER TABLE user_preferences "
                    "ADD COLUMN dashboard_preferences TEXT"
                )
            )

        if "dashboard_dataset_ids" not in column_names:
            connection.execute(
                text(
                    "ALTER TABLE user_preferences "
                    "ADD COLUMN dashboard_dataset_ids TEXT"
                )
            )

        if "dashboard_views" not in column_names:
            connection.execute(
                text(
                    "ALTER TABLE user_preferences "
                    "ADD COLUMN dashboard_views TEXT"
                )
            )

        if "selected_dashboard" not in column_names:
            connection.execute(
                text(
                    "ALTER TABLE user_preferences "
                    "ADD COLUMN selected_dashboard VARCHAR"
                )
            )


ensure_user_preference_columns()


def ensure_user_preference_workspace_uniqueness():
    if engine.dialect.name != "sqlite":
        return

    with engine.begin() as connection:
        indexes = connection.execute(
            text("PRAGMA index_list(user_preferences)")
        ).fetchall()
        has_single_user_unique_index = False

        for index in indexes:
            index_name = index[1]
            is_unique = bool(index[2])

            if not is_unique:
                continue

            indexed_columns = connection.execute(
                text(f"PRAGMA index_info({index_name})")
            ).fetchall()
            column_names = [
                column[2]
                for column in indexed_columns
            ]

            if column_names == ["clerk_user_id"]:
                has_single_user_unique_index = True
                break

        if has_single_user_unique_index:
            connection.execute(
                text(
                    """
                    DROP TABLE IF EXISTS
                    user_preferences_workspace_migration
                    """
                )
            )
            connection.execute(
                text(
                    """
                    CREATE TABLE user_preferences_workspace_migration (
                        id INTEGER NOT NULL,
                        clerk_user_id VARCHAR NOT NULL,
                        workspace_id VARCHAR,
                        selected_dataset_id INTEGER,
                        selected_metric VARCHAR,
                        metric_targets TEXT,
                        dashboard_preferences TEXT,
                        dashboard_dataset_ids TEXT,
                        dashboard_views TEXT,
                        selected_dashboard VARCHAR,
                        created_at TIMESTAMP,
                        PRIMARY KEY (id)
                    )
                    """
                )
            )
            connection.execute(
                text(
                    """
                    INSERT INTO user_preferences_workspace_migration (
                        id,
                        clerk_user_id,
                        workspace_id,
                        selected_dataset_id,
                        selected_metric,
                        metric_targets,
                        dashboard_preferences,
                        dashboard_dataset_ids,
                        dashboard_views,
                        selected_dashboard,
                        created_at
                    )
                    SELECT
                        id,
                        clerk_user_id,
                        workspace_id,
                        selected_dataset_id,
                        selected_metric,
                        metric_targets,
                        dashboard_preferences,
                        dashboard_dataset_ids,
                        dashboard_views,
                        selected_dashboard,
                        created_at
                    FROM user_preferences
                    """
                )
            )
            connection.execute(
                text("DROP TABLE user_preferences")
            )
            connection.execute(
                text(
                    """
                    ALTER TABLE user_preferences_workspace_migration
                    RENAME TO user_preferences
                    """
                )
            )

        connection.execute(
            text(
                """
                CREATE UNIQUE INDEX IF NOT EXISTS
                uq_user_preferences_user_workspace
                ON user_preferences (clerk_user_id, workspace_id)
                """
            )
        )
        connection.execute(
            text(
                """
                CREATE INDEX IF NOT EXISTS idx_user_preferences_clerk_user_id
                ON user_preferences (clerk_user_id)
                """
            )
        )
        connection.execute(
            text(
                """
                CREATE INDEX IF NOT EXISTS idx_user_preferences_workspace_id
                ON user_preferences (workspace_id)
                """
            )
        )
        connection.execute(
            text(
                """
                CREATE INDEX IF NOT EXISTS idx_user_preferences_user_workspace
                ON user_preferences (clerk_user_id, workspace_id)
                """
            )
        )


ensure_user_preference_workspace_uniqueness()


def ensure_dataset_share_token_column():
    with engine.begin() as connection:
        column_names = get_table_columns(connection, "datasets")

        if "share_token" not in column_names:
            connection.execute(
                text("ALTER TABLE datasets ADD COLUMN share_token VARCHAR")
            )

        connection.execute(
            text(
                """
                CREATE UNIQUE INDEX IF NOT EXISTS idx_datasets_share_token
                ON datasets (share_token)
                """
            )
        )


ensure_dataset_share_token_column()


def ensure_dashboard_shares_table():
    with engine.begin() as connection:
        connection.execute(
            text(
                """
                CREATE TABLE IF NOT EXISTS dashboard_shares (
                    id INTEGER PRIMARY KEY,
                    dataset_id INTEGER NOT NULL,
                    dashboard_key VARCHAR NOT NULL,
                    share_token VARCHAR NOT NULL,
                    created_at TIMESTAMP,
                    CONSTRAINT uq_dashboard_shares_dataset_dashboard
                    UNIQUE (dataset_id, dashboard_key)
                )
                """
            )
        )
        connection.execute(
            text(
                """
                CREATE UNIQUE INDEX IF NOT EXISTS idx_dashboard_shares_share_token
                ON dashboard_shares (share_token)
                """
            )
        )
        connection.execute(
            text(
                """
                CREATE INDEX IF NOT EXISTS idx_dashboard_shares_dataset_dashboard
                ON dashboard_shares (dataset_id, dashboard_key)
                """
            )
        )


ensure_dashboard_shares_table()


def ensure_weekly_report_delivery_columns():
    with engine.begin() as connection:
        column_names = get_table_columns(
            connection,
            "weekly_report_preferences",
        )

        for column_name, column_type in [
            ("business_report_id", "VARCHAR"),
            ("weekly_report_definition", "TEXT"),
            ("recipient_emails", "TEXT"),
            ("delivery_settings_configured", "INTEGER NOT NULL DEFAULT 0"),
            (
                "relationship_focus",
                "TEXT",
            ),
            (
                "metric_targets",
                "TEXT",
            ),
            (
                "sender_name",
                "VARCHAR",
            ),
            (
                "sender_email",
                "VARCHAR",
            ),
            (
                "reply_to_email",
                "VARCHAR",
            ),
            (
                "subject_prefix",
                "VARCHAR",
            ),
            (
                "smtp_host",
                "VARCHAR",
            ),
            (
                "smtp_port",
                "INTEGER",
            ),
            (
                "smtp_username",
                "VARCHAR",
            ),
            (
                "smtp_password",
                "TEXT",
            ),
            (
                "smtp_use_tls",
                "INTEGER",
            ),
            (
                "smtp_use_ssl",
                "INTEGER",
            ),
            (
                "last_sent_at",
                "TIMESTAMP",
            ),
            (
                "last_send_status",
                "VARCHAR",
            ),
            (
                "last_send_error",
                "TEXT",
            ),
        ]:
            if column_name not in column_names:
                connection.execute(
                    text(
                        "ALTER TABLE weekly_report_preferences "
                        f"ADD COLUMN {column_name} {column_type}"
                    )
                )

        if get_table_columns(connection, "business_reports"):
            connection.execute(text("""
                UPDATE weekly_report_preferences
                SET weekly_report_definition = (
                    SELECT definition FROM business_reports
                    WHERE business_reports.id = weekly_report_preferences.business_report_id
                      AND business_reports.workspace_id = weekly_report_preferences.workspace_id
                )
                WHERE weekly_report_definition IS NULL AND business_report_id IS NOT NULL
            """))

        if "delivery_settings_configured" not in column_names:
            # Preserve earlier delivery choices; only untouched saved reports get the new default.
            connection.execute(text("""
                UPDATE weekly_report_preferences SET delivery_settings_configured = 1
                WHERE enabled = 1 OR last_send_status IS NOT NULL
                   OR (recipient_emails IS NOT NULL AND TRIM(recipient_emails) NOT IN ('', '[]'))
            """))
            connection.execute(text("""
                UPDATE weekly_report_preferences SET enabled = 1
                WHERE delivery_settings_configured = 0
                  AND (weekly_report_definition IS NOT NULL OR business_report_id IS NOT NULL)
            """))

        connection.execute(
            text(
                """
                CREATE INDEX IF NOT EXISTS
                idx_weekly_report_preferences_enabled_day
                ON weekly_report_preferences (enabled, delivery_day)
                """
            )
        )


ensure_weekly_report_delivery_columns()


# =========================
# Organization Owner Membership Backfill For Workspace Role Readiness
# =========================

def ensure_organization_owner_memberships():
    with engine.begin() as connection:
        connection.execute(
            text(
                """
                INSERT INTO organization_members (
                    organization_id,
                    clerk_user_id,
                    role,
                    created_at
                )
                SELECT
                    organizations.id,
                    organizations.owner_user_id,
                    'owner',
                    CURRENT_TIMESTAMP
                FROM organizations
                WHERE NOT EXISTS (
                    SELECT 1
                    FROM organization_members
                    WHERE organization_members.organization_id = organizations.id
                    AND organization_members.clerk_user_id = organizations.owner_user_id
                )
                """
            )
        )


ensure_organization_owner_memberships()


def ensure_canonical_decisions():
    from app.modules.decisions.duplicates import reconcile_duplicate_decisions

    with engine.begin() as connection:
        reconcile_duplicate_decisions(connection)


ensure_canonical_decisions()

if _schema_lock_connection is not None:
    _schema_lock_connection.execute(text("SELECT pg_advisory_unlock(59831, 2)"))
    _schema_lock_connection.commit()
    _schema_lock_connection.close()

app = FastAPI(
    title="Decisionate API"
)
app.include_router(application_router)
install_marketing_hooks()
app.include_router(marketing_router)


def get_allowed_origins():
    runtime = get_runtime_configuration()
    configured_origins = list(runtime.cors_allowed_origins)
    for application in applications(include_hosted=False).values():
        if not application.is_default:
            configured_origins.extend(application.allowed_origins)
    configured_web_origin = runtime.web_url.strip().rstrip("/")

    if (
        configured_web_origin and
        configured_web_origin not in configured_origins
    ):
        configured_origins.append(configured_web_origin)

    # Decisionate is served from both the apex and www production hostnames.
    # Treat those two explicitly-owned origins as aliases so a deployment does
    # not silently lose CORS when the web host redirects between them.
    decisionate_origins = {
        "https://decisionate.ca",
        "https://www.decisionate.ca",
    }
    configured_hosts = {
        origin
        for origin in configured_origins
        if origin in decisionate_origins
    }
    if configured_hosts:
        configured_origins.extend(
            origin
            for origin in decisionate_origins
            if origin not in configured_origins
        )

    if configured_origins:
        return configured_origins

    return [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:3001",
        "http://127.0.0.1:3001",
    ]


# =========================
# API Authentication Boundary For Protected Product Routes
# =========================

def _load_subscription_access_state(workspace_id):
    from app.modules.billing.renewals import reconcile_subscription_if_needed

    db = SessionLocal()
    try:
        subscription = get_subscription_for_workspace(db, workspace_id)
        reconcile_subscription_if_needed(db, subscription)
        return build_subscription_access_state(subscription)
    finally:
        db.close()


@app.middleware("http")
async def enforce_product_route_auth(
    request,
    call_next,
):
    protected_prefixes = (
        "/datasets",
        "/organizations",
        "/alerts",
        "/forecasting",
        "/decisions",
        "/billing",
        "/ai",
        "/marketing",
        "/api/v2/budget-plans",
        "/api/v2/performance-analyses",
        "/api/v2/share-emails",
    )

    if (
        request.method != "OPTIONS"
        and request.url.path.startswith(protected_prefixes)
        and request.url.path not in {
            "/datasets/source-connections/sync-due",
            "/alerts/weekly-report/send-due",
            "/billing/lifecycle/send-due",
            "/billing/webhook",
            "/marketing/consent",
            "/marketing/webhook",
            "/marketing/unsubscribe",
            "/marketing/reconcile",
        }
        and not request.url.path.startswith("/billing/webhook/")
    ):
        try:
            management_options = {"allow_managed_client_workspace": True} if is_organization_management_path(request.url.path) else {}
            request.state.auth_context = await run_in_threadpool(
                get_auth_context,
                request,
                **management_options,
            )
        except HTTPException as error:
            return JSONResponse(
                status_code=error.status_code,
                content={
                    "detail": error.detail,
                },
            )

        if get_runtime_configuration().app_env == "production":
            allowed = await run_in_threadpool(
                consume_workspace_request, request.state.auth_context.workspace_id,
            )
            if not allowed:
                return JSONResponse(
                    status_code=429, content={"detail": "Workspace request limit reached. Please wait a minute."},
                    headers={"Retry-After": "60"},
                )

        if not is_subscription_exempt_path(request.url.path):
            from app.modules.billing.service import BillingProviderUnavailable
            try:
                access_state = await run_in_threadpool(
                    _load_subscription_access_state,
                    request.state.auth_context.workspace_id,
                )
            except BillingProviderUnavailable:
                return JSONResponse(
                    status_code=503,
                    content={"detail": "Subscription status could not be verified. Please retry shortly."},
                    headers={"Retry-After": "60"},
                )
            if not access_state.access_allowed:
                return JSONResponse(
                    status_code=402,
                    content={
                        "detail": subscription_access_error(access_state),
                        "subscription_required": True,
                        "subscription_status": access_state.status,
                        "current_period_end": (
                            access_state.current_period_end.isoformat()
                            if access_state.current_period_end
                            else None
                        ),
                        "grace_period_end": (
                            access_state.grace_period_end.isoformat()
                            if access_state.grace_period_end
                            else None
                        ),
                    },
                )

    if not billing_enforcement_enabled() and request.url.path in {
        "/billing/checkout", "/billing/portal", "/billing/ai-credits/topup",
    }:
        return JSONResponse(status_code=503, content={"detail": "Billing is not enabled."})

    return await call_next(
        request,
    )


@app.middleware("http")
async def collect_product_usage_activity(
    request,
    call_next,
):
    return await collect_usage_activity(
        request,
        call_next,
    )

app.add_middleware(RequestBodyLimitMiddleware)

app.include_router(
    datasets_router,
    prefix="/datasets",
    tags=["datasets"],
)
app.include_router(correlation_router)
app.include_router(reports_router)
app.include_router(public_reports_router)
app.include_router(share_emails_router)
app.include_router(budget_planner_router)
app.include_router(performance_router)

app.include_router(
    organization_router,
    prefix="/organizations",
    tags=["organizations"],
)

app.include_router(
    alerts_router,
    prefix="/alerts",
    tags=["alerts"],
)

app.include_router(
    billing_router,
    prefix="/billing",
    tags=["billing"],
)

app.include_router(
    oauth_router,
    prefix="/oauth",
    tags=["oauth"],
)

app.include_router(
    ai_router,
    prefix="/ai",
    tags=["ai"],
)

app.include_router(
    forecasting_router,
    prefix="/forecasting",
    tags=["forecasting"],
)

app.include_router(
    public_dashboard_router,
    prefix="/public",
    tags=["public"],
)

app.include_router(
    demo_dashboard_router,
    prefix="/public",
    tags=["public-demo"],
)

app.include_router(
    decisions_router.router
)

app.include_router(
    platform_admin_router,
    prefix="/admin",
    tags=["platform-admin"],
)
app.include_router(white_label_router)
app.include_router(white_label_availability_router)
app.include_router(hosted_portal_router)
app.include_router(hosted_subdomain_router)
app.include_router(hosted_subdomain_admin_router)

app.include_router(
    maintenance_router,
    prefix="/maintenance",
    tags=["maintenance"],
)

app.include_router(
    support_router,
    prefix="/support",
    tags=["support"],
)

@app.get("/")
def root():
    return {
        "message": "Decisionate API"
    }


@app.get("/health")
def health():
    try:
        analytics_status = build_analytics_engine_status()
        health_status = "ok"
    except (OSError, ValueError) as error:
        health_status = "degraded"
        analytics_status = {
            "engine": "unavailable",
            "storage_format": "unknown",
            "error": str(error),
        }

    return JSONResponse(
        content={
            "status": health_status,
            "service": "decisionate-api",
            "capabilities": {
                "ai": build_ai_status(),
                "analytics": analytics_status,
                "storage": build_storage_status(),
                "cache": build_cache_status(),
                "alerts": {
                    "server_smtp_configured": (
                        is_email_delivery_configured()
                    ),
                    "scheduler_configured": bool(
                        os.getenv(
                            "ALERTS_SCHEDULER_SECRET",
                            "",
                        ).strip()
                    ),
                },
                "connectors": {
                    "google_analytics": {
                        "configured": is_google_analytics_connector_available(),
                    },
                    "scheduler_configured": bool(
                        os.getenv("CONNECTORS_SCHEDULER_SECRET", "").strip()
                    ),
                },
                "billing": {
                    "enabled": billing_enforcement_enabled(),
                    "provider": get_billing_config()["provider"],
                    "configured": is_billing_configured(),
                    "lifecycle_scheduler_configured": bool(
                        get_billing_scheduler_secret()
                    ),
                },
            "security": build_security_configuration_status(),
            "configuration": build_runtime_configuration_status(),
            },
        },
        headers={"Cache-Control": "no-store"},
    )


@app.get("/ready")
def readiness():
    from app.infrastructure.readiness import check_service_readiness
    status = check_service_readiness()
    return JSONResponse(
        status_code=200 if status["ready"] else 503,
        content=status,
        headers={"Cache-Control": "no-store"},
    )


@app.exception_handler(Exception)
async def handle_unexpected_exception(
    request,
    error,
):
    logger.exception(
        "Unhandled API error",
        extra={
            "method": request.method,
            "path": request.url.path,
        },
    )
    return JSONResponse(
        status_code=500,
        content={
            "detail": "The request could not be completed. Please try again shortly.",
        },
    )


# Keep CORS headers on responses generated by the outer server error handler.
# This lets the web client receive a useful API error instead of reporting it
# as a browser-only CORS failure.
install_api_contract(app)
app = ApplicationCORSMiddleware(
    ApplicationContextMiddleware(
        GZipMiddleware(app, minimum_size=1000),
    ),
    allow_origins=get_allowed_origins(),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
