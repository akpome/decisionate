"""Platform administration endpoints and operational reporting.

This module serves the internal platform-admin console. It intentionally keeps
administrative reads separate from workspace-facing routes because the console
needs cross-workspace data such as subscription state, owner identity, usage,
and lifecycle activity. Most handlers use the synchronous SQLAlchemy session
factory; synchronous handlers are therefore preferred for database-heavy
requests so FastAPI can run them in its worker pool.

Several records predate explicit workspace ownership. Dataset rows can fall
back to ``user_id`` and decision rows can fall back to ``clerk_user_id`` when
``workspace_id`` is null. Any aggregate added to the admin response must
preserve those legacy ownership rules or older customer data will disappear
from the console.
"""

import json
import logging
import os
import re
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import Column, DateTime, Integer, String, Text
from sqlalchemy import and_, case, func, or_
from sqlalchemy.dialects.postgresql import insert as postgres_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert

from app.db.database import Base, SessionLocal
from app.modules.applications import workspace_application_scope, workspace_belongs_to_application, workspace_scoped
from app.infrastructure.object_storage import (
    get_dataset_storage_reference,
    get_object_storage,
)
from app.db.models import (
    AIUsageEvent,
    AICreditPurchase,
    AppUser,
    AuthIdentity,
    CanonicalEntity,
    DashboardShare,
    DataSourceConnection,
    DatasetAnalysis,
    Dataset,
    DatasetJoinCache,
    DatasetRelationship,
    EntityIdentity,
    Organization,
    OrganizationInvite,
    OrganizationMember,
    OAuthConnectionState,
    OAuthCredential,
    PlatformBillingSettings,
    PlatformEmailSettings,
    PlatformMaintenanceNotice,
    PlatformAdminRole,
    UserPreference,
    WeeklyReportDeliveryLog,
    WeeklyReportPreference,
    UsageActivityEvent,
    WorkspaceSubscription,
    WorkspaceApplication,
    WorkspaceRequestBudget,
    utc_now,
)
from app.modules.ai.service import build_ai_status
from app.modules.alerts.email_delivery import (
    get_platform_email_settings,
    is_email_delivery_configured,
    send_platform_system_email,
)
from app.modules.auth_context import get_auth_context
from app.infrastructure.ingestion_jobs import ensure_workspace_jobs_idle, delete_workspace_ingestion_jobs
from app.modules.billing.notifications import get_workspace_owner_email
from app.modules.organizations.branding import get_client_email_branding
from app.modules.organizations.email_association import require_unassigned_workspace_email, WORKSPACE_EMAIL_CONFLICT
from app.modules.organizations.ownership import has_accepted_owner, is_workspace_owner, managed_client_filter, managing_agency_workspace_id
from app.modules.billing.lifecycle import (
    build_subscription_access_state,
)
from app.modules.billing.service import (
    AGENCY_PLAN,
    FREE_PLAN,
    PROFESSIONAL_PLAN,
    BILLING_PRICING_COLUMNS,
    BILLING_PRICE_ID_COLUMNS,
    get_billing_pricing,
    get_billing_config,
    get_ai_credit_allocations,
    get_ai_credit_pack_size,
    normalize_billing_plan,
    is_agency_plan,
)
from app.modules.identity.service import (
    find_internal_user_id,
    link_external_identity,
    lock_user_email,
    new_internal_user_id,
    normalize_user_email,
    resolve_user_reference,
)
from app.modules.datasets.services.analytics_engine import (
    build_analytics_engine_status,
)
from app.security.secrets import encrypt_secret
from app.modules.decisions.activity_models import DecisionActivity
from app.modules.decisions.models import Decision, DecisionCreationRequest, DecisionDuplicate
from app.modules.maintenance import (
    PlatformAdminMaintenanceResponse,
    MaintenanceNoticeResponse,
    as_utc_datetime,
    serialize_maintenance_notice,
)


router = APIRouter()
logger = logging.getLogger(__name__)

PLATFORM_ADMIN_PERMISSION_DEFINITIONS = (
    {"key": "overview", "label": "Overview and platform analysis"},
    {"key": "workspaces", "label": "Workspaces and membership"},
    {"key": "users", "label": "Users"},
    {"key": "audit", "label": "Audit history"},
    {"key": "alerts", "label": "Alert deliveries"},
    {"key": "analytics", "label": "Usage activity"},
    {"key": "email_settings", "label": "Decisionate email settings"},
    {"key": "credit_settings", "label": "AI credit allocations"},
    {"key": "maintenance", "label": "Maintenance announcements"},
)
PLATFORM_ADMIN_PERMISSION_KEYS = frozenset(
    definition["key"]
    for definition in PLATFORM_ADMIN_PERMISSION_DEFINITIONS
)


class PlatformAdminAuditEvent(Base):
    __tablename__ = "platform_admin_audit_events"

    id = Column(Integer, primary_key=True, index=True)
    admin_user_id = Column(String, nullable=False, index=True)
    organization_id = Column(Integer, nullable=True, index=True)
    target_user_id = Column(String, nullable=True)
    target_email = Column(String, nullable=True)
    action = Column(String, nullable=False, index=True)
    details = Column(Text, nullable=True)
    created_at = Column(DateTime, default=utc_now, index=True)


class PlatformAdminOverviewResponse(BaseModel):
    organization_count: int
    member_count: int
    dataset_count: int
    decision_count: int
    recommendation_count: int
    evaluated_recommendation_count: int
    successful_recommendation_count: int
    recommendation_success_rate: float | None
    evaluated_decision_count: int
    lesson_count: int
    alert_delivery_count: int
    failed_alert_delivery_count: int
    usage_event_count: int
    alert_status: dict
    ai_status: dict
    analytics_status: dict


class PlatformAdminAccessResponse(BaseModel):
    custom_domain_enabled: bool = False
    allowed: bool
    full_access: bool = False
    permissions: list[str] = Field(default_factory=list)
    available_permissions: list[dict[str, str]] = Field(
        default_factory=list,
    )


class PlatformAdminOrganizationResponse(BaseModel):
    id: int
    name: str
    owner_user_id: str
    owner_email: str | None = None
    owner_name: str | None = None
    business_type: str | None = None
    country: str | None = None
    industry: str | None = None
    company_size: str | None = None
    agency_client_count: str | None = None
    role: str | None = None
    primary_goal: str | None = None
    client_workspace_count: int = 0
    created_at: str | None
    plan: str
    subscription_status: str
    billing_expires_at: str | None = None
    account_status: str = "free"
    trial_started_at: str | None = None
    trial_ends_at: str | None = None
    billing_provider: str | None = None
    billing_interval: str | None = None
    provider_customer_id: str | None = None
    provider_subscription_id: str | None = None
    price_id: str | None = None
    current_period_start: str | None = None
    cancel_at_period_end: bool = False
    canceled_at: str | None = None
    additional_client_workspaces: int = 0
    additional_ai_credit_packs: int = 0
    ai_credit_topup_credits: int = 0
    ai_credits_used: int = 0
    ai_credit_limit: int = 0
    ai_credits_remaining: int = 0
    last_activity_at: str | None = None
    member_count: int
    dataset_count: int
    decision_count: int
    evaluated_decision_count: int


@dataclass(frozen=True)
class PlatformAdminOrganizationContext:
    """Request-scoped aggregates used to render the customer table.

    The organization endpoint returns one denormalized row per workspace. The
    old serializer queried each related table once per organization, which
    made response time grow linearly with customer count. These maps are loaded
    once with grouped queries and then read while serializing each row.

    Keys are workspace owner IDs except ``member_counts``, which is keyed by
    organization database ID. ``last_activity_at`` combines dataset,
    decision, usage, and AI activity so the UI retains the same meaning as the
    legacy serializer.
    """
    subscriptions: dict[str, WorkspaceSubscription]
    client_workspace_counts: dict[str, int]
    owner_emails: dict[str, str | None]
    owner_names: dict[str, str | None]
    member_counts: dict[int, int]
    dataset_counts: dict[str, int]
    decision_counts: dict[str, int]
    evaluated_decision_counts: dict[str, int]
    last_activity_at: dict[str, datetime | None]
    ai_credit_allocations: dict[str, int]
    ai_credit_pack_size: int


class PlatformAdminOrganizationCreate(BaseModel):
    name: str
    owner_email: str
    plan: str = "free"
    billing_expires_at: datetime | None = None
    member_emails: list[str] = Field(default_factory=list)


class PlatformAdminSubscriptionUpdate(BaseModel):
    plan: str = "free"
    billing_expires_at: datetime | None = None


class PlatformAdminAccountProfileResponse(BaseModel):
    account_type: str
    account_name: str


class PlatformAdminUserResponse(BaseModel):
    clerk_user_id: str
    email: str | None = None
    access_paused: bool = False
    organization_count: int
    organization_names: list[str]
    roles: list[str]
    account_types: list[str] = Field(default_factory=list)
    account_profiles: list[PlatformAdminAccountProfileResponse] = Field(
        default_factory=list,
    )
    owner: bool
    protected: bool = False
    platform_admin: bool = False
    platform_admin_permissions: list[str] = Field(default_factory=list)


class PlatformAdminMemberResponse(BaseModel):
    id: int
    clerk_user_id: str
    email: str | None = None
    role: str
    created_at: str | None


class PlatformAdminMemberRoleUpdate(BaseModel):
    role: str


class PlatformAdminMemberCreate(BaseModel):
    clerk_user_id: str
    role: str = "member"


class PlatformAdminIdentityLinkRequest(BaseModel):
    target_user_id: str


class PlatformAdminIdentityLinkResponse(BaseModel):
    internal_user_id: str


class PlatformAdminAdministratorCreate(BaseModel):
    user_references: list[str] = Field(default_factory=list)
    permissions: list[str] = Field(default_factory=list)


class PlatformAdminAdministratorRecord(BaseModel):
    user_id: str
    email: str | None = None
    permissions: list[str]


class PlatformAdminAdministratorResponse(BaseModel):
    administrators: list[PlatformAdminAdministratorRecord]


class PlatformAdminDeleteConfirmation(BaseModel):
    confirmation: str


class PlatformAdminUserDeleteRequest(PlatformAdminDeleteConfirmation):
    user_id: str


class PlatformAdminDeleteResponse(BaseModel):
    deleted: bool
    summary: dict[str, int]


class PlatformAdminInviteResponse(BaseModel):
    id: int
    email: str
    role: str
    status: str
    created_at: str | None


class PlatformAdminInviteCreate(BaseModel):
    email: str
    role: str = "client"


class PlatformAdminAuditEventResponse(BaseModel):
    id: int
    admin_user_id: str
    organization_id: int | None
    target_user_id: str | None
    target_email: str | None
    action: str
    details: str | None
    created_at: str | None


class PlatformAdminAlertDeliveryResponse(BaseModel):
    id: int
    workspace_id: str
    organization_name: str | None
    status: str
    recipients: list[str]
    subject: str
    delivered_count: int
    metrics_count: int
    error: str | None
    attempted_at: str | None


class PlatformAdminUsageRouteResponse(BaseModel):
    route: str
    method: str
    event_count: int
    successful_count: int
    failed_count: int


class PlatformAdminUsageEventResponse(BaseModel):
    id: int
    actor_user_id: str | None
    workspace_id: str | None
    organization_name: str | None
    route: str
    method: str
    status_code: int
    duration_ms: int
    created_at: str | None


class PlatformAdminAICreditSegmentResponse(BaseModel):
    segment: str
    credits: int
    requests: int
    active_users: int
    workspaces: int


class PlatformAdminAICreditUserResponse(BaseModel):
    user_id: str
    segment: str
    credits: int
    requests: int
    workspaces: int
    attributed: bool


class PlatformAdminAICreditWorkspaceResponse(BaseModel):
    workspace_id: str
    organization_name: str | None
    segment: str
    credits: int
    requests: int
    active_users: int


class PlatformAdminUsageResponse(BaseModel):
    period_days: int
    period_start: str
    period_end: str
    total_events: int
    successful_events: int
    failed_events: int
    active_users: int
    active_workspaces: int
    average_duration_ms: int
    ai_requests: int
    ai_tokens: int
    ai_credits: int
    ai_credit_segments: list[PlatformAdminAICreditSegmentResponse]
    ai_credit_users: list[PlatformAdminAICreditUserResponse]
    ai_credit_workspaces: list[PlatformAdminAICreditWorkspaceResponse]
    top_routes: list[PlatformAdminUsageRouteResponse]
    recent_events: list[PlatformAdminUsageEventResponse]


class PlatformAdminEmailSettingsResponse(BaseModel):
    configured: bool
    source: str
    provider: str
    resend_from_email: str
    resend_from_name: str
    resend_api_key_set: bool
    smtp_host: str
    smtp_port: int
    smtp_username: str
    smtp_password_set: bool
    smtp_from_email: str
    smtp_from_name: str
    smtp_use_tls: bool
    smtp_use_ssl: bool
    smtp_timeout_seconds: int


class PlatformAdminEmailSettingsUpdate(BaseModel):
    provider: str = "smtp"
    resend_api_key: str | None = None
    clear_resend_api_key: bool = False
    resend_from_email: str = ""
    resend_from_name: str = "Decisionate"
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_username: str = ""
    smtp_password: str | None = None
    clear_password: bool = False
    smtp_from_email: str = ""
    smtp_from_name: str = "Decisionate"
    smtp_use_tls: bool = True
    smtp_use_ssl: bool = False


class PlatformAdminMaintenanceUpdate(BaseModel):
    message: str = Field(..., min_length=1, max_length=4000)
    scheduled_at: datetime


class PlatformAdminCreditSettingsResponse(BaseModel):
    source: str
    free_ai_credits: int
    professional_ai_credits: int
    agency_ai_credits: int
    additional_client_workspace_ai_credits: int
    ai_credit_pack_size: int
    professional_monthly_price_cents: int
    professional_annual_price_cents: int
    agency_monthly_price_cents: int
    agency_annual_price_cents: int
    agency_subdomain_monthly_price_cents: int
    agency_subdomain_annual_price_cents: int
    agency_custom_domain_monthly_price_cents: int
    agency_custom_domain_annual_price_cents: int
    additional_client_workspace_monthly_price_cents: int
    additional_client_workspace_annual_price_cents: int
    ai_credit_pack_price_cents: int
    ai_credit_topup_price_cents: int
    professional_price_id: str
    professional_annual_price_id: str
    agency_price_id: str
    agency_annual_price_id: str
    agency_subdomain_price_id: str
    agency_subdomain_annual_price_id: str
    agency_custom_domain_price_id: str
    agency_custom_domain_annual_price_id: str
    client_workspace_addon_price_id: str
    client_workspace_addon_annual_price_id: str
    ai_credit_pack_price_id: str
    ai_credit_topup_price_id: str
    updated_at: str | None


class PlatformAdminCreditSettingsUpdate(BaseModel):
    free_ai_credits: int | None = None
    professional_ai_credits: int | None = None
    agency_ai_credits: int | None = None
    additional_client_workspace_ai_credits: int | None = None
    ai_credit_pack_size: int | None = None
    professional_monthly_price_cents: int | None = None
    professional_annual_price_cents: int | None = None
    agency_monthly_price_cents: int | None = None
    agency_annual_price_cents: int | None = None
    agency_subdomain_monthly_price_cents: int | None = None
    agency_subdomain_annual_price_cents: int | None = None
    agency_custom_domain_monthly_price_cents: int | None = None
    agency_custom_domain_annual_price_cents: int | None = None
    additional_client_workspace_monthly_price_cents: int | None = None
    additional_client_workspace_annual_price_cents: int | None = None
    ai_credit_pack_price_cents: int | None = None
    ai_credit_topup_price_cents: int | None = None
    professional_price_id: str | None = None
    professional_annual_price_id: str | None = None
    agency_price_id: str | None = None
    agency_annual_price_id: str | None = None
    agency_subdomain_price_id: str | None = None
    agency_subdomain_annual_price_id: str | None = None
    agency_custom_domain_price_id: str | None = None
    agency_custom_domain_annual_price_id: str | None = None
    client_workspace_addon_price_id: str | None = None
    client_workspace_addon_annual_price_id: str | None = None
    ai_credit_pack_price_id: str | None = None
    ai_credit_topup_price_id: str | None = None


def configured_platform_admin_references() -> set[str]:
    return {
        user_id.strip()
        for user_id in os.getenv(
            "DECISIONATE_PLATFORM_ADMIN_USER_IDS",
            "",
        ).split(",")
        if user_id.strip()
    }


def configured_platform_admin_emails() -> set[str]:
    return {
        email.strip().lower()
        for email in os.getenv(
            "DECISIONATE_PLATFORM_ADMIN_EMAILS",
            "",
        ).split(",")
        if email.strip()
    }


def ensure_platform_admin_roles() -> None:
    configured_ids = configured_platform_admin_references()
    if not configured_ids:
        return

    db = SessionLocal()
    try:
        insert_role = postgres_insert if db.get_bind().dialect.name == "postgresql" else sqlite_insert
        for configured_id in configured_ids:
            internal_user_id = find_internal_user_id(
                db,
                configured_id,
            )
            if not internal_user_id:
                # The first verified login resolves this configured reference.
                continue

            existing_role = (
                db.query(PlatformAdminRole)
                .filter(PlatformAdminRole.user_id == internal_user_id)
                .first()
            )
            if existing_role is None:
                db.execute(
                    insert_role(PlatformAdminRole)
                    .values(user_id=internal_user_id)
                    .on_conflict_do_nothing(index_elements=[PlatformAdminRole.user_id])
                )
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


def get_platform_admin_user_ids() -> set[str]:
    configured_ids = configured_platform_admin_references()
    configured_emails = configured_platform_admin_emails()
    db = SessionLocal()
    try:
        role_ids = {
            role.user_id
            for role in db.query(PlatformAdminRole).all()
        }
        for configured_id in configured_ids:
            role_ids.add(
                find_internal_user_id(
                    db,
                    configured_id,
                )
                or configured_id
            )
        if configured_emails:
            role_ids.update(
                user.id
                for user in (
                    db.query(AppUser)
                    .filter(
                        func.lower(AppUser.email).in_(
                            configured_emails
                        )
                    )
                    .all()
                )
            )
            role_ids.update(
                identity.user_id
                for identity in (
                    db.query(AuthIdentity)
                    .filter(
                        AuthIdentity.revoked_at.is_(None),
                        func.lower(AuthIdentity.email).in_(
                            configured_emails
                        )
                    )
                    .all()
                )
            )
        if role_ids:
            return role_ids
    finally:
        db.close()

    # Bootstrap fallback for a database created before internal grants existed.
    if not configured_ids:
        return set()

    db = SessionLocal()
    try:
        resolved_ids = set()
        for configured_id in configured_ids:
            resolved_ids.add(
                find_internal_user_id(
                    db,
                    configured_id,
                )
                or configured_id
            )
        return resolved_ids
    finally:
        db.close()


def platform_admin_role(db, user_id: str):
    return (
        db.query(PlatformAdminRole)
        .filter(PlatformAdminRole.user_id == user_id)
        .first()
    )


def platform_admin_is_full_access(db, user_id: str) -> bool:
    role = platform_admin_role(db, user_id)
    if role is None:
        return user_id in get_platform_admin_user_ids()

    # Existing platform-admin grants predate scoped access and remain full
    # access until explicitly replaced by a permissions JSON document.
    return not str(role.permissions or "").strip()


def platform_admin_permission_set(db, user_id: str) -> set[str]:
    if platform_admin_is_full_access(db, user_id):
        return set(PLATFORM_ADMIN_PERMISSION_KEYS)

    role = platform_admin_role(db, user_id)
    if role is None:
        return set()
    try:
        permissions = json.loads(role.permissions or "[]")
    except (TypeError, json.JSONDecodeError):
        return set()

    if not isinstance(permissions, list):
        return set()
    return {
        str(permission).strip()
        for permission in permissions
        if str(permission).strip() in PLATFORM_ADMIN_PERMISSION_KEYS
    }


def platform_admin_permission_for_path(path: str) -> str | None:
    clean_path = path.rstrip("/") or "/"
    if clean_path == "/admin/access":
        return None
    if clean_path == "/admin/overview":
        return "overview"
    if clean_path.startswith("/admin/organizations"):
        return "workspaces"
    if clean_path.startswith("/admin/users") or clean_path.startswith(
        "/admin/identity-links"
    ):
        return "users"
    if clean_path.startswith("/admin/audit-events"):
        return "audit"
    if clean_path.startswith("/admin/alert-deliveries"):
        return "alerts"
    if clean_path.startswith("/admin/usage-activity"):
        return "analytics"
    if clean_path.startswith("/admin/email-settings"):
        return "email_settings"
    if clean_path.startswith("/admin/credit-settings"):
        return "credit_settings"
    if clean_path.startswith("/admin/maintenance"):
        return "maintenance"
    if clean_path.startswith("/admin/administrators"):
        return "administrators"
    return None


def require_platform_admin(request: Request):
    auth_context = get_auth_context(request)
    if auth_context.user_id not in get_platform_admin_user_ids():
        raise HTTPException(
            status_code=403,
            detail="Platform admin access required",
        )

    request_url = getattr(request, "url", None)
    request_path = getattr(request_url, "path", "")
    required_permission = platform_admin_permission_for_path(request_path)
    if required_permission:
        db = SessionLocal()
        try:
            if (
                not platform_admin_is_full_access(
                    db,
                    auth_context.user_id,
                )
                and required_permission
                not in platform_admin_permission_set(
                    db,
                    auth_context.user_id,
                )
            ):
                raise HTTPException(
                    status_code=403,
                    detail=(
                        "Platform admin permission required: "
                        f"{required_permission}"
                    ),
                )
        finally:
            db.close()

    return auth_context


def require_platform_admin_full_access(request: Request):
    auth_context = require_platform_admin(request)
    db = SessionLocal()
    try:
        if not platform_admin_is_full_access(db, auth_context.user_id):
            raise HTTPException(
                status_code=403,
                detail="Full platform admin access required",
            )
    finally:
        db.close()
    return auth_context


@router.get(
    "/access",
    response_model=PlatformAdminAccessResponse,
)
async def get_platform_admin_access(
    request: Request,
):
    auth_context = get_auth_context(request)
    allowed = auth_context.user_id in get_platform_admin_user_ids()
    if not allowed:
        return PlatformAdminAccessResponse(allowed=False)

    db = SessionLocal()
    try:
        full_access = platform_admin_is_full_access(
            db,
            auth_context.user_id,
        )
        from app.modules.white_label_availability import availability
        return PlatformAdminAccessResponse(
            allowed=True,
            custom_domain_enabled=availability(db)["custom_domain_enabled"],
            full_access=full_access,
            permissions=sorted(
                platform_admin_permission_set(
                    db,
                    auth_context.user_id,
                )
            ),
            available_permissions=list(
                PLATFORM_ADMIN_PERMISSION_DEFINITIONS
            ),
        )
    finally:
        db.close()


def serialize_platform_admin_email_settings() -> PlatformAdminEmailSettingsResponse:
    settings = get_platform_email_settings()
    return PlatformAdminEmailSettingsResponse(
        configured=bool(settings["configured"]),
        source=str(settings["source"]),
        provider=str(settings["provider"]),
        resend_from_email=str(settings["resend_from_email"]),
        resend_from_name=str(settings["resend_from_name"]),
        resend_api_key_set=bool(settings["resend_api_key"]),
        smtp_host=str(settings["smtp_host"]),
        smtp_port=int(settings["smtp_port"]),
        smtp_username=str(settings["smtp_username"]),
        smtp_password_set=bool(settings["smtp_password"]),
        smtp_from_email=str(settings["smtp_from_email"]),
        smtp_from_name=(
            str(settings["smtp_from_name"])
            or "Decisionate"
        ),
        smtp_use_tls=bool(settings["smtp_use_tls"]),
        smtp_use_ssl=bool(settings["smtp_use_ssl"]),
        smtp_timeout_seconds=int(settings["smtp_timeout_seconds"]),
    )


def serialize_platform_admin_credit_settings() -> PlatformAdminCreditSettingsResponse:
    db = SessionLocal()
    try:
        settings = (
            db.query(PlatformBillingSettings)
            .filter(PlatformBillingSettings.id == 1)
            .first()
        )
        allocations = get_ai_credit_allocations(db)
        pricing = get_billing_pricing(db)
        billing_config = get_billing_config(db)
        return PlatformAdminCreditSettingsResponse(
            source="database" if settings else "environment/default",
            **{key: pricing[key] for key in BILLING_PRICING_COLUMNS if key.startswith(("agency_subdomain_", "agency_custom_domain_"))},
            **{key: billing_config.get(key, "") for key in BILLING_PRICE_ID_COLUMNS if key.startswith(("agency_subdomain_", "agency_custom_domain_"))},
            free_ai_credits=allocations["free"],
            professional_ai_credits=allocations[PROFESSIONAL_PLAN],
            agency_ai_credits=allocations[AGENCY_PLAN],
            additional_client_workspace_ai_credits=allocations[
                "additional_client_workspace"
            ],
            ai_credit_pack_size=get_ai_credit_pack_size(db),
            professional_monthly_price_cents=pricing[
                "professional_monthly_price_cents"
            ],
            professional_annual_price_cents=pricing[
                "professional_annual_price_cents"
            ],
            agency_monthly_price_cents=pricing[
                "agency_monthly_price_cents"
            ],
            agency_annual_price_cents=pricing[
                "agency_annual_price_cents"
            ],
            additional_client_workspace_monthly_price_cents=pricing[
                "additional_client_workspace_monthly_price_cents"
            ],
            additional_client_workspace_annual_price_cents=pricing[
                "additional_client_workspace_annual_price_cents"
            ],
            ai_credit_pack_price_cents=pricing[
                "ai_credit_pack_price_cents"
            ],
            ai_credit_topup_price_cents=pricing[
                "ai_credit_topup_price_cents"
            ],
            professional_price_id=billing_config.get(
                "professional_price_id",
                "",
            ),
            professional_annual_price_id=billing_config.get(
                "professional_annual_price_id",
                "",
            ),
            agency_price_id=billing_config.get(
                "agency_price_id",
                "",
            ),
            agency_annual_price_id=billing_config.get(
                "agency_annual_price_id",
                "",
            ),
            client_workspace_addon_price_id=billing_config.get(
                "client_workspace_addon_price_id",
                "",
            ),
            client_workspace_addon_annual_price_id=billing_config.get(
                "client_workspace_addon_annual_price_id",
                "",
            ),
            ai_credit_pack_price_id=billing_config.get(
                "ai_credit_pack_price_id",
                "",
            ),
            ai_credit_topup_price_id=billing_config.get(
                "ai_credit_topup_price_id",
                "",
            ),
            updated_at=(
                settings.updated_at.isoformat()
                if settings and settings.updated_at
                else None
            ),
        )
    finally:
        db.close()


def clean_platform_admin_email(value: str) -> str:
    clean_value = str(value or "").strip().lower()
    if clean_value and not re.fullmatch(
        r"[^@\s]+@[^@\s]+\.[^@\s]+",
        clean_value,
    ):
        raise HTTPException(
            status_code=400,
            detail="SMTP sender must be a valid email address",
        )

    return clean_value


def normalize_maintenance_datetime(value: datetime) -> datetime:
    normalized = as_utc_datetime(value)
    if normalized is None:
        raise HTTPException(
            status_code=400,
            detail="Maintenance date and time are required",
        )
    return normalized.replace(tzinfo=None)


def maintenance_owner_email_branding(db) -> dict[str, dict | None]:
    from app.modules.applications import workspace_belongs_to_application
    recipients = {}
    for organization in db.query(Organization).order_by(Organization.id.asc()).all():
        if not workspace_belongs_to_application(db, organization.owner_user_id):
            continue
        owner_email = get_workspace_owner_email(db, organization)
        email = str(owner_email or "").strip().lower()
        if not email:
            continue
        branding = get_client_email_branding(db, organization)
        # Direct workspace owners receive the platform notice once, even if they also own a client space.
        if email not in recipients or branding is None:
            recipients[email] = branding
    return recipients


def maintenance_owner_emails(db) -> list[str]:
    return sorted(maintenance_owner_email_branding(db))


def send_maintenance_emails(
    recipients: list[str],
    subject: str,
    body: str,
    *,
    recipient_branding: dict[str, dict | None] | None = None,
) -> tuple[int, int, str | None]:
    sent_count = 0
    failures = []
    for recipient in recipients:
        try:
            branding = (recipient_branding or {}).get(recipient)
            options = {"branding": branding} if branding else {}
            if branding and branding.get("agency_name"):
                options["sender_name"] = f"{branding['agency_name']} via Decisionate"
            send_platform_system_email(
                recipient,
                subject,
                body,
                **options,
            )
            sent_count += 1
        except Exception as error:
            failures.append(error)
            logger.warning(
                "Maintenance email could not be sent to %s: %s",
                recipient,
                getattr(error, "detail", str(error)),
            )

    if not failures:
        return sent_count, 0, None

    return (
        sent_count,
        len(failures),
        "The notice was saved, but some owner emails could not be sent.",
    )


def maintenance_announcement_email_body(
    message: str,
    scheduled_at: datetime,
) -> str:
    scheduled_text = as_utc_datetime(scheduled_at).strftime(
        "%Y-%m-%d %H:%M UTC"
    )
    return (
        "Hello,\n\n"
        "Decisionate has scheduled platform maintenance.\n\n"
        f"Scheduled time: {scheduled_text}\n\n"
        "Maintenance message:\n"
        f"{message}\n\n"
        "The scheduled time is shown in each workspace in the user's local "
        "time. We will email you when maintenance is complete.\n\n"
        "Decisionate"
    )


def maintenance_completion_email_body(message: str) -> str:
    return (
        "Hello,\n\n"
        "Decisionate maintenance is complete and the service is available "
        "again.\n\n"
        "Original maintenance message:\n"
        f"{message}\n\n"
        "Decisionate"
    )


def build_platform_admin_maintenance_response(
    notice: PlatformMaintenanceNotice,
    *,
    email_sent_count: int = 0,
    email_failed_count: int = 0,
    email_failure_message: str | None = None,
) -> PlatformAdminMaintenanceResponse:
    base_response = serialize_maintenance_notice(notice)
    return PlatformAdminMaintenanceResponse(
        **base_response.dict(),
        email_sent_count=email_sent_count,
        email_failed_count=email_failed_count,
        email_failure_message=email_failure_message,
    )


@router.get(
    "/maintenance",
    response_model=MaintenanceNoticeResponse | None,
)
async def get_platform_admin_maintenance(request: Request):
    require_platform_admin(request)
    db = SessionLocal()
    try:
        notice = (
            db.query(PlatformMaintenanceNotice)
            .filter(PlatformMaintenanceNotice.status == "active")
            .order_by(PlatformMaintenanceNotice.id.desc())
            .first()
        )
        return serialize_maintenance_notice(notice) if notice else None
    finally:
        db.close()


@router.put(
    "/maintenance",
    response_model=PlatformAdminMaintenanceResponse,
)
async def update_platform_admin_maintenance(
    payload: PlatformAdminMaintenanceUpdate,
    request: Request,
):
    auth_context = require_platform_admin(request)
    clean_message = payload.message.strip()
    if not clean_message:
        raise HTTPException(
            status_code=400,
            detail="Maintenance message is required",
        )

    scheduled_at = normalize_maintenance_datetime(payload.scheduled_at)
    db = SessionLocal()
    try:
        notice = (
            db.query(PlatformMaintenanceNotice)
            .filter(PlatformMaintenanceNotice.status == "active")
            .order_by(PlatformMaintenanceNotice.id.desc())
            .first()
        )
        if notice is None:
            notice = PlatformMaintenanceNotice(
                message=clean_message,
                scheduled_at=scheduled_at,
                status="active",
                created_by_user_id=auth_context.user_id,
            )
            db.add(notice)
        else:
            notice.message = clean_message
            notice.scheduled_at = scheduled_at
            notice.status = "active"
            notice.ended_at = None
            notice.ended_by_user_id = None
            notice.completion_email_sent_at = None

        db.commit()
        recipient_branding = maintenance_owner_email_branding(db)
        recipients = sorted(recipient_branding)
        sent_count, failed_count, failure_message = send_maintenance_emails(
            recipients,
            "Scheduled maintenance for Decisionate",
            maintenance_announcement_email_body(
                clean_message,
                scheduled_at,
            ),
            recipient_branding=recipient_branding,
        )
        if sent_count:
            notice.announcement_email_sent_at = utc_now()
        record_platform_admin_audit(
            db,
            admin_user_id=auth_context.user_id,
            action="platform_maintenance_notice_published",
            details=(
                f"owner_emails={len(recipients)}, sent={sent_count}, "
                f"failed={failed_count}"
            ),
        )
        db.commit()
        response = build_platform_admin_maintenance_response(
            notice,
            email_sent_count=sent_count,
            email_failed_count=failed_count,
            email_failure_message=failure_message,
        )
    finally:
        db.close()

    return response


@router.post(
    "/maintenance/complete",
    response_model=PlatformAdminMaintenanceResponse,
)
async def complete_platform_admin_maintenance(request: Request):
    auth_context = require_platform_admin(request)
    db = SessionLocal()
    try:
        notice = (
            db.query(PlatformMaintenanceNotice)
            .filter(PlatformMaintenanceNotice.status == "active")
            .order_by(PlatformMaintenanceNotice.id.desc())
            .first()
        )
        if notice is None:
            raise HTTPException(
                status_code=404,
                detail="There is no active maintenance notice",
            )

        notice.status = "completed"
        notice.ended_at = utc_now()
        notice.ended_by_user_id = auth_context.user_id
        db.commit()
        recipient_branding = maintenance_owner_email_branding(db)
        recipients = sorted(recipient_branding)
        sent_count, failed_count, failure_message = send_maintenance_emails(
            recipients,
            "Decisionate maintenance is complete",
            maintenance_completion_email_body(notice.message),
            recipient_branding=recipient_branding,
        )
        if sent_count:
            notice.completion_email_sent_at = utc_now()
        record_platform_admin_audit(
            db,
            admin_user_id=auth_context.user_id,
            action="platform_maintenance_notice_completed",
            details=(
                f"owner_emails={len(recipients)}, sent={sent_count}, "
                f"failed={failed_count}"
            ),
        )
        db.commit()
        response = build_platform_admin_maintenance_response(
            notice,
            email_sent_count=sent_count,
            email_failed_count=failed_count,
            email_failure_message=failure_message,
        )
    finally:
        db.close()

    return response


@router.get(
    "/email-settings",
    response_model=PlatformAdminEmailSettingsResponse,
)
async def get_platform_admin_email_settings(request: Request):
    require_platform_admin(request)
    return serialize_platform_admin_email_settings()


@router.patch(
    "/email-settings",
    response_model=PlatformAdminEmailSettingsResponse,
)
async def update_platform_admin_email_settings(
    payload: PlatformAdminEmailSettingsUpdate,
    request: Request,
):
    auth_context = require_platform_admin(request)
    if payload.provider not in {"smtp", "resend"}:
        raise HTTPException(
            status_code=400,
            detail="Email provider must be smtp or resend",
        )
    if payload.smtp_port < 1 or payload.smtp_port > 65535:
        raise HTTPException(
            status_code=400,
            detail="SMTP port must be between 1 and 65535",
        )
    if payload.smtp_use_tls and payload.smtp_use_ssl:
        raise HTTPException(
            status_code=400,
            detail="Choose TLS or SSL, not both",
        )

    smtp_from_email = clean_platform_admin_email(
        payload.smtp_from_email
    )
    db = SessionLocal()
    try:
        settings = (
            db.query(PlatformEmailSettings)
            .filter(PlatformEmailSettings.id == 1)
            .first()
        )
        if settings is None:
            settings = PlatformEmailSettings(id=1)
            db.add(settings)

        settings.provider = payload.provider
        if payload.clear_resend_api_key:
            settings.resend_api_key = None
        elif payload.resend_api_key is not None and payload.resend_api_key != "":
            settings.resend_api_key = encrypt_secret(payload.resend_api_key)
        settings.resend_from_email = clean_platform_admin_email(
            payload.resend_from_email
        ) or None
        settings.resend_from_name = (
            str(payload.resend_from_name or "").strip()
            or "Decisionate"
        )
        settings.smtp_host = str(payload.smtp_host or "").strip() or None
        settings.smtp_port = payload.smtp_port
        settings.smtp_username = (
            str(payload.smtp_username or "").strip() or None
        )
        if payload.clear_password:
            settings.smtp_password = None
        elif payload.smtp_password is not None and payload.smtp_password != "":
            settings.smtp_password = encrypt_secret(payload.smtp_password)
        settings.smtp_from_email = smtp_from_email or None
        settings.smtp_from_name = (
            str(payload.smtp_from_name or "").strip()
            or "Decisionate"
        )
        settings.smtp_use_tls = int(payload.smtp_use_tls)
        settings.smtp_use_ssl = int(payload.smtp_use_ssl)
        settings.updated_by_user_id = auth_context.user_id
        record_platform_admin_audit(
            db,
            admin_user_id=auth_context.user_id,
            action="platform_email_settings_updated",
            details=(
                f"source=database, host={settings.smtp_host or 'environment'}, "
                f"sender={settings.smtp_from_email or 'environment'}"
            ),
        )
        db.commit()
    finally:
        db.close()

    return serialize_platform_admin_email_settings()


@router.get(
    "/credit-settings",
    response_model=PlatformAdminCreditSettingsResponse,
)
async def get_platform_admin_credit_settings(request: Request):
    require_platform_admin(request)
    return serialize_platform_admin_credit_settings()


@router.patch(
    "/credit-settings",
    response_model=PlatformAdminCreditSettingsResponse,
)
async def update_platform_admin_credit_settings(
    payload: PlatformAdminCreditSettingsUpdate,
    request: Request,
):
    auth_context = require_platform_admin(request)
    numeric_fields = {
        *BILLING_PRICING_COLUMNS,
        "free_ai_credits",
        "professional_ai_credits",
        "agency_ai_credits",
        "additional_client_workspace_ai_credits",
        "ai_credit_pack_size",
        "professional_monthly_price_cents",
        "professional_annual_price_cents",
        "agency_monthly_price_cents",
        "agency_annual_price_cents",
        "additional_client_workspace_monthly_price_cents",
        "additional_client_workspace_annual_price_cents",
        "ai_credit_pack_price_cents",
        "ai_credit_topup_price_cents",
    }
    for field_name in numeric_fields:
        value = getattr(payload, field_name)
        if value is not None and value < 0:
            raise HTTPException(
                status_code=400,
                detail=f"{field_name} cannot be negative",
            )
        if value is not None and value > 2147483647:
            raise HTTPException(400, detail=f"{field_name} cannot exceed 2147483647")

    db = SessionLocal()
    try:
        settings = (
            db.query(PlatformBillingSettings)
            .filter(PlatformBillingSettings.id == 1)
            .first()
        )
        if settings is None:
            settings = PlatformBillingSettings(id=1)
            db.add(settings)

        current_allocations = get_ai_credit_allocations(db)
        current_pricing = get_billing_pricing(db)
        current_config = get_billing_config(db)
        values = {
            "free_ai_credits": current_allocations["free"],
            "professional_ai_credits": current_allocations[
                PROFESSIONAL_PLAN
            ],
            "agency_ai_credits": current_allocations[AGENCY_PLAN],
            "additional_client_workspace_ai_credits": current_allocations[
                "additional_client_workspace"
            ],
            "ai_credit_pack_size": get_ai_credit_pack_size(db),
            **current_pricing,
            **{
                field_name: current_config.get(field_name, "")
                for field_name in BILLING_PRICE_ID_COLUMNS
            },
        }
        for field_name, current_value in values.items():
            submitted_value = getattr(payload, field_name)
            if field_name.endswith("price_id"):
                clean_value = (
                    str(submitted_value).strip()
                    if submitted_value is not None
                    else str(current_value or "").strip()
                )
                setattr(settings, field_name, clean_value or None)
                continue
            setattr(
                settings,
                field_name,
                submitted_value
                if submitted_value is not None
                else current_value,
            )
        settings.updated_by_user_id = auth_context.user_id
        record_platform_admin_audit(
            db,
            admin_user_id=auth_context.user_id,
            action="platform_credit_settings_updated",
            details=json.dumps({field_name: getattr(settings, field_name) for field_name in values}),
        )
        db.commit()
    finally:
        db.close()

    return serialize_platform_admin_credit_settings()


def has_meaningful_text(column):
    return and_(
        column.is_not(None),
        func.length(func.trim(column)) > 0,
    )


def count_platform_admin_members(db, organization_id: int | None = None) -> int:
    member_query = db.query(func.count(OrganizationMember.id))
    owner_query = (
        db.query(func.count(Organization.id))
        .outerjoin(
            OrganizationMember,
            and_(
                OrganizationMember.organization_id == Organization.id,
                OrganizationMember.clerk_user_id == Organization.owner_user_id,
            ),
        )
        .filter(OrganizationMember.id.is_(None))
    )

    if organization_id is not None:
        member_query = member_query.filter(
            OrganizationMember.organization_id == organization_id
        )
        owner_query = owner_query.filter(Organization.id == organization_id)

    return (
        member_query.scalar() or 0
    ) + (
        owner_query.scalar() or 0
    )


def build_platform_admin_organization_context(
    db,
    organizations: list[Organization],
) -> PlatformAdminOrganizationContext:
    """Load organization list data in grouped queries instead of N+1 lookups.

    Keep this function read-only and request-scoped. It is deliberately fed the
    already loaded organization list, which avoids a second organization query
    and keeps every aggregate aligned with the exact rows returned by the
    endpoint. The empty-list guards also prevent invalid ``IN ()`` queries when
    a new installation has no workspaces yet.
    """
    organization_ids = [
        organization.id
        for organization in organizations
    ]
    workspace_ids = [
        organization.owner_user_id
        for organization in organizations
        if organization.owner_user_id
    ]
    owner_user_ids = list(dict.fromkeys(workspace_ids))

    # Subscriptions are keyed by the workspace owner ID used by the billing
    # tables, not by Organization.id. Client workspaces normally have no
    # subscription row of their own, so missing entries are expected.
    subscriptions = {
        subscription.workspace_id: subscription
        for subscription in (
            db.query(WorkspaceSubscription)
            .filter(
                WorkspaceSubscription.workspace_id.in_(workspace_ids),
            )
            .all()
        )
    } if workspace_ids else {}

    # Managed client workspace IDs are namespaced as ``owner:client:*``. The
    # parent portion is the agency owner ID, allowing this count to be derived
    # from the organization list without one COUNT query per agency.
    client_workspace_counts: dict[str, int] = {}
    for organization in organizations:
        parent_owner_user_id = managing_agency_workspace_id(organization)
        if not parent_owner_user_id:
            continue
        client_workspace_counts[parent_owner_user_id] = (
            client_workspace_counts.get(parent_owner_user_id, 0) + 1
        )

    # AppUser is the preferred identity source. AuthIdentity remains a fallback
    # for older accounts whose internal user row has no email address.
    owner_emails: dict[str, str | None] = {}
    owner_names: dict[str, str | None] = {}
    if owner_user_ids:
        app_users = (
            db.query(AppUser)
            .filter(AppUser.id.in_(owner_user_ids))
            .all()
        )
        for user in app_users:
            owner_emails[user.id] = user.email or None
            if user.display_name:
                owner_names[user.id] = user.display_name
            else:
                name = " ".join(
                    value.strip()
                    for value in (user.first_name, user.last_name)
                    if value and value.strip()
                )
                owner_names[user.id] = name or None

        missing_email_ids = [
            user_id
            for user_id in owner_user_ids
            if not owner_emails.get(user_id)
        ]
        if missing_email_ids:
            identity_rows = (
                db.query(AuthIdentity)
                .filter(
                    AuthIdentity.user_id.in_(missing_email_ids),
                    AuthIdentity.revoked_at.is_(None),
                    AuthIdentity.email.isnot(None),
                )
                .order_by(AuthIdentity.id.asc())
                .all()
            )
            for identity in identity_rows:
                owner_emails.setdefault(identity.user_id, identity.email)

    # Owners were not always inserted into organization_members. Count explicit
    # members first, then add the owner only when no matching owner membership
    # exists; this mirrors count_platform_admin_members exactly.
    member_counts: dict[int, int] = {
        organization_id: 0
        for organization_id in organization_ids
    }
    owner_member_keys: set[tuple[int, str]] = set()
    if organization_ids:
        member_rows = (
            db.query(
                OrganizationMember.organization_id,
                OrganizationMember.clerk_user_id,
            )
            .filter(
                OrganizationMember.organization_id.in_(organization_ids),
            )
            .all()
        )
        for organization_id, member_user_id in member_rows:
            member_counts[organization_id] = (
                member_counts.get(organization_id, 0) + 1
            )
            owner_member_keys.add((organization_id, member_user_id))

        for organization in organizations:
            if (
                organization.id,
                organization.owner_user_id,
            ) not in owner_member_keys:
                member_counts[organization.id] = (
                    member_counts.get(organization.id, 0) + 1
                )

    dataset_counts: dict[str, int] = {}
    decision_counts: dict[str, int] = {}
    evaluated_decision_counts: dict[str, int] = {}
    last_activity_at: dict[str, datetime | None] = {}

    if workspace_ids:
        # These CASE expressions reproduce the legacy ownership fallback:
        # explicit workspace_id wins, while null workspace IDs use the creator
        # field. Grouping by the effective key keeps old and new rows together.
        dataset_workspace_key = case(
            (
                Dataset.workspace_id.isnot(None),
                Dataset.workspace_id,
            ),
            else_=Dataset.user_id,
        )
        dataset_scope = or_(
            Dataset.workspace_id.in_(workspace_ids),
            and_(
                Dataset.workspace_id.is_(None),
                Dataset.user_id.in_(workspace_ids),
            ),
        )
        dataset_rows = (
            db.query(
                dataset_workspace_key.label("workspace_key"),
                func.count(Dataset.id).label("dataset_count"),
                func.max(Dataset.created_at).label("last_activity"),
            )
            .filter(dataset_scope)
            .group_by(dataset_workspace_key)
            .all()
        )
        for row in dataset_rows:
            workspace_key = str(row.workspace_key)
            dataset_counts[workspace_key] = int(row.dataset_count or 0)
            if row.last_activity:
                last_activity_at[workspace_key] = row.last_activity

        decision_workspace_key = case(
            (
                Decision.workspace_id.isnot(None),
                Decision.workspace_id,
            ),
            else_=Decision.clerk_user_id,
        )
        decision_scope = or_(
            Decision.workspace_id.in_(workspace_ids),
            and_(
                Decision.workspace_id.is_(None),
                Decision.clerk_user_id.in_(workspace_ids),
            ),
        )
        evaluated_decision_expression = case(
            (
                and_(
                    has_meaningful_text(Decision.expected_outcome),
                    has_meaningful_text(Decision.outcome_status),
                ),
                1,
            ),
            else_=0,
        )
        decision_rows = (
            db.query(
                decision_workspace_key.label("workspace_key"),
                func.count(Decision.id).label("decision_count"),
                func.coalesce(
                    func.sum(evaluated_decision_expression),
                    0,
                ).label("evaluated_decision_count"),
                func.max(Decision.created_at).label("last_activity"),
            )
            .filter(decision_scope)
            .group_by(decision_workspace_key)
            .all()
        )
        for row in decision_rows:
            workspace_key = str(row.workspace_key)
            decision_counts[workspace_key] = int(row.decision_count or 0)
            evaluated_decision_counts[workspace_key] = int(
                row.evaluated_decision_count or 0
            )
            if row.last_activity:
                last_activity_at[workspace_key] = max(
                    last_activity_at.get(workspace_key) or row.last_activity,
                    row.last_activity,
                )

        # Usage and AI events are separate tables but contribute the same
        # customer-facing value: the most recent activity for that workspace.
        for model in (UsageActivityEvent, AIUsageEvent):
            activity_rows = (
                db.query(
                    model.workspace_id,
                    func.max(model.created_at).label("last_activity"),
                )
                .filter(model.workspace_id.in_(workspace_ids))
                .group_by(model.workspace_id)
                .all()
            )
            for row in activity_rows:
                workspace_key = str(row.workspace_id)
                if row.last_activity:
                    last_activity_at[workspace_key] = max(
                        last_activity_at.get(workspace_key)
                        or row.last_activity,
                        row.last_activity,
                    )

    return PlatformAdminOrganizationContext(
        subscriptions=subscriptions,
        client_workspace_counts=client_workspace_counts,
        owner_emails=owner_emails,
        owner_names=owner_names,
        member_counts=member_counts,
        dataset_counts=dataset_counts,
        decision_counts=decision_counts,
        evaluated_decision_counts=evaluated_decision_counts,
        last_activity_at=last_activity_at,
        ai_credit_allocations=get_ai_credit_allocations(db),
        ai_credit_pack_size=get_ai_credit_pack_size(db),
    )


@router.get(
    "/overview",
    response_model=PlatformAdminOverviewResponse,
)
async def get_platform_admin_overview(
    request: Request,
):
    require_platform_admin(request)
    db = SessionLocal()

    try:
        evaluated_decision_filter = and_(
            has_meaningful_text(Decision.expected_outcome),
            has_meaningful_text(Decision.outcome_status),
        )
        recommendation_filter = has_meaningful_text(
            Decision.recommendation_text
        )
        evaluated_recommendation_filter = and_(
            recommendation_filter,
            evaluated_decision_filter,
        )
        evaluated_recommendation_count = (
            db.query(func.count(Decision.id))
            .filter(evaluated_recommendation_filter)
            .scalar()
            or 0
        )
        successful_recommendation_count = (
            db.query(func.count(Decision.id))
            .filter(
                recommendation_filter,
                evaluated_decision_filter,
                Decision.outcome_status == "successful",
            )
            .scalar()
            or 0
        )
        recommendation_success_rate = (
            round(
                successful_recommendation_count
                / evaluated_recommendation_count
                * 100,
                1,
            )
            if evaluated_recommendation_count
            else None
        )
        usage_event_count = (
            db.query(func.count(UsageActivityEvent.id))
            .filter(
                UsageActivityEvent.created_at
                >= utc_now() - timedelta(days=30),
            )
            .scalar()
            or 0
        )

        try:
            analytics_status = build_analytics_engine_status()
        except (OSError, ValueError) as error:
            analytics_status = {
                "engine": "unavailable",
                "storage_format": "unknown",
                "error": str(error),
            }

        return PlatformAdminOverviewResponse(
            organization_count=(
                db.query(func.count(Organization.id)).scalar()
                or 0
            ),
            member_count=(
                count_platform_admin_members(db)
            ),
            dataset_count=(
                db.query(func.count(Dataset.id)).scalar()
                or 0
            ),
            decision_count=(
                db.query(func.count(Decision.id)).scalar()
                or 0
            ),
            recommendation_count=(
                db.query(func.count(Decision.id))
                .filter(recommendation_filter)
                .scalar()
                or 0
            ),
            evaluated_recommendation_count=(
                evaluated_recommendation_count
            ),
            successful_recommendation_count=(
                successful_recommendation_count
            ),
            recommendation_success_rate=(
                recommendation_success_rate
            ),
            evaluated_decision_count=(
                db.query(func.count(Decision.id))
                .filter(evaluated_decision_filter)
                .scalar()
                or 0
            ),
            lesson_count=(
                db.query(func.count(Decision.id))
                .filter(
                    has_meaningful_text(Decision.lessons_learned)
                )
                .scalar()
                or 0
            ),
            alert_delivery_count=(
                db.query(func.count(WeeklyReportDeliveryLog.id)).scalar()
                or 0
            ),
            failed_alert_delivery_count=(
                db.query(func.count(WeeklyReportDeliveryLog.id))
                .filter(
                    WeeklyReportDeliveryLog.status.in_(
                        ["failed", "test_failed"]
                    )
                )
                .scalar()
                or 0
            ),
            usage_event_count=usage_event_count,
            alert_status={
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
            ai_status=build_ai_status(),
            analytics_status=analytics_status,
        )
    finally:
        db.close()


@router.post(
    "/administrators",
    response_model=PlatformAdminAdministratorResponse,
)
async def add_platform_admin_administrators(
    payload: PlatformAdminAdministratorCreate,
    request: Request,
):
    auth_context = require_platform_admin_full_access(request)
    references = list(
        dict.fromkeys(
            str(reference).strip()
            for reference in payload.user_references
            if str(reference).strip()
        )
    )
    if not references:
        raise HTTPException(
            status_code=400,
            detail="Enter at least one user email or internal/provider user reference",
        )

    permissions = sorted(
        {
            str(permission).strip()
            for permission in payload.permissions
            if str(permission).strip()
        }
    )
    unknown_permissions = [
        permission
        for permission in permissions
        if permission not in PLATFORM_ADMIN_PERMISSION_KEYS
    ]
    if unknown_permissions or not permissions:
        raise HTTPException(
            status_code=400,
            detail="Select at least one valid platform admin card",
        )

    db = SessionLocal()
    try:
        records: list[PlatformAdminAdministratorRecord] = []
        from app.infrastructure.ingestion_jobs import lock_workspace_queue
        lock_workspace_queue(db, "user-email-repair", wait=False)
        seen_user_ids: set[str] = set()
        owner_user_ids = platform_owner_user_ids(db, auth_context.user_id)

        for reference in references:
            target_user_id: str | None = None
            target_email: str | None = None
            if "@" in reference:
                try:
                    target_email = normalize_user_email(reference)
                except ValueError:
                    raise HTTPException(
                        status_code=400,
                        detail=f"Enter a valid user email address: {reference}",
                    ) from None
                lock_user_email(db, target_email)
                target_user = (
                    db.query(AppUser)
                    .filter(func.lower(AppUser.email) == target_email, AppUser.access_paused_at.is_(None))
                    .first()
                )
                if target_user is None:
                    target_user = AppUser(
                        id=new_internal_user_id(),
                        email=target_email,
                    )
                    db.add(target_user)
                    db.flush()
                target_user_id = target_user.id
            else:
                target_user_id = find_internal_user_id(
                    db,
                    reference,
                    provider=auth_context.auth_provider,
                )
                if target_user_id:
                    target_user = (
                        db.query(AppUser)
                        .filter(AppUser.id == target_user_id)
                        .first()
                    )
                    target_email = target_user.email if target_user else None
                    if target_user and target_user.access_paused_at is not None:
                        raise HTTPException(409, "Reassign this paused account to an email before granting administrator access.")

            if not target_user_id:
                raise HTTPException(
                    status_code=404,
                    detail=(
                        "User not found. Add the user's email address or "
                        f"internal/provider reference: {reference}"
                    ),
                )
            if target_user_id in owner_user_ids:
                raise HTTPException(
                    status_code=409,
                    detail="The platform owner cannot be assigned limited access",
                )
            if target_user_id in seen_user_ids:
                continue
            seen_user_ids.add(target_user_id)

            role = platform_admin_role(db, target_user_id)
            if role is None:
                role = PlatformAdminRole(
                    user_id=target_user_id,
                    granted_by_user_id=auth_context.user_id,
                )
                db.add(role)
            else:
                role.granted_by_user_id = auth_context.user_id
            role.permissions = json.dumps(permissions)
            record_platform_admin_audit(
                db,
                admin_user_id=auth_context.user_id,
                target_user_id=target_user_id,
                target_email=target_email,
                action="platform_admin_access_updated",
                details=json.dumps({"permissions": permissions}),
            )
            records.append(
                PlatformAdminAdministratorRecord(
                    user_id=target_user_id,
                    email=target_email,
                    permissions=permissions,
                )
            )

        if not records:
            raise HTTPException(
                status_code=400,
                detail="No unique users were supplied",
            )
        db.commit()
        return PlatformAdminAdministratorResponse(administrators=records)
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


@router.get(
    "/organizations",
    response_model=list[PlatformAdminOrganizationResponse],
)
def get_platform_admin_organizations(
    request: Request,
):
    require_platform_admin(request)
    db = SessionLocal()

    try:
        organizations = (
            db.query(Organization)
            .order_by(
                Organization.created_at.desc(),
                Organization.id.desc(),
            )
            .all()
        )
        organization_context = build_platform_admin_organization_context(
            db,
            organizations,
        )
        return [
            serialize_platform_admin_organization(
                db,
                organization,
                organization_context,
            )
            for organization in organizations
        ]
    finally:
        db.close()


def platform_admin_user_email(db, user_id: str) -> str | None:
    user = (
        db.query(AppUser)
        .filter(AppUser.id == user_id)
        .first()
    )
    if user and user.email:
        return user.email

    identity = (
        db.query(AuthIdentity)
        .filter(
            AuthIdentity.user_id == user_id,
            AuthIdentity.revoked_at.is_(None),
            AuthIdentity.email.isnot(None),
        )
        .order_by(AuthIdentity.id.asc())
        .first()
    )
    return identity.email if identity else None


def platform_admin_user_name(db, user_id: str) -> str | None:
    user = (
        db.query(AppUser)
        .filter(AppUser.id == user_id)
        .first()
    )
    if not user:
        return None
    if user.display_name:
        return user.display_name
    name = " ".join(
        value.strip()
        for value in (user.first_name, user.last_name)
        if value and value.strip()
    )
    return name or None


def count_platform_admin_client_workspaces(
    db,
    owner_user_id: str,
) -> int:
    if not owner_user_id:
        return 0
    return (
        db.query(func.count(Organization.id))
        .filter(
            managed_client_filter(owner_user_id),
        )
        .scalar()
        or 0
    )


def normalize_platform_admin_expiry(
    value: datetime | None,
) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is not None:
        return value.astimezone(UTC).replace(tzinfo=None)
    return value


def get_or_create_platform_admin_owner(
    db,
    email: str,
) -> AppUser:
    try:
        email = normalize_user_email(email)
    except ValueError:
        raise HTTPException(400, "Enter a complete owner email address.") from None
    lock_user_email(db, email)
    matches = (
        db.query(AppUser)
        .filter(func.lower(AppUser.email) == email, AppUser.access_paused_at.is_(None))
        .limit(2)
        .all()
    )
    if len(matches) > 1:
        raise HTTPException(
            status_code=409,
            detail="More than one internal account uses this owner email",
        )
    if matches:
        return matches[0]

    owner = AppUser(
        id=new_internal_user_id(),
        email=email,
    )
    db.add(owner)
    db.flush()
    return owner


def platform_admin_account_status(
    subscription: WorkspaceSubscription | None,
    is_client_workspace: bool,
) -> str:
    if is_client_workspace:
        return "managed"
    if subscription is None:
        return "free"

    if (
        str(subscription.status or "").strip().lower() == "trialing"
        and subscription.current_period_end
        and utc_now() >= subscription.current_period_end
    ):
        return "trial_expired"

    access_state = build_subscription_access_state(subscription)
    if access_state.status == "trialing":
        return "trial"
    if access_state.status in {
        "active",
        "canceling",
        "grace_period",
    } and access_state.plan != "free":
        return "paid"
    return "free"


def platform_admin_account_type_for_organization(
    organization,
    subscriptions: dict[str, WorkspaceSubscription],
) -> str:
    owner_user_id = str(organization.owner_user_id or "")
    if managing_agency_workspace_id(organization):
        return "agency_client"

    subscription = subscriptions.get(
        owner_user_id
    )
    plan = normalize_billing_plan(
        subscription.plan if subscription else FREE_PLAN,
    )
    if is_agency_plan(plan):
        return AGENCY_PLAN
    if plan == PROFESSIONAL_PLAN:
        return PROFESSIONAL_PLAN

    business_type = str(organization.business_type or "").strip().lower()
    if business_type == "agency":
        return AGENCY_PLAN
    if business_type == "business":
        return PROFESSIONAL_PLAN
    return FREE_PLAN


def platform_admin_account_profile_for_organization(
    organization,
    subscriptions: dict[str, WorkspaceSubscription],
    organizations_by_owner_user_id: dict[str, Organization],
) -> tuple[str, str]:
    account_type = platform_admin_account_type_for_organization(
        organization,
        subscriptions,
    )
    if account_type == "agency_client":
        agency = organizations_by_owner_user_id.get(
            managing_agency_workspace_id(organization),
        )
        account_name = str(agency.name if agency else "").strip()
        return account_type, account_name or "Unknown agency"

    account_name = str(organization.name or "").strip()
    return account_type, account_name or "Unnamed workspace"


def platform_admin_ai_credit_limit(
    subscription: WorkspaceSubscription | None,
    workspace_id: str,
    allocations: dict[str, int] | None = None,
    pack_size: int | None = None,
) -> int:
    plan = normalize_billing_plan(
        subscription.plan if subscription else "free",
    )
    resolved_allocations = (
        allocations
        if allocations is not None
        else get_ai_credit_allocations()
    )
    monthly_included_credits = int(
        resolved_allocations.get(
            "agency" if is_agency_plan(plan) else plan,
            resolved_allocations.get("free", 0),
        )
    )
    interval = str(
        subscription.billing_interval if subscription else "month"
    ).strip().lower()
    period_multiplier = 12 if interval in {"year", "annual"} else 1
    additional_workspaces = max(
        int(subscription.additional_client_workspaces or 0)
        if subscription
        else 0,
        0,
    )
    additional_packs = max(
        int(subscription.additional_ai_credit_packs or 0)
        if subscription
        else 0,
        0,
    )
    return (
        monthly_included_credits * period_multiplier
        + additional_workspaces
        * int(
            resolved_allocations.get(
                "additional_client_workspace",
                0,
            )
        )
        * period_multiplier
        + additional_packs * (
            pack_size
            if pack_size is not None
            else get_ai_credit_pack_size()
        )
        + (
            max(int(subscription.ai_credit_topup_credits or 0), 0)
            if subscription and ":client:" not in workspace_id
            else 0
        )
    )


def platform_admin_last_activity_at(
    db,
    workspace_id: str,
    dataset_filter,
    decision_filter,
) -> datetime | None:
    timestamps = [
        db.query(func.max(Dataset.created_at))
        .filter(dataset_filter)
        .scalar(),
        db.query(func.max(Decision.created_at))
        .filter(decision_filter)
        .scalar(),
        db.query(func.max(UsageActivityEvent.created_at))
        .filter(UsageActivityEvent.workspace_id == workspace_id)
        .scalar(),
        db.query(func.max(AIUsageEvent.created_at))
        .filter(AIUsageEvent.workspace_id == workspace_id)
        .scalar(),
    ]
    timestamps = [timestamp for timestamp in timestamps if timestamp]
    return max(timestamps) if timestamps else None


def serialize_platform_admin_organization(
    db,
    organization: Organization,
    context: PlatformAdminOrganizationContext | None = None,
):
    """Convert one organization to the admin table's denormalized row.

    ``context`` is supplied by the collection endpoint and removes per-row
    database work. It stays optional because create and update handlers return
    a single freshly changed organization and still benefit from the simple
    direct-query path; keeping that fallback also makes this serializer safe
    for existing internal callers.
    """
    workspace_id = organization.owner_user_id or ""
    is_client_workspace = bool(managing_agency_workspace_id(organization))
    billing_workspace_id = managing_agency_workspace_id(organization) or workspace_id
    subscription = (
        context.subscriptions.get(billing_workspace_id)
        if context is not None
        else (
            db.query(WorkspaceSubscription)
            .filter(
                WorkspaceSubscription.workspace_id == billing_workspace_id,
            )
            .first()
        )
    )
    dataset_filter = or_(
        Dataset.workspace_id == workspace_id,
        and_(
            Dataset.workspace_id.is_(None),
            Dataset.user_id == workspace_id,
        ),
    )
    decision_filter = or_(
        Decision.workspace_id == workspace_id,
        and_(
            Decision.workspace_id.is_(None),
            Decision.clerk_user_id == workspace_id,
        ),
    )
    evaluated_decision_filter = and_(
        decision_filter,
        has_meaningful_text(Decision.expected_outcome),
        has_meaningful_text(Decision.outcome_status),
    )
    account_status = platform_admin_account_status(
        subscription,
        is_client_workspace,
    )
    ai_credits_used = max(
        int(subscription.ai_credits_used or 0)
        if subscription
        else 0,
        0,
    )
    ai_credit_limit = platform_admin_ai_credit_limit(
        subscription,
        workspace_id,
        context.ai_credit_allocations if context else None,
        context.ai_credit_pack_size if context else None,
    )
    ai_credit_topup_credits = (
        max(int(subscription.ai_credit_topup_credits or 0), 0)
        if subscription
        else 0
    )
    recurring_ai_credit_limit = max(
        ai_credit_limit - ai_credit_topup_credits,
        0,
    )
    ai_recurring_credits_used = max(
        int(
            subscription.ai_recurring_credits_used
            if subscription
            else ai_credits_used
        ),
        0,
    )
    last_activity_at = (
        context.last_activity_at.get(workspace_id)
        if context is not None
        else platform_admin_last_activity_at(
            db,
            workspace_id,
            dataset_filter,
            decision_filter,
        )
    )
    return PlatformAdminOrganizationResponse(
        id=organization.id,
        name=organization.name,
        owner_user_id=workspace_id,
        owner_email=(
            context.owner_emails.get(organization.owner_user_id)
            if context is not None
            else platform_admin_user_email(
                db,
                organization.owner_user_id,
            )
        ),
        owner_name=(
            context.owner_names.get(organization.owner_user_id)
            if context is not None
            else platform_admin_user_name(
                db,
                organization.owner_user_id,
            )
        ),
        business_type=organization.business_type,
        country=organization.country,
        industry=organization.industry,
        company_size=organization.company_size,
        agency_client_count=organization.agency_client_count,
        role=organization.role,
        primary_goal=organization.primary_goal,
        client_workspace_count=(
            context.client_workspace_counts.get(workspace_id, 0)
            if context is not None
            else count_platform_admin_client_workspaces(
                db,
                workspace_id,
            )
        ),
        created_at=(
            organization.created_at.isoformat()
            if organization.created_at
            else None
        ),
        plan=(
            "client"
            if is_client_workspace
            else normalize_billing_plan(
                subscription.plan if subscription else "free",
            )
        ),
        subscription_status=(
            "managed"
            if is_client_workspace
            else (
                subscription.status if subscription else "untracked"
            )
        ),
        billing_expires_at=(
            None
            if is_client_workspace
            else (
                subscription.current_period_end.isoformat()
                if subscription and subscription.current_period_end
                else None
            )
        ),
        account_status=account_status,
        trial_started_at=(
            subscription.current_period_start.isoformat()
            if subscription and account_status in {"trial", "trial_expired"}
            and subscription.current_period_start
            else None
        ),
        trial_ends_at=(
            subscription.current_period_end.isoformat()
            if subscription and account_status in {"trial", "trial_expired"}
            and subscription.current_period_end
            else None
        ),
        billing_provider=(
            subscription.provider
            if subscription and not is_client_workspace
            else None
        ),
        billing_interval=(
            subscription.billing_interval
            if subscription and not is_client_workspace
            else None
        ),
        provider_customer_id=(
            subscription.provider_customer_id
            if subscription and not is_client_workspace
            else None
        ),
        provider_subscription_id=(
            subscription.provider_subscription_id
            if subscription and not is_client_workspace
            else None
        ),
        price_id=(
            subscription.price_id
            if subscription and not is_client_workspace
            else None
        ),
        current_period_start=(
            subscription.current_period_start.isoformat()
            if subscription and not is_client_workspace
            and subscription.current_period_start
            else None
        ),
        cancel_at_period_end=bool(
            subscription.cancel_at_period_end
            if subscription and not is_client_workspace
            else False
        ),
        canceled_at=(
            subscription.canceled_at.isoformat()
            if subscription and not is_client_workspace
            and subscription.canceled_at
            else None
        ),
        additional_client_workspaces=(
            max(int(subscription.additional_client_workspaces or 0), 0)
            if subscription and not is_client_workspace
            else 0
        ),
        additional_ai_credit_packs=(
            max(int(subscription.additional_ai_credit_packs or 0), 0)
            if subscription and not is_client_workspace
            else 0
        ),
        ai_credit_topup_credits=(
            ai_credit_topup_credits
        ),
        ai_credits_used=ai_credits_used,
        ai_credit_limit=ai_credit_limit,
        ai_credits_remaining=(
            max(
                recurring_ai_credit_limit - ai_recurring_credits_used,
                0,
            )
            + ai_credit_topup_credits
        ),
        last_activity_at=(
            last_activity_at.isoformat()
            if last_activity_at
            else None
        ),
        member_count=(
            context.member_counts.get(organization.id, 0)
            if context is not None
            else count_platform_admin_members(db, organization.id)
        ),
        dataset_count=(
            context.dataset_counts.get(workspace_id, 0)
            if context is not None
            else (
                db.query(func.count(Dataset.id))
                .filter(dataset_filter)
                .scalar()
                or 0
            )
        ),
        decision_count=(
            context.decision_counts.get(workspace_id, 0)
            if context is not None
            else (
                db.query(func.count(Decision.id))
                .filter(decision_filter)
                .scalar()
                or 0
            )
        ),
        evaluated_decision_count=(
            context.evaluated_decision_counts.get(workspace_id, 0)
            if context is not None
            else (
                db.query(func.count(Decision.id))
                .filter(evaluated_decision_filter)
                .scalar()
                or 0
            )
        ),
    )


@router.post(
    "/organizations",
    response_model=PlatformAdminOrganizationResponse,
)
async def create_platform_admin_organization(
    payload: PlatformAdminOrganizationCreate,
    request: Request,
):
    auth_context = require_platform_admin(request)
    name = str(payload.name or "").strip()
    if not name:
        raise HTTPException(
            status_code=400,
            detail="Workspace name is required",
        )
    if len(name) > 160:
        raise HTTPException(
            status_code=400,
            detail="Workspace name must be 160 characters or fewer",
        )

    owner_email = clean_platform_admin_invite_email(payload.owner_email)
    plan = normalize_billing_plan(payload.plan)
    expiry = normalize_platform_admin_expiry(payload.billing_expires_at)
    member_emails = []
    for member_email in payload.member_emails:
        clean_email = clean_platform_admin_invite_email(member_email)
        if clean_email != owner_email and clean_email not in member_emails:
            member_emails.append(clean_email)

    db = SessionLocal()
    try:
        for email in sorted([owner_email, *member_emails]):
            lock_user_email(db, email)
            require_unassigned_workspace_email(db, email)
        owner = get_or_create_platform_admin_owner(db, owner_email)
        existing_owned_workspace = (
            db.query(Organization)
            .filter(Organization.owner_user_id == owner.id)
            .first()
        )
        if existing_owned_workspace:
            raise HTTPException(
                status_code=409,
                detail=WORKSPACE_EMAIL_CONFLICT,
            )

        organization = Organization(
            name=name,
            owner_user_id=owner.id,
        )
        db.add(organization)
        db.flush()
        db.add(
            OrganizationMember(
                organization_id=organization.id,
                clerk_user_id=owner.id,
                role="owner",
            )
        )

        subscription_status = (
            "trialing"
            if plan == "free" and expiry is not None
            else "active"
        )
        db.add(
            WorkspaceSubscription(
                workspace_id=owner.id,
                provider=get_billing_config().get("provider") or "manual",
                plan=plan,
                status=subscription_status,
                current_period_start=utc_now(),
                current_period_end=expiry,
            )
        )

        db.add(
            OrganizationInvite(
                organization_id=organization.id,
                email=owner_email,
                role="owner",
                status="pending",
            )
        )
        for member_email in member_emails:
            db.add(
                OrganizationInvite(
                    organization_id=organization.id,
                    email=member_email,
                    role="member",
                    status="pending",
                )
            )

        record_platform_admin_audit(
            db,
            admin_user_id=auth_context.user_id,
            action="workspace_provisioned",
            organization_id=organization.id,
            target_user_id=owner.id,
            target_email=owner_email,
            details=json.dumps({
                "plan": plan,
                "billing_expires_at": (
                    expiry.isoformat() if expiry else None
                ),
                "member_invites": len(member_emails),
            }),
        )
        db.commit()
        db.refresh(organization)

        return serialize_platform_admin_organization(db, organization)
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


@router.patch(
    "/organizations/{organization_id}/subscription",
    response_model=PlatformAdminOrganizationResponse,
)
async def update_platform_admin_subscription(
    organization_id: int,
    payload: PlatformAdminSubscriptionUpdate,
    request: Request,
):
    auth_context = require_platform_admin(request)
    plan = normalize_billing_plan(payload.plan)
    expiry = normalize_platform_admin_expiry(payload.billing_expires_at)
    db = SessionLocal()
    try:
        organization = (
            db.query(Organization)
            .filter(Organization.id == organization_id)
            .first()
        )
        if organization is None:
            raise HTTPException(
                status_code=404,
                detail="Workspace not found",
            )

        subscription = (
            db.query(WorkspaceSubscription)
            .filter(
                WorkspaceSubscription.workspace_id == organization.owner_user_id,
            )
            .first()
        )
        if subscription is None:
            subscription = WorkspaceSubscription(
                workspace_id=organization.owner_user_id,
                provider=get_billing_config().get("provider") or "manual",
            )
            db.add(subscription)

        subscription.plan = plan
        subscription.status = (
            "trialing"
            if plan == "free" and expiry is not None
            else "active"
        )
        subscription.current_period_start = (
            subscription.current_period_start or utc_now()
        )
        subscription.current_period_end = expiry
        subscription.data_purged_at = None
        subscription.canceled_at = None
        record_platform_admin_audit(
            db,
            admin_user_id=auth_context.user_id,
            action="workspace_billing_updated",
            organization_id=organization.id,
            target_user_id=organization.owner_user_id,
            details=json.dumps({
                "plan": plan,
                "billing_expires_at": (
                    expiry.isoformat() if expiry else None
                ),
            }),
        )
        db.commit()
        db.refresh(organization)
        return serialize_platform_admin_organization(db, organization)
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


@router.post(
    "/organizations/{organization_id}/delete",
    response_model=PlatformAdminDeleteResponse,
)
async def delete_platform_admin_organization(
    organization_id: int,
    payload: PlatformAdminDeleteConfirmation,
    request: Request,
):
    auth_context = require_platform_admin(request)
    if payload.confirmation.strip() != "DELETE WORKSPACE":
        raise HTTPException(
            status_code=400,
            detail="Type DELETE WORKSPACE to confirm this action",
        )

    db = SessionLocal()
    try:
        organization = (
            db.query(Organization)
            .filter(Organization.id == organization_id)
            .first()
        )
        if organization is None:
            raise HTTPException(
                status_code=404,
                detail="Workspace not found",
            )

        if ":client:" in organization.owner_user_id and has_accepted_owner(db, organization) and not is_workspace_owner(db, organization, auth_context.user_id):
            raise HTTPException(403, "Only the client workspace owner can delete an accepted workspace.")
        related_organizations = [
            candidate
            for candidate in db.query(Organization).all()
            if candidate.id == organization.id
            or managing_agency_workspace_id(candidate) == organization.owner_user_id
        ]
        # Delete nested client workspaces before their agency workspace. This
        # lets the final owner/member cleanup see that no child workspace is
        # still keeping the agency account alive.
        related_organizations.sort(
            key=lambda candidate: candidate.owner_user_id.count(":client:"),
            reverse=True,
        )
        summary: dict[str, int] = {}
        for related_organization in related_organizations:
            if related_organization.id != organization.id and has_accepted_owner(db, related_organization):
                from app.modules.organizations.agency_accounts import detach_workspace
                detach_workspace(db, related_organization)
                continue
            workspace_summary = delete_workspace_records(
                db,
                related_organization.owner_user_id,
                related_organization.id,
            )
            for key, value in workspace_summary.items():
                summary[key] = summary.get(key, 0) + value
        record_platform_admin_audit(
            db,
            admin_user_id=auth_context.user_id,
            organization_id=organization_id,
            target_user_id=organization.owner_user_id,
            action="workspace_deleted",
            details=json.dumps(summary),
        )
        db.commit()
        return PlatformAdminDeleteResponse(
            deleted=True,
            summary=summary,
        )
    finally:
        db.close()


class RepairUserEmailsRequest(BaseModel):
    model_config = {"extra": "forbid"}
    confirmation: str
    after_user_id: str | None = Field(default=None, max_length=100, pattern=r"^usr_[A-Za-z0-9_:-]+$")
    limit: int = Field(default=25, ge=1, le=25)


class MapUserEmailRequest(BaseModel):
    model_config = {"extra": "forbid"}
    user_id: str = Field(min_length=5, max_length=100, pattern=r"^usr_[A-Za-z0-9_-]+$")
    email: str = Field(min_length=3, max_length=254)
    confirmation: str


class ReassignUserEmailRequest(MapUserEmailRequest):
    previous_email: str | None = Field(default=None, max_length=254)
    reason: str = Field(min_length=3, max_length=500)
    source_user_id: str | None = Field(default=None, max_length=100, pattern=r"^usr_[A-Za-z0-9_-]+$")


class PreviewUserEmailReassignmentRequest(BaseModel):
    model_config = {"extra": "forbid"}
    user_id: str = Field(min_length=5, max_length=100, pattern=r"^usr_[A-Za-z0-9_-]+$")
    email: str = Field(min_length=3, max_length=254)
    previous_email: str | None = Field(default=None, max_length=254)


@router.post("/users/reassign-email/preview")
def preview_platform_user_email_reassignment(request: Request, payload: PreviewUserEmailReassignmentRequest):
    auth = require_platform_admin_full_access(request)
    from app.modules.identity.repair import preview_email_reassignment
    with SessionLocal() as db:
        try:
            return preview_email_reassignment(db, payload.user_id, payload.email, payload.previous_email,
                actor_user_id=auth.user_id, protected_ids=platform_owner_user_ids(db, auth.user_id))
        except ValueError as error:
            raise HTTPException(400, str(error)) from None


@router.post("/users/reassign-email")
def reassign_platform_user_email(request: Request, payload: ReassignUserEmailRequest):
    auth = require_platform_admin_full_access(request)
    if payload.confirmation != "REASSIGN USER EMAIL" or len(payload.reason.strip()) < 3:
        raise HTTPException(400, "Confirm the reassignment and provide a reason.")
    from app.infrastructure.ingestion_jobs import lock_workspace_queue
    from app.modules.identity.repair import reassign_user_email
    with SessionLocal() as db:
        lock_workspace_queue(db, "user-email-repair", wait=False)
        try:
            result = reassign_user_email(db, payload.user_id, payload.email, payload.previous_email,
                actor_user_id=auth.user_id, protected_ids=platform_owner_user_ids(db, auth.user_id),
                source_user_id=payload.source_user_id)
        except ValueError as error:
            raise HTTPException(400, str(error)) from None
        if result["changed"]:
            record_platform_admin_audit(db, admin_user_id=auth.user_id, target_user_id=payload.user_id,
                target_email=result["email"], action="user_email_reassigned", details=json.dumps({
                    "previous_email": result["previous_email"], "new_email": result["email"],
                    "reason": payload.reason.strip(), "revoked_sign_ins": result["revoked_sign_ins"],
                    "workspace_data_preserved": True,
                    "paused_user_id": result.get("paused_user_id"),
                    "moved_sign_ins": result.get("moved_sign_ins", 0),
                }))
            if result.get("paused_user_id"):
                record_platform_admin_audit(db, admin_user_id=auth.user_id,
                    target_user_id=result["paused_user_id"], target_email=result["email"],
                    action="user_paused_after_email_transfer", details=json.dumps({
                        "destination_user_id": result["user_id"], "email": result["email"],
                        "reason": payload.reason.strip(), "workspace_data_preserved": True,
                    }))
        db.commit()
        return result


@router.post("/users/map-email")
def map_platform_user_email(request: Request, payload: MapUserEmailRequest):
    auth = require_platform_admin(request)
    if payload.confirmation != "MAP USER EMAIL":
        raise HTTPException(400, "Confirm that this email belongs to the account owner.")
    from app.modules.identity.repair import map_user_email
    with SessionLocal() as db:
        if not platform_admin_is_full_access(db, auth.user_id):
            raise HTTPException(403, "Full platform administrator access is required.")
        from app.infrastructure.ingestion_jobs import lock_workspace_queue
        lock_workspace_queue(db, "user-email-repair", wait=False)
        try:
            result = map_user_email(db, payload.user_id, payload.email)
        except ValueError as error:
            raise HTTPException(400, str(error)) from None
        if result["changed"]:
            record_platform_admin_audit(db, admin_user_id=auth.user_id, target_user_id=payload.user_id,
                target_email=result["email"], action="user_email_mapped", details="Explicit recovery of an unmapped internal account; workspace ownership unchanged.")
        db.commit()
        return result


@router.post("/users/repair-emails")
def repair_platform_user_emails(request: Request, payload: RepairUserEmailsRequest):
    auth = require_platform_admin(request)
    if payload.confirmation != "REPAIR USERS":
        raise HTTPException(400, "Confirm user profile repair before continuing.")
    from app.modules.identity.repair import repair_user_emails
    with SessionLocal() as db:
        if not platform_admin_is_full_access(db, auth.user_id):
            raise HTTPException(403, "Full platform administrator access is required.")
        from app.infrastructure.ingestion_jobs import lock_workspace_queue
        lock_workspace_queue(db, "user-email-repair", wait=False)
        result = repair_user_emails(db, after=payload.after_user_id, limit=payload.limit,
                                    protected_ids=platform_owner_user_ids(db, auth.user_id))
        record_platform_admin_audit(db, admin_user_id=auth.user_id, action="user_emails_repaired", details=json.dumps(result))
        db.commit()
        return result


@router.get(
    "/users",
    response_model=list[PlatformAdminUserResponse],
)
async def get_platform_admin_users(
    request: Request,
    search: str | None = None,
    limit: int = 100,
):
    auth_context = require_platform_admin(request)
    db = SessionLocal()

    try:
        clean_search = str(search or "").strip().lower()
        safe_limit = min(max(limit, 1), 200)
        organizations = db.query(Organization).all()
        organization_by_id = {
            organization.id: organization
            for organization in organizations
        }
        organizations_by_owner_user_id = {
            organization.owner_user_id: organization
            for organization in organizations
            if organization.owner_user_id
        }
        billing_workspace_ids = {
            managing_agency_workspace_id(organization) or organization.owner_user_id
            for organization in organizations
            if organization.owner_user_id
        }
        subscriptions = {
            subscription.workspace_id: subscription
            for subscription in (
                db.query(WorkspaceSubscription)
                .filter(
                    WorkspaceSubscription.workspace_id.in_(
                        billing_workspace_ids
                    ),
                )
                .all()
            )
        } if billing_workspace_ids else {}

        protected_user_ids = platform_owner_user_ids(
            db,
            auth_context.user_id,
        )
        identity_emails: dict[str, str] = {}
        for identity in (
            db.query(AuthIdentity)
            .filter(AuthIdentity.revoked_at.is_(None))
            .order_by(
                AuthIdentity.last_seen_at.desc(),
                AuthIdentity.id.desc(),
            )
            .all()
        ):
            identity_email = str(identity.email or "").strip()
            if identity_email and identity.user_id not in identity_emails:
                identity_emails[identity.user_id] = identity_email
        users: dict[str, dict] = {}
        paused_user_ids = set()

        for app_user in db.query(AppUser).all():
            if ":client:" in app_user.id:
                continue
            if app_user.access_paused_at is not None:
                paused_user_ids.add(app_user.id)
            users[app_user.id] = {
                "email": str(app_user.email or "").strip() or identity_emails.get(app_user.id),
                "organization_names": set(),
                "account_types": set(),
                "account_profiles": set(),
                "roles": set(),
                "owner": False,
                "protected": app_user.id in protected_user_ids,
            }

        for organization in organizations:
            # A client namespace is a workspace reference, not a login account.
            if ":client:" in organization.owner_user_id:
                continue
            owner_record = users.setdefault(
                organization.owner_user_id,
                {
                    "organization_names": set(),
                    "account_types": set(),
                    "account_profiles": set(),
                    "roles": set(),
                    "owner": False,
                    "email": identity_emails.get(organization.owner_user_id),
                    "protected": organization.owner_user_id
                    in protected_user_ids,
                },
            )
            owner_record["organization_names"].add(organization.name)
            account_type, account_name = (
                platform_admin_account_profile_for_organization(
                    organization,
                    subscriptions,
                    organizations_by_owner_user_id,
                )
            )
            owner_record["account_types"].add(account_type)
            owner_record["account_profiles"].add(
                (account_type, account_name)
            )
            owner_record["roles"].add("owner")
            owner_record["owner"] = True

        for member in db.query(OrganizationMember).all():
            organization = organization_by_id.get(member.organization_id)
            if not organization:
                continue

            user_record = users.setdefault(
                member.clerk_user_id,
                {
                    "organization_names": set(),
                    "account_types": set(),
                    "account_profiles": set(),
                    "roles": set(),
                    "owner": False,
                    "email": identity_emails.get(member.clerk_user_id),
                    "protected": member.clerk_user_id
                    in protected_user_ids,
                },
            )
            user_record["organization_names"].add(organization.name)
            account_type, account_name = (
                platform_admin_account_profile_for_organization(
                    organization,
                    subscriptions,
                    organizations_by_owner_user_id,
                )
            )
            user_record["account_types"].add(account_type)
            user_record["account_profiles"].add(
                (account_type, account_name)
            )
            user_record["roles"].add(
                "owner"
                if member.clerk_user_id == organization.owner_user_id
                else member.role
            )
            if member.clerk_user_id == organization.owner_user_id or (
                ":client:" in organization.owner_user_id and member.role in {"client", "client_owner"}
            ):
                user_record["owner"] = True

        for admin_role in db.query(PlatformAdminRole).all():
            admin_record = users.setdefault(
                admin_role.user_id,
                {
                    "organization_names": set(),
                    "account_types": set(),
                    "account_profiles": set(),
                    "roles": set(),
                    "owner": False,
                    "email": platform_admin_user_email(
                        db,
                        admin_role.user_id,
                    ),
                    "protected": admin_role.user_id
                    in protected_user_ids,
                },
            )
            admin_record["roles"].add("platform_admin")
            admin_record["platform_admin"] = True
            admin_record["platform_admin_permissions"] = sorted(
                platform_admin_permission_set(
                    db,
                    admin_role.user_id,
                )
            )

        current_user_record = users.get(auth_context.user_id)
        if (
            current_user_record is not None and
            not current_user_record.get("email") and
            auth_context.email
        ):
            current_user_record["email"] = auth_context.email

        responses = []
        for clerk_user_id, user_record in users.items():
            if clean_search:
                searchable_values = [
                    clerk_user_id,
                    str(user_record.get("email") or ""),
                    *user_record["organization_names"],
                    *user_record["account_types"],
                    *[
                        value
                        for account_type, account_name in user_record[
                            "account_profiles"
                        ]
                        for value in (account_type, account_name)
                    ],
                    *user_record["roles"],
                ]
                if not any(
                    clean_search in value.lower()
                    for value in searchable_values
                ):
                    continue

            responses.append(
                PlatformAdminUserResponse(
                    clerk_user_id=clerk_user_id,
                    email=user_record.get("email"),
                    access_paused=clerk_user_id in paused_user_ids,
                    organization_count=len(
                        user_record["organization_names"]
                    ),
                    organization_names=sorted(
                        user_record["organization_names"]
                    ),
                    account_types=sorted(
                        user_record["account_types"]
                    ),
                    account_profiles=[
                        {
                            "account_type": account_type,
                            "account_name": account_name,
                        }
                        for account_type, account_name in sorted(
                            user_record["account_profiles"]
                        )
                    ],
                    roles=sorted(user_record["roles"]),
                    owner=bool(user_record["owner"]),
                    protected=bool(user_record["protected"]),
                    platform_admin=bool(
                        user_record.get("platform_admin")
                    ),
                    platform_admin_permissions=list(
                        user_record.get(
                            "platform_admin_permissions",
                            [],
                        )
                    ),
                )
            )

        return sorted(
            responses,
            key=lambda user: user.clerk_user_id.lower(),
        )[:safe_limit]
    finally:
        db.close()


@router.post(
    "/users/delete",
    response_model=PlatformAdminDeleteResponse,
)
async def delete_platform_admin_user(
    payload: PlatformAdminUserDeleteRequest,
    request: Request,
):
    auth_context = require_platform_admin(request)
    if payload.confirmation.strip() != "DELETE USER":
        raise HTTPException(
            status_code=400,
            detail="Type DELETE USER to confirm this action",
        )

    db = SessionLocal()
    try:
        target_user_id = find_internal_user_id(
            db,
            payload.user_id,
            provider=auth_context.auth_provider,
        )
        if not target_user_id:
            raise HTTPException(
                status_code=404,
                detail="User not found",
            )
        if target_user_id in platform_owner_user_ids(
            db,
            auth_context.user_id,
        ):
            raise HTTPException(
                status_code=409,
                detail="The platform owner account cannot be deleted",
            )

        target_user = (
            db.query(AppUser)
            .filter(AppUser.id == target_user_id)
            .first()
        )
        target_email = target_user.email if target_user else None
        summary = delete_internal_user_records(
            db,
            target_user_id,
        )
        record_platform_admin_audit(
            db,
            admin_user_id=auth_context.user_id,
            target_user_id=target_user_id,
            target_email=target_email,
            action="user_deleted",
            details=json.dumps(summary),
        )
        db.commit()
        return PlatformAdminDeleteResponse(
            deleted=True,
            summary=summary,
        )
    finally:
        db.close()


@router.post(
    "/identity-links",
    response_model=PlatformAdminIdentityLinkResponse,
)
async def link_platform_admin_identity(
    payload: PlatformAdminIdentityLinkRequest,
    request: Request,
):
    auth_context = require_platform_admin_full_access(request)
    external_user_id = str(
        auth_context.external_user_id or ""
    ).strip()
    target_reference = str(payload.target_user_id or "").strip()

    if not external_user_id:
        raise HTTPException(
            status_code=400,
            detail="The authenticated provider identity is unavailable",
        )
    if not target_reference:
        raise HTTPException(
            status_code=400,
            detail="An internal user reference is required",
        )

    db = SessionLocal()
    try:
        target_user_id = find_internal_user_id(
            db,
            target_reference,
            provider=auth_context.auth_provider,
        )
    finally:
        db.close()

    if not target_user_id:
        raise HTTPException(
            status_code=404,
            detail="Internal user not found",
        )

    linked_user_id = link_external_identity(
        external_user_id,
        target_user_id,
        email=auth_context.email,
        provider=auth_context.auth_provider,
    )

    db = SessionLocal()
    try:
        if auth_context.user_id != linked_user_id:
            current_admin_role = (
                db.query(PlatformAdminRole)
                .filter(
                    PlatformAdminRole.user_id == auth_context.user_id,
                )
                .first()
            )
            target_admin_role = (
                db.query(PlatformAdminRole)
                .filter(
                    PlatformAdminRole.user_id == linked_user_id,
                )
                .first()
            )
            if current_admin_role and target_admin_role is None:
                db.add(
                    PlatformAdminRole(
                        user_id=linked_user_id,
                        granted_by_user_id=auth_context.user_id,
                        permissions=current_admin_role.permissions,
                    )
                )
            if current_admin_role:
                db.delete(current_admin_role)

        record_platform_admin_audit(
            db,
            admin_user_id=auth_context.user_id,
            action="identity_linked",
            target_user_id=linked_user_id,
            details=(
                f"provider={auth_context.auth_provider};"
                f"external_subject={external_user_id}"
            ),
        )
        db.commit()
    finally:
        db.close()

    return PlatformAdminIdentityLinkResponse(
        internal_user_id=linked_user_id,
    )


@router.get(
    "/organizations/{organization_id}/members",
    response_model=list[PlatformAdminMemberResponse],
)
async def get_platform_admin_organization_members(
    organization_id: int,
    request: Request,
):
    require_platform_admin(request)
    db = SessionLocal()

    try:
        organization = (
            db.query(Organization)
            .filter(Organization.id == organization_id)
            .first()
        )
        if not organization:
            raise HTTPException(
                status_code=404,
                detail="Organization not found",
            )

        members = (
            db.query(OrganizationMember)
            .filter(
                OrganizationMember.organization_id == organization.id,
            )
            .order_by(
                OrganizationMember.created_at.asc(),
                OrganizationMember.id.asc(),
            )
            .all()
        )

        member_responses = []
        owner_member = next(
            (
                member
                for member in members
                if member.clerk_user_id == organization.owner_user_id
            ),
            None,
        )

        if owner_member is None:
            member_responses.append(
                PlatformAdminMemberResponse(
                    id=0,
                    clerk_user_id=organization.owner_user_id,
                    email=platform_admin_user_email(
                        db,
                        organization.owner_user_id,
                    ),
                    role="owner",
                    created_at=(
                        organization.created_at.isoformat()
                        if organization.created_at
                        else None
                    ),
                )
            )

        for member in members:
            member_responses.append(
                PlatformAdminMemberResponse(
                    id=member.id,
                    clerk_user_id=member.clerk_user_id,
                    email=platform_admin_user_email(
                        db,
                        member.clerk_user_id,
                    ),
                    role=(
                        "owner"
                        if member.clerk_user_id == organization.owner_user_id
                        else member.role
                    ),
                    created_at=(
                        member.created_at.isoformat()
                        if member.created_at
                        else None
                    ),
                )
            )

        return member_responses
    finally:
        db.close()


def clean_platform_admin_member_role(role: str) -> str:
    clean_role = str(role or "").strip().lower()
    if clean_role not in {"member", "client"}:
        raise HTTPException(
            status_code=400,
            detail="Member role must be member or client",
        )

    return clean_role


def clean_platform_admin_invite_email(email: str) -> str:
    clean_email = str(email or "").strip().lower()
    if not re.fullmatch(
        r"[^@\s]+@[^@\s]+\.[^@\s]+",
        clean_email,
    ):
        raise HTTPException(
            status_code=400,
            detail="Invite email must be valid",
        )

    return clean_email


def serialize_platform_admin_invite(invite):
    return PlatformAdminInviteResponse(
        id=invite.id,
        email=invite.email,
        role=invite.role,
        status=invite.status,
        created_at=(
            invite.created_at.isoformat()
            if invite.created_at
            else None
        ),
    )


def record_platform_admin_audit(
    db,
    *,
    admin_user_id: str,
    action: str,
    organization_id: int | None = None,
    target_user_id: str | None = None,
    target_email: str | None = None,
    details: str | None = None,
):
    db.add(
        PlatformAdminAuditEvent(
            admin_user_id=admin_user_id,
            organization_id=organization_id,
            target_user_id=target_user_id,
            target_email=target_email,
            action=action,
            details=details,
        )
    )


def platform_owner_user_ids(
    db,
    current_user_id: str | None = None,
) -> set[str]:
    protected_ids = {
        str(current_user_id or "").strip()
    } - {""}

    for configured_reference in configured_platform_admin_references():
        internal_user_id = find_internal_user_id(
            db,
            configured_reference,
        )
        if internal_user_id:
            protected_ids.add(internal_user_id)

    return protected_ids


def remove_dataset_file_for_admin(
    file_path: str | None,
):
    if not file_path or file_path == "manual_upload":
        return

    try:
        get_object_storage().delete(file_path)
    except FileNotFoundError:
        # An already missing file must not prevent deletion of its record.
        return


@workspace_scoped()
def delete_workspace_records(
    db,
    workspace_id: str,
    organization_id: int | None = None,
) -> dict[str, int]:
    clean_workspace_id = str(workspace_id or "").strip()
    from app.modules.marketing.service import remove_user_marketing, remove_workspace_marketing
    from app.modules.hosted_subdomains.cleanup import delete_hosted_workspace
    delete_hosted_workspace(db, clean_workspace_id, organization_id)
    ensure_workspace_jobs_idle(db, [clean_workspace_id])
    delete_workspace_ingestion_jobs(db, [clean_workspace_id])
    summary = {
        "workspaces": 1 if organization_id is not None else 0,
        "users": 0,
        "users_deleted": 0,
        "datasets": 0,
        "decisions": 0,
        "connections": 0,
        "join_caches": 0,
        "relationships": 0,
    }

    if organization_id is not None:
        member_user_ids = {
            member.clerk_user_id
            for member in db.query(OrganizationMember).filter(
                OrganizationMember.organization_id == organization_id
            ).all()
        }
        # Legacy workspaces may not have an explicit owner membership row.
        # Include the owner so their internal account is cleaned up when it
        # belongs only to this workspace.
        member_user_ids.add(
            clean_workspace_id,
        )
        summary["users"] = len(member_user_ids)

    datasets = (
        db.query(Dataset)
        .filter(
            or_(
                Dataset.workspace_id == clean_workspace_id,
                and_(
                    Dataset.workspace_id.is_(None),
                    Dataset.user_id == clean_workspace_id,
                ),
            )
        )
        .all()
    )
    dataset_ids = [dataset.id for dataset in datasets]
    remove_workspace_marketing(db, clean_workspace_id, dataset_ids)
    from app.modules.correlation.cleanup import cleanup_workspace
    cleanup_workspace(db, clean_workspace_id)
    from app.modules.reports.cleanup import cleanup_workspace as cleanup_report_workspace
    cleanup_report_workspace(db, clean_workspace_id)
    for dataset in datasets:
        remove_dataset_file_for_admin(
            get_dataset_storage_reference(dataset)
        )

    if dataset_ids:
        db.query(DatasetAnalysis).filter(
            DatasetAnalysis.dataset_id.in_(dataset_ids)
        ).delete(synchronize_session=False)
        db.query(DashboardShare).filter(
            DashboardShare.dataset_id.in_(dataset_ids)
        ).delete(synchronize_session=False)

    decisions = (
        db.query(Decision)
        .filter(
            or_(
                Decision.workspace_id == clean_workspace_id,
                and_(
                    Decision.workspace_id.is_(None),
                    Decision.clerk_user_id == clean_workspace_id,
                ),
            )
        )
        .all()
    )
    decision_ids = [decision.id for decision in decisions]
    decision_activity_filter = or_(
        DecisionActivity.workspace_id == clean_workspace_id,
        and_(
            DecisionActivity.workspace_id.is_(None),
            DecisionActivity.actor_user_id == clean_workspace_id,
        ),
    )
    if decision_ids:
        decision_activity_filter = or_(
            decision_activity_filter,
            DecisionActivity.decision_id.in_(decision_ids),
        )
    db.query(DecisionActivity).filter(
        decision_activity_filter
    ).delete(synchronize_session=False)

    summary["datasets"] = len(datasets)
    summary["decisions"] = len(decisions)
    if decision_ids:
        db.query(DecisionCreationRequest).filter(
            DecisionCreationRequest.decision_id.in_(decision_ids)
        ).delete(synchronize_session=False)
        db.query(DecisionDuplicate).filter(
            or_(DecisionDuplicate.duplicate_id.in_(decision_ids), DecisionDuplicate.canonical_id.in_(decision_ids))
        ).delete(synchronize_session=False)
        db.query(Decision).filter(
            Decision.id.in_(decision_ids)
        ).delete(synchronize_session=False)
    if dataset_ids:
        db.query(Dataset).filter(
            Dataset.id.in_(dataset_ids)
        ).delete(synchronize_session=False)

    join_cache_filter = or_(
        DatasetJoinCache.workspace_id == clean_workspace_id,
        and_(
            DatasetJoinCache.workspace_id.is_(None),
            DatasetJoinCache.user_id == clean_workspace_id,
        ),
    )
    relationship_filter = or_(
        DatasetRelationship.workspace_id == clean_workspace_id,
        and_(
            DatasetRelationship.workspace_id.is_(None),
            DatasetRelationship.user_id == clean_workspace_id,
        ),
    )
    summary["join_caches"] = db.query(DatasetJoinCache).filter(
        join_cache_filter
    ).delete(synchronize_session=False)
    summary["relationships"] = db.query(DatasetRelationship).filter(
        relationship_filter
    ).delete(synchronize_session=False)

    connection_filters = (
        db.query(DataSourceConnection)
        .filter(
            or_(
                DataSourceConnection.workspace_id == clean_workspace_id,
                and_(
                    DataSourceConnection.workspace_id.is_(None),
                    DataSourceConnection.user_id == clean_workspace_id,
                ),
            )
        )
        .all()
    )
    connection_ids = [connection.id for connection in connection_filters]
    summary["connections"] = len(connection_filters)
    if connection_ids:
        db.query(OAuthConnectionState).filter(
            OAuthConnectionState.connection_id.in_(connection_ids)
        ).delete(synchronize_session=False)
        db.query(OAuthCredential).filter(
            OAuthCredential.connection_id.in_(connection_ids)
        ).delete(synchronize_session=False)
    db.query(DataSourceConnection).filter(
        or_(
            DataSourceConnection.workspace_id == clean_workspace_id,
            and_(
                DataSourceConnection.workspace_id.is_(None),
                DataSourceConnection.user_id == clean_workspace_id,
            ),
        )
    ).delete(synchronize_session=False)

    for model in (
        OAuthConnectionState,
        OAuthCredential,
        WorkspaceSubscription,
        AIUsageEvent,
        UsageActivityEvent,
        WeeklyReportPreference,
        WeeklyReportDeliveryLog,
        DatasetAnalysis,
        WorkspaceRequestBudget,
        EntityIdentity,
        CanonicalEntity,
        AICreditPurchase,
    ):
        db.query(model).filter(
            model.workspace_id == clean_workspace_id
        ).delete(synchronize_session=False)

    audit_filter = PlatformAdminAuditEvent.target_user_id == clean_workspace_id
    if organization_id is not None:
        audit_filter = or_(audit_filter, PlatformAdminAuditEvent.organization_id == organization_id)
    db.query(PlatformAdminAuditEvent).filter(audit_filter).delete(synchronize_session=False)

    db.query(UserPreference).filter(
        or_(
            UserPreference.workspace_id == clean_workspace_id,
            and_(UserPreference.workspace_id.is_(None), UserPreference.clerk_user_id == clean_workspace_id),
        )
    ).delete(synchronize_session=False)

    if organization_id is not None:
        db.query(OrganizationMember).filter(
            OrganizationMember.organization_id == organization_id
        ).delete(synchronize_session=False)
        from app.db.models import AgencyClientInvitation
        db.query(AgencyClientInvitation).filter(
            or_(AgencyClientInvitation.organization_id == organization_id,
                AgencyClientInvitation.agency_workspace_id == clean_workspace_id),
        ).delete(synchronize_session=False)
        db.query(OrganizationInvite).filter(
            OrganizationInvite.organization_id == organization_id
        ).delete(synchronize_session=False)
        db.query(Organization).filter(
            Organization.id == organization_id
        ).delete(synchronize_session=False)

        for member_user_id in member_user_ids:
            still_has_membership = (
                db.query(OrganizationMember)
                .filter(
                    OrganizationMember.clerk_user_id == member_user_id
                )
                .first()
                is not None
            )
            still_owns_workspace = (
                db.query(Organization)
                .filter(
                    Organization.owner_user_id == member_user_id
                )
                .first()
                is not None
            )
            is_platform_admin = (
                db.query(PlatformAdminRole)
                .filter(
                    PlatformAdminRole.user_id == member_user_id
                )
                .first()
                is not None
            )

            if (
                still_has_membership
                or still_owns_workspace
                or is_platform_admin
            ):
                continue

            db.query(AuthIdentity).filter(
                AuthIdentity.user_id == member_user_id
            ).delete(synchronize_session=False)
            account = db.get(AppUser, member_user_id)
            if account and account.email:
                other_users = db.query(AppUser).filter(
                    AppUser.id != member_user_id,
                    func.lower(AppUser.email) == account.email.strip().lower(),
                ).all()
                if not any(workspace_belongs_to_application(db, user.id) for user in other_users):
                    invitations = db.query(AgencyClientInvitation).filter(
                        func.lower(AgencyClientInvitation.email) == account.email.strip().lower(),
                        AgencyClientInvitation.organization_id.is_(None),
                    ).all()
                    for invitation in invitations:
                        if workspace_belongs_to_application(db, invitation.agency_workspace_id):
                            db.delete(invitation)
            db.query(PlatformAdminAuditEvent).filter(
                PlatformAdminAuditEvent.target_user_id == member_user_id
            ).delete(synchronize_session=False)
            db.query(UserPreference).filter_by(clerk_user_id=member_user_id).delete(synchronize_session=False)
            for model in (AIUsageEvent, UsageActivityEvent, DecisionActivity):
                db.query(model).filter_by(actor_user_id=member_user_id).update(
                    {"actor_user_id": None}, synchronize_session=False,
                )
            remove_user_marketing(db, member_user_id)
            db.query(AppUser).filter(
                AppUser.id == member_user_id
            ).delete(synchronize_session=False)
            db.query(WorkspaceApplication).filter_by(workspace_id=member_user_id).delete(synchronize_session=False)
            summary["users_deleted"] += 1

    # A surviving user's home namespace also identifies their application.
    if not db.get(AppUser, clean_workspace_id):
        db.query(WorkspaceApplication).filter_by(workspace_id=clean_workspace_id).delete(synchronize_session=False)
    return summary


def delete_internal_user_records(
    db,
    user_id: str,
) -> dict[str, int]:
    owned_client = db.query(OrganizationMember.id).join(Organization, Organization.id == OrganizationMember.organization_id).filter(
        OrganizationMember.clerk_user_id == user_id,
        OrganizationMember.role.in_({"client", "client_owner"}), Organization.owner_user_id.contains(":client:"),
    ).first()
    if owned_client:
        raise HTTPException(409, "This user owns a client workspace. The workspace owner must delete it before their account can be removed.")
    from app.modules.marketing.service import remove_user_marketing
    remove_user_marketing(db, user_id)
    summary = {
        "workspaces": 0,
        "users": 0,
        "users_deleted": 0,
        "datasets": 0,
        "decisions": 0,
        "connections": 0,
        "join_caches": 0,
        "relationships": 0,
    }
    owned_organizations = (
        db.query(Organization)
        .filter(
            or_(
                Organization.owner_user_id == user_id,
                managed_client_filter(user_id),
            )
        )
        .all()
    )
    for organization in owned_organizations:
        if organization.owner_user_id != user_id and has_accepted_owner(db, organization) and not is_workspace_owner(db, organization, user_id):
            from app.modules.organizations.agency_accounts import detach_workspace
            detach_workspace(db, organization)
            continue
        workspace_summary = delete_workspace_records(
            db,
            organization.owner_user_id,
            organization.id,
        )
        for key, value in workspace_summary.items():
            summary[key] += value

    personal_summary = delete_workspace_records(
        db,
        user_id,
    )
    for key, value in personal_summary.items():
        summary[key] += value

    db.query(OrganizationMember).filter(
        OrganizationMember.clerk_user_id == user_id
    ).delete(synchronize_session=False)
    db.query(AuthIdentity).filter(
        AuthIdentity.user_id == user_id
    ).delete(synchronize_session=False)
    db.query(PlatformAdminRole).filter(
        PlatformAdminRole.user_id == user_id
    ).delete(synchronize_session=False)
    db.query(AppUser).filter(
        AppUser.id == user_id
    ).delete(synchronize_session=False)
    db.query(WorkspaceApplication).filter_by(workspace_id=user_id).delete(synchronize_session=False)
    summary["users"] = 1
    return summary


def parse_platform_admin_recipients(value: str | None) -> list[str]:
    try:
        parsed = json.loads(value or "[]")
    except json.JSONDecodeError:
        return []

    return [
        recipient
        for recipient in parsed
        if isinstance(recipient, str)
    ]


@router.get(
    "/audit-events",
    response_model=list[PlatformAdminAuditEventResponse],
)
async def get_platform_admin_audit_events(
    request: Request,
    limit: int = 100,
):
    require_platform_admin(request)
    db = SessionLocal()

    try:
        safe_limit = None if limit <= 0 else min(limit, 5000)
        event_query = (
            db.query(PlatformAdminAuditEvent)
            .order_by(
                PlatformAdminAuditEvent.created_at.desc(),
                PlatformAdminAuditEvent.id.desc(),
            )
        )
        events = (
            event_query.all()
            if safe_limit is None
            else event_query.limit(safe_limit).all()
        )
        return [
            PlatformAdminAuditEventResponse(
                id=event.id,
                admin_user_id=event.admin_user_id,
                organization_id=event.organization_id,
                target_user_id=event.target_user_id,
                target_email=event.target_email,
                action=event.action,
                details=event.details,
                created_at=(
                    event.created_at.isoformat()
                    if event.created_at
                    else None
                ),
            )
            for event in events
        ]
    finally:
        db.close()


@router.get(
    "/alert-deliveries",
    response_model=list[PlatformAdminAlertDeliveryResponse],
)
async def get_platform_admin_alert_deliveries(
    request: Request,
    status: str | None = None,
    limit: int = 50,
):
    require_platform_admin(request)
    allowed_statuses = {
        "sent",
        "test_sent",
        "failed",
        "test_failed",
        "skipped",
    }
    clean_status = str(status or "").strip().lower()
    if clean_status and clean_status not in allowed_statuses:
        raise HTTPException(
            status_code=400,
            detail="Unsupported alert delivery status",
        )

    db = SessionLocal()

    try:
        safe_limit = None if limit <= 0 else min(limit, 5000)
        query = db.query(WeeklyReportDeliveryLog)
        if clean_status:
            query = query.filter(
                WeeklyReportDeliveryLog.status == clean_status
            )

        log_query = (
            query.order_by(
                WeeklyReportDeliveryLog.attempted_at.desc(),
                WeeklyReportDeliveryLog.id.desc(),
            )
        )
        logs = (
            log_query.all()
            if safe_limit is None
            else log_query.limit(safe_limit).all()
        )
        organizations = {
            organization.owner_user_id: organization.name
            for organization in db.query(Organization).all()
        }

        return [
            PlatformAdminAlertDeliveryResponse(
                id=log.id,
                workspace_id=log.workspace_id,
                organization_name=organizations.get(log.workspace_id),
                status=log.status,
                recipients=parse_platform_admin_recipients(
                    log.recipient_emails
                ),
                subject=log.subject or "",
                delivered_count=log.delivered_count or 0,
                metrics_count=log.metrics_count or 0,
                error=log.error,
                attempted_at=(
                    log.attempted_at.isoformat()
                    if log.attempted_at
                    else None
                ),
            )
            for log in logs
        ]
    finally:
        db.close()


@router.get(
    "/usage-activity",
    response_model=PlatformAdminUsageResponse,
)
async def get_platform_admin_usage_activity(
    request: Request,
    days: int = 30,
    workspace_id: str | None = None,
    actor_user_id: str | None = None,
    limit: int = 200,
):
    require_platform_admin(request)
    safe_days = min(max(days, 1), 3650)
    safe_limit = None if limit <= 0 else min(limit, 5000)
    period_end = utc_now()
    period_start = period_end - timedelta(days=safe_days)
    filters = [
        UsageActivityEvent.created_at >= period_start,
    ]

    clean_workspace_id = str(workspace_id or "").strip()
    if clean_workspace_id:
        filters.append(
            UsageActivityEvent.workspace_id == clean_workspace_id,
        )

    clean_actor_user_id = str(actor_user_id or "").strip()
    if clean_actor_user_id:
        filters.append(
            UsageActivityEvent.actor_user_id == clean_actor_user_id,
        )

    db = SessionLocal()
    try:
        total_events = (
            db.query(func.count(UsageActivityEvent.id))
            .filter(*filters)
            .scalar()
            or 0
        )
        successful_events = (
            db.query(func.count(UsageActivityEvent.id))
            .filter(
                *filters,
                UsageActivityEvent.status_code < 400,
            )
            .scalar()
            or 0
        )
        failed_events = (
            db.query(func.count(UsageActivityEvent.id))
            .filter(
                *filters,
                UsageActivityEvent.status_code >= 400,
            )
            .scalar()
            or 0
        )
        active_users = (
            db.query(func.count(func.distinct(UsageActivityEvent.actor_user_id)))
            .filter(*filters)
            .scalar()
            or 0
        )
        active_workspaces = (
            db.query(func.count(func.distinct(UsageActivityEvent.workspace_id)))
            .filter(*filters)
            .scalar()
            or 0
        )
        average_duration = (
            db.query(func.avg(UsageActivityEvent.duration_ms))
            .filter(*filters)
            .scalar()
        )
        ai_filters = [
            AIUsageEvent.created_at >= period_start,
            AIUsageEvent.status == "completed",
        ]
        if clean_workspace_id:
            ai_filters.append(
                AIUsageEvent.workspace_id == clean_workspace_id,
            )
        if clean_actor_user_id:
            ai_filters.append(
                AIUsageEvent.actor_user_id == clean_actor_user_id,
            )
        ai_requests = (
            db.query(func.count(AIUsageEvent.id))
            .filter(*ai_filters)
            .scalar()
            or 0
        )
        ai_tokens = (
            db.query(func.coalesce(func.sum(AIUsageEvent.total_tokens), 0))
            .filter(*ai_filters)
            .scalar()
            or 0
        )
        ai_credits = (
            db.query(func.coalesce(func.sum(AIUsageEvent.credits), 0))
            .filter(*ai_filters)
            .scalar()
            or 0
        )

        organizations = {
            organization.owner_user_id: organization.name
            for organization in db.query(Organization).all()
        }
        subscriptions = {
            subscription.workspace_id: subscription.plan
            for subscription in db.query(WorkspaceSubscription).all()
        }
        ai_credit_rows = (
            db.query(
                AIUsageEvent.workspace_id,
                AIUsageEvent.actor_user_id,
                func.count(AIUsageEvent.id),
                func.coalesce(func.sum(AIUsageEvent.credits), 0),
            )
            .filter(*ai_filters)
            .group_by(
                AIUsageEvent.workspace_id,
                AIUsageEvent.actor_user_id,
            )
            .all()
        )

        segment_order = (
            "Professional",
            "Agency",
            "Agency client",
            "Free",
        )
        segment_totals = {
            segment: {
                "credits": 0,
                "requests": 0,
                "active_users": set(),
                "workspaces": set(),
            }
            for segment in segment_order
        }
        user_totals = {}
        workspace_totals = {}

        for (
            usage_workspace_id,
            usage_actor_user_id,
            request_count,
            credit_total,
        ) in ai_credit_rows:
            clean_usage_workspace_id = str(
                usage_workspace_id or ""
            ).strip()
            if not clean_usage_workspace_id:
                continue

            if ":client:" in clean_usage_workspace_id:
                segment = "Agency client"
            else:
                normalized_plan = normalize_billing_plan(
                    subscriptions.get(clean_usage_workspace_id)
                )
                if normalized_plan == PROFESSIONAL_PLAN:
                    segment = "Professional"
                elif is_agency_plan(normalized_plan):
                    segment = "Agency"
                else:
                    segment = "Free"

            request_count = int(request_count or 0)
            credit_total = int(credit_total or 0)
            segment_total = segment_totals[segment]
            segment_total["credits"] += credit_total
            segment_total["requests"] += request_count
            segment_total["workspaces"].add(clean_usage_workspace_id)

            clean_actor_user_id = str(
                usage_actor_user_id or ""
            ).strip()
            if clean_actor_user_id:
                segment_total["active_users"].add(
                    clean_actor_user_id
                )

            workspace_total = workspace_totals.setdefault(
                clean_usage_workspace_id,
                {
                    "organization_name": organizations.get(
                        clean_usage_workspace_id
                    ),
                    "segment": segment,
                    "credits": 0,
                    "requests": 0,
                    "active_users": set(),
                },
            )
            workspace_total["credits"] += credit_total
            workspace_total["requests"] += request_count
            if clean_actor_user_id:
                workspace_total["active_users"].add(
                    clean_actor_user_id
                )

            user_key = clean_actor_user_id or clean_usage_workspace_id
            user_total = user_totals.setdefault(
                (user_key, segment),
                {
                    "credits": 0,
                    "requests": 0,
                    "workspaces": set(),
                    "attributed": bool(clean_actor_user_id),
                },
            )
            user_total["credits"] += credit_total
            user_total["requests"] += request_count
            user_total["workspaces"].add(clean_usage_workspace_id)

        ai_credit_segment_responses = [
            PlatformAdminAICreditSegmentResponse(
                segment=segment,
                credits=segment_totals[segment]["credits"],
                requests=segment_totals[segment]["requests"],
                active_users=len(
                    segment_totals[segment]["active_users"]
                ),
                workspaces=len(
                    segment_totals[segment]["workspaces"]
                ),
            )
            for segment in segment_order
        ]
        ai_credit_user_responses = [
            PlatformAdminAICreditUserResponse(
                user_id=user_id,
                segment=segment,
                credits=values["credits"],
                requests=values["requests"],
                workspaces=len(values["workspaces"]),
                attributed=values["attributed"],
            )
            for (user_id, segment), values in sorted(
                user_totals.items(),
                key=lambda item: item[1]["credits"],
                reverse=True,
            )[:50]
        ]
        ai_credit_workspace_responses = [
            PlatformAdminAICreditWorkspaceResponse(
                workspace_id=workspace_id,
                organization_name=values["organization_name"],
                segment=values["segment"],
                credits=values["credits"],
                requests=values["requests"],
                active_users=len(values["active_users"]),
            )
            for workspace_id, values in sorted(
                workspace_totals.items(),
                key=lambda item: item[1]["credits"],
                reverse=True,
            )[:50]
        ]

        route_rows = (
            db.query(
                UsageActivityEvent.route,
                UsageActivityEvent.method,
                func.count(UsageActivityEvent.id),
                func.sum(
                    case(
                        (UsageActivityEvent.status_code < 400, 1),
                        else_=0,
                    )
                ),
                func.sum(
                    case(
                        (UsageActivityEvent.status_code >= 400, 1),
                        else_=0,
                    )
                ),
            )
            .filter(*filters)
            .group_by(
                UsageActivityEvent.route,
                UsageActivityEvent.method,
            )
            .order_by(
                func.count(UsageActivityEvent.id).desc(),
                UsageActivityEvent.route.asc(),
            )
            .limit(20)
            .all()
        )
        recent_event_query = (
            db.query(UsageActivityEvent)
            .filter(*filters)
            .order_by(
                UsageActivityEvent.created_at.desc(),
                UsageActivityEvent.id.desc(),
            )
        )
        recent_events = (
            recent_event_query.all()
            if safe_limit is None
            else recent_event_query.limit(safe_limit).all()
        )

        return PlatformAdminUsageResponse(
            period_days=safe_days,
            period_start=period_start.isoformat(),
            period_end=period_end.isoformat(),
            total_events=total_events,
            successful_events=successful_events,
            failed_events=failed_events,
            active_users=active_users,
            active_workspaces=active_workspaces,
            average_duration_ms=round(average_duration or 0),
            ai_requests=int(ai_requests),
            ai_tokens=int(ai_tokens),
            ai_credits=int(ai_credits),
            ai_credit_segments=ai_credit_segment_responses,
            ai_credit_users=ai_credit_user_responses,
            ai_credit_workspaces=ai_credit_workspace_responses,
            top_routes=[
                PlatformAdminUsageRouteResponse(
                    route=str(route),
                    method=str(method),
                    event_count=int(event_count or 0),
                    successful_count=int(successful_count or 0),
                    failed_count=int(failed_count or 0),
                )
                for (
                    route,
                    method,
                    event_count,
                    successful_count,
                    failed_count,
                ) in route_rows
            ],
            recent_events=[
                PlatformAdminUsageEventResponse(
                    id=event.id,
                    actor_user_id=event.actor_user_id,
                    workspace_id=event.workspace_id,
                    organization_name=organizations.get(
                        event.workspace_id
                    ),
                    route=event.route,
                    method=event.method,
                    status_code=event.status_code,
                    duration_ms=event.duration_ms,
                    created_at=(
                        event.created_at.isoformat()
                        if event.created_at
                        else None
                    ),
                )
                for event in recent_events
            ],
        )
    finally:
        db.close()


@router.get(
    "/organizations/{organization_id}/invites",
    response_model=list[PlatformAdminInviteResponse],
)
async def get_platform_admin_organization_invites(
    organization_id: int,
    request: Request,
):
    require_platform_admin(request)
    db = SessionLocal()

    try:
        organization = (
            db.query(Organization)
            .filter(Organization.id == organization_id)
            .first()
        )
        if not organization:
            raise HTTPException(
                status_code=404,
                detail="Organization not found",
            )

        invites = (
            db.query(OrganizationInvite)
            .filter(
                OrganizationInvite.organization_id == organization.id,
                OrganizationInvite.status == "pending",
            )
            .order_by(
                OrganizationInvite.created_at.asc(),
                OrganizationInvite.id.asc(),
            )
            .all()
        )
        return [
            serialize_platform_admin_invite(invite)
            for invite in invites
        ]
    finally:
        db.close()


@router.post(
    "/organizations/{organization_id}/invites",
    response_model=PlatformAdminInviteResponse,
)
async def add_platform_admin_organization_invite(
    organization_id: int,
    payload: PlatformAdminInviteCreate,
    request: Request,
):
    auth_context = require_platform_admin(request)
    db = SessionLocal()

    try:
        organization = (
            db.query(Organization)
            .filter(Organization.id == organization_id)
            .first()
        )
        if not organization:
            raise HTTPException(
                status_code=404,
                detail="Organization not found",
            )

        email = clean_platform_admin_invite_email(payload.email)
        role = clean_platform_admin_member_role(payload.role)
        with workspace_application_scope(organization.owner_user_id, db, include_portal=False):
            lock_user_email(db, email)
            require_unassigned_workspace_email(db, email, organization_id=organization.id)
        existing_invite = (
            db.query(OrganizationInvite)
            .filter(
                OrganizationInvite.organization_id == organization.id,
                OrganizationInvite.email == email,
            )
            .first()
        )

        if existing_invite:
            existing_invite.role = role
            existing_invite.status = "pending"
            record_platform_admin_audit(
                db,
                admin_user_id=auth_context.user_id,
                action="invite_updated",
                organization_id=organization.id,
                target_email=email,
                details=f"role={role}",
            )
            db.commit()
            db.refresh(existing_invite)
            return serialize_platform_admin_invite(existing_invite)

        invite = OrganizationInvite(
            organization_id=organization.id,
            email=email,
            role=role,
            status="pending",
        )
        db.add(invite)
        record_platform_admin_audit(
            db,
            admin_user_id=auth_context.user_id,
            action="invite_created",
            organization_id=organization.id,
            target_email=email,
            details=f"role={role}",
        )
        db.commit()
        db.refresh(invite)
        return serialize_platform_admin_invite(invite)
    finally:
        db.close()


@router.delete(
    "/organizations/{organization_id}/invites/{invite_id}",
)
async def remove_platform_admin_organization_invite(
    organization_id: int,
    invite_id: int,
    request: Request,
):
    auth_context = require_platform_admin(request)
    db = SessionLocal()

    try:
        invite = (
            db.query(OrganizationInvite)
            .filter(
                OrganizationInvite.id == invite_id,
                OrganizationInvite.organization_id == organization_id,
                OrganizationInvite.status == "pending",
            )
            .first()
        )
        if not invite:
            raise HTTPException(
                status_code=404,
                detail="Pending invite not found",
            )

        record_platform_admin_audit(
            db,
            admin_user_id=auth_context.user_id,
            action="invite_cancelled",
            organization_id=organization_id,
            target_email=invite.email,
        )
        db.delete(invite)
        db.commit()
        return {"removed": True}
    finally:
        db.close()


@router.post(
    "/organizations/{organization_id}/members",
    response_model=PlatformAdminMemberResponse,
)
async def add_platform_admin_member(
    organization_id: int,
    payload: PlatformAdminMemberCreate,
    request: Request,
):
    auth_context = require_platform_admin(request)
    db = SessionLocal()

    try:
        organization = (
            db.query(Organization)
            .filter(Organization.id == organization_id)
            .first()
        )
        if not organization:
            raise HTTPException(
                status_code=404,
                detail="Organization not found",
            )

        member_reference = str(payload.clerk_user_id or "").strip()
        if not member_reference:
            raise HTTPException(
                status_code=400,
                detail="Clerk user id is required",
            )
        try:
            member_user_id = resolve_user_reference(
                member_reference,
            )
        except ValueError as error:
            raise HTTPException(
                status_code=400,
                detail=str(error),
            ) from error
        if member_user_id == organization.owner_user_id:
            raise HTTPException(
                status_code=400,
                detail="The workspace owner is already a protected member",
            )

        existing_member = (
            db.query(OrganizationMember)
            .filter(
                OrganizationMember.organization_id == organization.id,
                OrganizationMember.clerk_user_id == member_user_id,
            )
            .first()
        )
        if existing_member:
            raise HTTPException(
                status_code=409,
                detail="User is already a member of this workspace",
            )

        role = clean_platform_admin_member_role(payload.role)
        member = OrganizationMember(
            organization_id=organization.id,
            clerk_user_id=member_user_id,
            role=role,
        )
        db.add(member)
        record_platform_admin_audit(
            db,
            admin_user_id=auth_context.user_id,
            action="member_added",
            organization_id=organization.id,
            target_user_id=member_user_id,
            details=f"role={role}",
        )
        db.commit()
        db.refresh(member)

        return PlatformAdminMemberResponse(
            id=member.id,
            clerk_user_id=member.clerk_user_id,
            email=platform_admin_user_email(
                db,
                member.clerk_user_id,
            ),
            role=member.role,
            created_at=(
                member.created_at.isoformat()
                if member.created_at
                else None
            ),
        )
    finally:
        db.close()


@router.patch(
    "/organizations/{organization_id}/members/{member_id}",
    response_model=PlatformAdminMemberResponse,
)
async def update_platform_admin_member_role(
    organization_id: int,
    member_id: int,
    payload: PlatformAdminMemberRoleUpdate,
    request: Request,
):
    auth_context = require_platform_admin(request)
    db = SessionLocal()

    try:
        organization = (
            db.query(Organization)
            .filter(Organization.id == organization_id)
            .first()
        )
        if not organization:
            raise HTTPException(
                status_code=404,
                detail="Organization not found",
            )

        member = (
            db.query(OrganizationMember)
            .filter(
                OrganizationMember.id == member_id,
                OrganizationMember.organization_id == organization.id,
            )
            .first()
        )
        if not member:
            raise HTTPException(
                status_code=404,
                detail="Organization member not found",
            )
        if member.clerk_user_id == organization.owner_user_id:
            raise HTTPException(
                status_code=400,
                detail="The workspace owner role cannot be changed",
            )

        role = clean_platform_admin_member_role(payload.role)
        member.role = role
        record_platform_admin_audit(
            db,
            admin_user_id=auth_context.user_id,
            action="member_role_updated",
            organization_id=organization.id,
            target_user_id=member.clerk_user_id,
            details=f"role={role}",
        )
        db.commit()
        db.refresh(member)

        return PlatformAdminMemberResponse(
            id=member.id,
            clerk_user_id=member.clerk_user_id,
            email=platform_admin_user_email(
                db,
                member.clerk_user_id,
            ),
            role=member.role,
            created_at=(
                member.created_at.isoformat()
                if member.created_at
                else None
            ),
        )
    finally:
        db.close()


@router.delete(
    "/organizations/{organization_id}/members/{member_id}",
)
async def remove_platform_admin_member(
    organization_id: int,
    member_id: int,
    request: Request,
):
    auth_context = require_platform_admin(request)
    db = SessionLocal()

    try:
        organization = (
            db.query(Organization)
            .filter(Organization.id == organization_id)
            .first()
        )
        if not organization:
            raise HTTPException(
                status_code=404,
                detail="Organization not found",
            )

        member = (
            db.query(OrganizationMember)
            .filter(
                OrganizationMember.id == member_id,
                OrganizationMember.organization_id == organization.id,
            )
            .first()
        )
        if not member:
            raise HTTPException(
                status_code=404,
                detail="Organization member not found",
            )
        if member.clerk_user_id == organization.owner_user_id:
            raise HTTPException(
                status_code=400,
                detail="The workspace owner cannot be removed",
            )

        record_platform_admin_audit(
            db,
            admin_user_id=auth_context.user_id,
            action="member_removed",
            organization_id=organization.id,
            target_user_id=member.clerk_user_id,
        )
        db.delete(member)
        db.commit()
        return {"removed": True}
    finally:
        db.close()
