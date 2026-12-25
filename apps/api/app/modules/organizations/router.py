import json
import math
import re
from datetime import timedelta
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request

from app.db.database import SessionLocal
from app.application_context import get_application, identity_provider
from app.modules.applications import bind_workspace_application, workspace_belongs_to_application
from app.db.models import (
    AppUser,
    AuthIdentity,
    Organization,
    OrganizationInvite,
    OrganizationMember,
    UserPreference,
    WorkspaceSubscription,
    utc_now,
)
from app.modules.auth_context import (
    clean_auth_value,
    get_auth_context,
    get_auth_jwks_url,
)
from app.modules.identity.clerk import get_verified_clerk_primary_email
from app.modules.hosted_subdomains.context import current_portal, portal_for_workspace
from app.modules.organizations.email_association import find_detached_client_for_email, require_unassigned_workspace_email, WORKSPACE_EMAIL_CONFLICT
from app.modules.organizations.invitations import send_invitation_email
from app.modules.organizations.ownership import (
    client_owner_member, has_accepted_owner, independent_client, is_workspace_owner,
    managed_client_filter, managing_agency_workspace_id,
)
from app.modules.organizations.directory import DirectoryContact, directory_contacts, directory_role, workspace_directory
from app.modules.billing.service import (
    BillingProviderUnavailable,
    FREE_PLAN,
    PROFESSIONAL_PLAN,
    PUBLIC_BILLING_PLANS,
    plan_available,
    TRIAL_PERIOD_DAYS,
    get_billing_plan_definition,
    get_client_workspace_limit,
    is_agency_plan,
    normalize_billing_plan,
    get_billing_config,
    add_deferred_client_workspace_capacity,
)
from app.modules.billing.lifecycle import (
    build_subscription_access_state,
)
from app.modules.identity.service import (
    lock_user_email,
    resolve_user_reference,
)
from app.modules.datasets.services.joins import (
    JOIN_RESULT_VERSION,
)
from app.modules.platform_admin import delete_workspace_records

from app.modules.organizations.schemas import (
    AgencyClientRosterResponse,
    OrganizationCreate,
    ClientWorkspaceCreate,
    ExistingClientInvitationResponse,
    ClientWorkspaceStatusUpdate,
    ClientWorkspaceDeleteResponse,
    OrganizationInviteCreate,
    OrganizationInviteResponse,
    OrganizationMemberCreate,
    OrganizationMemberResponse,
    OrganizationMemberRoleUpdate,
    OrganizationWorkspaceResponse,
    RegionalSettings,
    OrganizationResponse,
    AgencyOwnerAccessUpdate,
    OrganizationUpdate,
    DashboardPreferenceUpdate,
    DashboardPreferenceResponse,
    DatasetPreferenceUpdate,
    DatasetPreferenceResponse,
)
from app.modules.organizations.agency_accounts import router as agency_accounts_router, send_existing_client_invitation
from app.modules.workspace_lifecycle import workspace_is_paused

router = APIRouter()
router.include_router(agency_accounts_router)
MAX_DASHBOARD_TITLE_LENGTH = 120
MAX_DASHBOARD_SUBTITLE_LENGTH = 220
MAX_DASHBOARD_CHART_TITLE_LENGTH = 80
ONBOARDING_BUSINESS_TYPES = {"business", "agency"}
ONBOARDING_COUNTRIES = {
    "Australia",
    "Canada",
    "New Zealand",
    "United Kingdom",
    "United States",
    "Other",
}
ONBOARDING_INDUSTRIES = {
    "Agriculture",
    "Construction",
    "Education",
    "Financial services",
    "Healthcare",
    "Hospitality",
    "Manufacturing",
    "Marketing and advertising",
    "Nonprofit",
    "Professional services",
    "Real estate",
    "Retail and ecommerce",
    "Technology",
    "Other",
}
ONBOARDING_COMPANY_SIZES = {"1-10", "11-50", "51-250", "251-1000", "1000+"}
ONBOARDING_AGENCY_CLIENT_COUNTS = {"1-5", "6-10", "11-25", "26-50", "50+"}
ONBOARDING_ROLES = {
    "Business owner or founder",
    "Agency owner or lead",
    "Finance",
    "Marketing",
    "Operations",
    "Analyst",
    "Other",
}
ONBOARDING_GOALS = {
    "Understand business performance",
    "Automate reporting",
    "Find growth opportunities",
    "Improve operational decisions",
    "Monitor outcomes and accountability",
    "Other",
}
DEFAULT_SELECTED_DASHBOARD = "general-business"
VALID_SELECTED_DASHBOARDS = {
    DEFAULT_SELECTED_DASHBOARD,
    "marketing-performance",
    "sales-performance",
    "decision-performance",
    "retail-performance",
    "restaurant-performance",
    "hotels-hospitality-performance",
    "professional-services",
    "healthcare-practice",
    "real-estate",
    "nonprofit-performance",
    "construction-performance",
    "law-firm-performance",
    "auto-repair-shop-performance",
}
DATASET_METRIC_MAPPING_DASHBOARDS = VALID_SELECTED_DASHBOARDS - {
    DEFAULT_SELECTED_DASHBOARD,
    "decision-performance",
}
DASHBOARD_CHART_TITLE_KEYS = {
    "trend",
    "mix",
    "operations",
    "outcome",
}


def find_user_preference(
    db,
    user_id: str,
    workspace_id: str,
):
    preference = find_exact_user_preference(
        db,
        user_id,
        workspace_id,
    )

    if preference:
        return preference

    return (
        db.query(UserPreference)
        .filter(
            UserPreference.clerk_user_id == user_id,
            UserPreference.workspace_id.is_(None),
        )
        .first()
    )


def find_exact_user_preference(
    db,
    user_id: str,
    workspace_id: str,
):
    if workspace_id:
        return (
            db.query(UserPreference)
            .filter(
                UserPreference.clerk_user_id == user_id,
                UserPreference.workspace_id == workspace_id,
            )
            .first()
        )

    return (
        db.query(UserPreference)
        .filter(
            UserPreference.clerk_user_id == user_id,
            UserPreference.workspace_id.is_(None),
        )
        .first()
    )


def parse_preference_json_object(
    value: str | None,
):
    if not value:
        return None

    if isinstance(
        value,
        dict,
    ):
        return value

    if not isinstance(
        value,
        str,
    ):
        return None

    try:
        parsed_value = json.loads(
            value
        )
    except json.JSONDecodeError:
        return None

    if isinstance(
        parsed_value,
        dict,
    ):
        return parsed_value

    return None


def clean_optional_selected_metric(
    value: str | None,
) -> str | None:
    if value is None:
        return None

    if not isinstance(
        value,
        str,
    ):
        return None

    clean_value = value.strip()

    return clean_value or None


def clean_preference_dataset_id(
    dataset_id: int,
) -> int:
    if (
        isinstance(
            dataset_id,
            bool,
        )
        or not isinstance(
            dataset_id,
            int,
        )
        or dataset_id <= 0
    ):
        raise HTTPException(
            status_code=400,
            detail="Dataset id must be a positive integer",
        )

    return dataset_id


def clean_dashboard_dataset_ids(
    dashboard_dataset_ids: dict[str, int] | None,
):
    if dashboard_dataset_ids is None:
        return None

    clean_ids = {}

    for dashboard_key, dataset_id in dashboard_dataset_ids.items():
        if dashboard_key not in VALID_SELECTED_DASHBOARDS:
            continue

        try:
            clean_ids[dashboard_key] = clean_preference_dataset_id(
                dataset_id
            )
        except HTTPException:
            continue

    return clean_ids or None


def clean_preference_dataset_key(
    dataset_key: str,
) -> str | None:
    try:
        dataset_id = int(
            str(dataset_key).strip()
        )
    except (
        TypeError,
        ValueError,
    ):
        return None

    if dataset_id <= 0:
        return None

    return str(dataset_id)


def is_dashboard_start_date(
    value: str,
) -> bool:
    return re.fullmatch(
        r"\d{4}-\d{2}-\d{2}",
        value,
    ) is not None


def clean_metric_targets(
    metric_targets: dict[str, dict[str, float]] | None,
):
    if metric_targets is None:
        return None

    clean_targets = {}

    for dataset_key, targets in metric_targets.items():
        clean_dataset_key = clean_preference_dataset_key(
            dataset_key
        )

        if not clean_dataset_key or not isinstance(
            targets,
            dict,
        ):
            continue

        clean_dataset_targets = {}

        for metric, value in targets.items():
            clean_metric = str(metric).strip()

            if not clean_metric:
                continue

            try:
                numeric_value = float(value)
            except (
                TypeError,
                ValueError,
                OverflowError,
            ):
                continue

            if math.isfinite(numeric_value):
                clean_dataset_targets[clean_metric] = numeric_value

        clean_targets[clean_dataset_key] = clean_dataset_targets

    return clean_targets or None


def clean_dashboard_preferences(
    dashboard_preferences: dict[str, dict] | None,
):
    if dashboard_preferences is None:
        return None

    clean_preferences = {}

    for dataset_key, preference in dashboard_preferences.items():
        clean_dataset_key = clean_preference_dataset_key(
            dataset_key
        )

        if not clean_dataset_key or not isinstance(
            preference,
            dict,
        ):
            continue

        clean_preference = {}
        if "dimensionFilter" in preference:
            from app.modules.datasets.services.dimension_filters import DimensionFilter
            from pydantic import ValidationError
            value = preference["dimensionFilter"]
            if value is None:
                clean_preference["dimensionFilter"] = None
            else:
                try:
                    clean_preference["dimensionFilter"] = DimensionFilter.model_validate(value).model_dump()
                except ValidationError as error:
                    raise HTTPException(422, "The saved dashboard dimension filter is invalid.") from error
        if "groupComparison" in preference:
            from app.modules.datasets.services.dashboard_groups import DashboardGroupPreference
            from pydantic import ValidationError

            comparison = preference["groupComparison"]
            try:
                clean_preference["groupComparison"] = (
                    None if comparison is None else DashboardGroupPreference.model_validate(comparison).model_dump()
                )
            except ValidationError as error:
                raise HTTPException(422, "The saved dashboard group comparison is invalid.") from error
        title = clean_dashboard_preference_text(
            preference.get("title"),
            MAX_DASHBOARD_TITLE_LENGTH,
        )
        subtitle = clean_dashboard_preference_text(
            preference.get("subtitle"),
            MAX_DASHBOARD_SUBTITLE_LENGTH,
        )

        if title:
            clean_preference["title"] = title

        if subtitle:
            clean_preference["subtitle"] = subtitle

        selected_metrics = preference.get(
            "selectedMetrics"
        )

        if isinstance(selected_metrics, list):
            clean_metrics = list(
                dict.fromkeys(
                    metric.strip()
                    for metric in selected_metrics
                    if isinstance(metric, str)
                    and metric.strip()
                )
            )

            if clean_metrics:
                clean_preference["selectedMetrics"] = clean_metrics

        if "targetMetric" in preference:
            target_metric = clean_optional_selected_metric(preference["targetMetric"])
            clean_preference["targetMetric"] = target_metric if target_metric and len(target_metric) <= 200 else None

        controlled_fields = {
            "aggregation": {
                "daily",
                "weekly",
                "quarterly",
                "monthly",
            },
            "aggregationType": {
                "sum",
                "avg",
                "min",
                "max",
                "count",
            },
            "chartType": {
                "line",
                "bar",
                "area",
            },
            "scaleMode": {
                "actual",
                "indexed",
            },
            "periodFilter": {
                "1m",
                "1q",
                "6m",
                "1y",
                "2y",
                "3y",
                "5y",
                "all",
            },
            "dashboardTemplate": {
                "executive",
                "performance",
                "comparison",
            },
        }

        for key, allowed_values in controlled_fields.items():
            value = preference.get(key)

            if (
                isinstance(value, str)
                and value.strip() in allowed_values
            ):
                clean_preference[key] = value.strip()

        start_date = preference.get("startDate")

        if isinstance(start_date, str):
            clean_start_date = start_date.strip()

            if is_dashboard_start_date(
                clean_start_date
            ):
                clean_preference["startDate"] = clean_start_date

        end_date = preference.get("endDate")
        if isinstance(end_date, str) and is_dashboard_start_date(end_date.strip()):
            clean_preference["endDate"] = end_date.strip()

        metric_mappings = preference.get(
            "metricMappings"
        )

        if isinstance(metric_mappings, dict):
            clean_mappings = {}

            for dashboard_key, mapping in metric_mappings.items():
                if not isinstance(dashboard_key, str) or not isinstance(
                    mapping,
                    dict,
                ):
                    continue

                clean_dashboard_key = dashboard_key.strip()

                if (
                    clean_dashboard_key
                    not in DATASET_METRIC_MAPPING_DASHBOARDS
                    and clean_dashboard_key != DEFAULT_SELECTED_DASHBOARD
                ):
                    continue

                clean_mapping = clean_dashboard_metric_mapping(
                    mapping
                )
                if clean_dashboard_key == DEFAULT_SELECTED_DASHBOARD:
                    clean_mapping = {"date": clean_mapping["date"]} if clean_mapping.get("date") else {}

                if clean_mapping:
                    clean_mappings[clean_dashboard_key] = clean_mapping

            if clean_mappings:
                clean_preference["metricMappings"] = clean_mappings

        chart_titles = preference.get(
            "chartTitles"
        )

        if isinstance(chart_titles, dict):
            clean_chart_titles = {}

            for dashboard_key, titles in chart_titles.items():
                if not isinstance(dashboard_key, str) or not isinstance(
                    titles,
                    dict,
                ):
                    continue

                clean_dashboard_key = dashboard_key.strip()

                if (
                    clean_dashboard_key not in VALID_SELECTED_DASHBOARDS
                    or clean_dashboard_key == DEFAULT_SELECTED_DASHBOARD
                ):
                    continue

                clean_titles = {}

                for title_key in DASHBOARD_CHART_TITLE_KEYS:
                    clean_title = clean_dashboard_preference_text(
                        titles.get(title_key),
                        MAX_DASHBOARD_CHART_TITLE_LENGTH,
                    )

                    if clean_title:
                        clean_titles[title_key] = clean_title

                if clean_titles:
                    clean_chart_titles[clean_dashboard_key] = clean_titles

            if clean_chart_titles:
                clean_preference["chartTitles"] = clean_chart_titles

        joined_dataset_result = preference.get(
            "joinedDatasetResult"
        )
        if (
            isinstance(joined_dataset_result, dict)
            and joined_dataset_result.get("join_version")
            == JOIN_RESULT_VERSION
            and isinstance(
                joined_dataset_result.get("primary_dataset_id"),
                int,
            )
            and isinstance(
                joined_dataset_result.get("dataset_ids"),
                list,
            )
            and isinstance(
                joined_dataset_result.get("datasets"),
                list,
            )
            and isinstance(
                joined_dataset_result.get("rows"),
                list,
            )
        ):
            clean_preference[
                "joinedDatasetResult"
            ] = joined_dataset_result

        clean_preferences[clean_dataset_key] = clean_preference

    return clean_preferences or None


def clean_dashboard_views(
    dashboard_views: dict[str, dict[str, dict]] | None,
):
    if dashboard_views is None:
        return None

    clean_views = {}

    for dataset_key, dashboard_preferences in dashboard_views.items():
        clean_dataset_key = clean_preference_dataset_key(
            dataset_key
        )

        if not clean_dataset_key or not isinstance(
            dashboard_preferences,
            dict,
        ):
            continue

        clean_dataset_views = {}

        for dashboard_key, preference in dashboard_preferences.items():
            if (
                dashboard_key not in VALID_SELECTED_DASHBOARDS
                or not isinstance(preference, dict)
            ):
                continue

            clean_preference = clean_dashboard_preferences(
                {
                    clean_dataset_key: preference,
                }
            )

            if clean_preference:
                clean_dataset_views[dashboard_key] = clean_preference[
                    clean_dataset_key
                ]

        if clean_dataset_views:
            clean_views[clean_dataset_key] = clean_dataset_views

    return clean_views or None


def clean_dashboard_metric_mapping(
    mapping: dict,
):
    clean_mapping = {}

    for key in (
        "primary",
        "secondary",
        "operationsValue",
        "category",
        "stage",
        "date",
    ):
        value = mapping.get(key)

        if isinstance(value, str) and value.strip():
            clean_mapping[key] = value.strip()[:120]

    return clean_mapping


def clean_dashboard_preference_text(
    value,
    max_length: int,
):
    if not isinstance(value, str):
        return None

    clean_value = re.sub(
        r"\s+",
        " ",
        value,
    ).strip()

    if not clean_value:
        return None

    return clean_value[:max_length]


def serialize_user_preference(
    preference: UserPreference | None,
):
    dashboard_preferences = clean_dashboard_preferences(
        parse_preference_json_object(
            preference.dashboard_preferences
            if preference
            else None
        )
    )

    return {
        "selected_dataset_id": (
            preference.selected_dataset_id
            if preference
            else None
        ),
        "selected_metric": (
            clean_optional_selected_metric(
                preference.selected_metric
            )
            if preference
            else None
        ),
        "metric_targets": parse_preference_json_object(
            preference.metric_targets
            if preference
            else None
        ),
        "dashboard_preferences": dashboard_preferences,
        "dashboard_dataset_ids": clean_dashboard_dataset_ids(
            parse_preference_json_object(
                getattr(
                    preference,
                    "dashboard_dataset_ids",
                    None,
                )
                if preference
                else None
            )
        ),
        "dashboard_views": clean_dashboard_views(
            parse_preference_json_object(
                getattr(
                    preference,
                    "dashboard_views",
                    None,
                )
                if preference
                else None
            )
        ),
    }


def clean_selected_dashboard(
    selected_dashboard: str | None,
):
    clean_value = str(
        selected_dashboard or ""
    ).strip()

    if clean_value not in VALID_SELECTED_DASHBOARDS:
        raise HTTPException(
            status_code=400,
            detail="Invalid dashboard selection",
        )

    return clean_value


def serialize_dashboard_preference(
    preference: UserPreference | None,
):
    selected_dashboard = (
        preference.selected_dashboard
        if preference
        else None
    )

    if selected_dashboard in VALID_SELECTED_DASHBOARDS:
        return {
            "selected_dashboard": selected_dashboard,
        }

    return {
        "selected_dashboard": DEFAULT_SELECTED_DASHBOARD,
    }


def clean_organization_name(
    name: str,
) -> str:
    if not isinstance(
        name,
        str,
    ):
        raise HTTPException(
            status_code=400,
            detail="Organization name must be text",
        )

    clean_name = name.strip()

    if not clean_name:
        raise HTTPException(
            status_code=400,
            detail="Organization name is required",
        )

    return clean_name


def clean_required_onboarding_value(
    value,
    field_label: str,
    allowed_values: set[str] | None = None,
    lowercase: bool = False,
):
    clean_value = clean_optional_organization_text(
        value,
        field_label,
        120,
    )
    if clean_value is None:
        raise HTTPException(
            status_code=400,
            detail=f"{field_label} is required",
        )

    normalized_value = clean_value.lower() if lowercase else clean_value
    if allowed_values and normalized_value not in allowed_values:
        raise HTTPException(
            status_code=400,
            detail=f"Choose a valid {field_label.lower()}",
        )

    return normalized_value


def clean_optional_organization_text(
    value,
    field_label: str,
    max_length: int,
):
    if value is None:
        return None

    if not isinstance(
        value,
        str,
    ):
        raise HTTPException(
            status_code=400,
            detail=f"{field_label} must be text",
        )

    clean_value = value.strip()

    if not clean_value:
        return None

    if len(clean_value) > max_length:
        raise HTTPException(
            status_code=400,
            detail=f"{field_label} is too long",
        )

    return clean_value


MAX_BRAND_LOGO_UPLOAD_BYTES = 1_048_576
MAX_BRAND_LOGO_URL_LENGTH = (
    ((MAX_BRAND_LOGO_UPLOAD_BYTES + 2) // 3) * 4
    + len("data:image/svg+xml;base64,")
)


def clean_optional_logo_url(
    value,
):
    supported_inline_logo_prefixes = (
        "data:image/png;base64,",
        "data:image/jpeg;base64,",
        "data:image/jpg;base64,",
        "data:image/webp;base64,",
        "data:image/gif;base64,",
        "data:image/svg+xml;base64,",
    )
    clean_value = clean_optional_organization_text(
        value,
        "Logo URL",
        MAX_BRAND_LOGO_URL_LENGTH,
    )

    if clean_value is None:
        return None

    clean_value_lower = clean_value.lower()

    if not (
        clean_value.startswith("https://")
        or clean_value.startswith("http://")
        or any(
            clean_value_lower.startswith(prefix)
            for prefix in supported_inline_logo_prefixes
        )
    ):
        raise HTTPException(
            status_code=400,
            detail="Logo must be an HTTP(S) image URL or a supported uploaded image.",
        )

    return clean_value


def clean_optional_brand_color(
    value,
    field_label: str,
):
    clean_value = clean_optional_organization_text(
        value,
        field_label,
        7,
    )

    if clean_value is None:
        return None

    if not re.fullmatch(
        r"#[0-9a-fA-F]{6}",
        clean_value,
    ):
        raise HTTPException(
            status_code=400,
            detail=f"{field_label} must be a hex color like #2563EB",
        )

    return clean_value.upper()


def apply_organization_branding(
    organization: Organization,
    payload,
):
    organization.logo_url = clean_optional_logo_url(
        payload.logo_url,
    )
    organization.primary_color = clean_optional_brand_color(
        payload.primary_color,
        "Primary color",
    )
    organization.accent_color = clean_optional_brand_color(
        payload.accent_color,
        "Accent color",
    )
    organization.report_display_name = clean_optional_organization_text(
        payload.report_display_name,
        "Report display name",
        120,
    )


def sync_client_workspace_branding(
    db,
    agency_user_id: str,
    agency_organization: Organization,
):
    client_workspaces = (
        db.query(Organization)
        .filter(
            managed_client_filter(agency_user_id)
        )
        .all()
    )

    for client_workspace in client_workspaces:
        client_workspace.logo_url = agency_organization.logo_url
        client_workspace.primary_color = agency_organization.primary_color
        client_workspace.accent_color = agency_organization.accent_color
        client_workspace.report_display_name = (
            agency_organization.report_display_name
        )


def build_organization_response(
    organization: Organization,
    db,
):
    response = {
        "id": organization.id,
        "name": organization.name,
        "owner_user_id": organization.owner_user_id,
        "logo_url": organization.logo_url,
        "primary_color": organization.primary_color,
        "accent_color": organization.accent_color,
        "report_display_name": organization.report_display_name,
        "business_type": organization.business_type,
        "country": organization.country,
        "industry": organization.industry,
        "company_size": organization.company_size,
        "agency_client_count": organization.agency_client_count,
        "role": organization.role,
        "primary_goal": organization.primary_goal,
        "agency_owner_access_enabled": bool(
            organization.agency_owner_access_enabled
        ),
        "is_managed_client": bool(managing_agency_workspace_id(organization)),
        "agency_removed": independent_client(organization),
        "independent_trial_started": organization.independent_trial_started_at is not None,
    }
    if get_application().is_default and not managing_agency_workspace_id(organization) and not independent_client(organization):
        portal = portal_for_workspace(db, organization.owner_user_id)
        if portal:
            response["hosted_portal_logo_url"] = portal.branding["logo_url"]
            response["hosted_portal_colors"] = {
                key: portal.branding[key]
                for key in ("primary_color", "accent_color", "background_color")
            }
    return response


def ensure_owner_membership(
    db,
    organization: Organization,
    user_id: str,
):
    existing_member = (
        db.query(OrganizationMember)
        .filter(
            OrganizationMember.organization_id == organization.id,
            OrganizationMember.clerk_user_id == user_id,
        )
        .first()
    )

    if existing_member:
        if existing_member.role != "owner":
            existing_member.role = "owner"

        return existing_member

    member = OrganizationMember(
        organization_id=organization.id,
        clerk_user_id=user_id,
        role="owner",
    )

    db.add(member)

    return member


def organization_user_email(db, user_id: str):
    user = (
        db.query(AppUser)
        .filter(AppUser.id == user_id)
        .first()
    )
    email = user.email if user else None

    if not email:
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
        email = identity.email if identity else None
    return email


def managed_client_owner_details(db, organization):
    owner = client_owner_member(db, organization) if ":client:" in organization.owner_user_id else None
    owner_id = owner.clerk_user_id if owner else organization.owner_user_id if ":client:" not in organization.owner_user_id else None
    accepted = bool(owner_id or organization.client_owner_accepted_at)
    email = organization_user_email(db, owner_id) if owner_id else None
    if not accepted:
        email = db.query(OrganizationInvite.email).filter(
            OrganizationInvite.organization_id == organization.id,
            OrganizationInvite.status == "pending",
            OrganizationInvite.role.in_({"client", "client_owner"}),
        ).order_by(OrganizationInvite.id).limit(1).scalar()
    return {"client_owner_accepted": accepted, "client_owner_contact_email": email}


def serialize_organization_member(db, member: OrganizationMember):
    email = organization_user_email(db, member.clerk_user_id)
    role = member.role
    if role == "client_user" and independent_client(db.get(Organization, member.organization_id)):
        role = "member"
    return {
        "id": member.id,
        "organization_id": member.organization_id,
        "clerk_user_id": member.clerk_user_id,
        "role": role,
        "email": email,
    }


def build_client_workspace_owner_id(
    agency_user_id: str,
) -> str:
    # Existing workspace-scoped records use owner_user_id as their legacy key.
    # Keep that contract while giving each agency client workspace a unique key.
    return f"{agency_user_id}:client:{uuid4().hex}"


def claim_pending_invites(
    db,
    user_id: str,
    user_email: str | None,
    *,
    email_verified: bool = False,
):
    clean_email = str(user_email or "").strip().lower()
    if not clean_email or not email_verified:
        return 0

    pending = db.query(OrganizationInvite).filter(
        OrganizationInvite.email == clean_email,
        OrganizationInvite.status == "pending",
    )
    # Lock workspaces before invitation rows, in the same order as writes.
    # An acceptance moves the occupied slot from invites to members.
    organizations_by_id = {
        organization.id: organization
        for organization in db.query(Organization).filter(
            Organization.id.in_(pending.with_entities(OrganizationInvite.organization_id).statement)
        ).order_by(Organization.id).with_for_update().all()
    }
    if not organizations_by_id:
        return 0

    pending_invites = pending.filter(OrganizationInvite.organization_id.in_(organizations_by_id)).with_for_update().all()
    claimed_count = 0
    existing_members_by_organization = {
        member.organization_id: member
        for member in db.query(OrganizationMember).filter(
            OrganizationMember.organization_id.in_(organizations_by_id),
            OrganizationMember.clerk_user_id == user_id,
        ).all()
    }

    for invite in pending_invites:
        organization = organizations_by_id.get(
            invite.organization_id
        )
        if organization is None or not workspace_belongs_to_application(db, organization.owner_user_id):
            continue
        # A detached workspace may still have its old pause flag after a direct
        # subscription becomes active. Use current access, as workspace discovery does.
        paused = workspace_is_paused(db, organization.owner_user_id) if independent_client(organization) else organization.is_paused
        if paused:
            continue
        invite_role = canonical_client_workspace_role(
            organization,
            invite.role,
        )
        managed = is_client_workspace(organization)
        if managed:
            owner_accepted = has_accepted_owner(db, organization)
            if invite_role == "client_owner":
                if owner_accepted:
                    continue
                # Only the new owner may decide who else can access this workspace.
                organization.agency_owner_access_enabled = False
                db.query(OrganizationInvite).filter(
                    OrganizationInvite.organization_id == organization.id,
                    OrganizationInvite.id != invite.id,
                    OrganizationInvite.status == "pending",
                ).update({"status": "revoked"}, synchronize_session="fetch")
                db.query(OrganizationMember).filter(
                    OrganizationMember.organization_id == organization.id,
                    OrganizationMember.clerk_user_id != user_id,
                ).delete()
            elif invite_role != "client_user" or not owner_accepted:
                continue
            elif client_invite_predates_owner(organization, invite):
                continue
        existing_member = existing_members_by_organization.get(
            invite.organization_id
        )
        if not existing_member:
            if invite_role == "client_user" and managed and db.query(OrganizationMember.id).filter(
                OrganizationMember.organization_id == organization.id,
                OrganizationMember.role.in_({"member", "client_user"}),
            ).first():
                continue
            existing_members_by_organization[invite.organization_id] = (
                OrganizationMember(
                    organization_id=invite.organization_id,
                    clerk_user_id=user_id,
                    role=invite_role,
                )
            )
            db.add(
                existing_members_by_organization[invite.organization_id]
            )
        elif managed and invite_role == "client_owner":
            existing_member.role = invite_role

        invite.status = "accepted"
        if organization and invite_role in {"client", "client_owner"}:
            organization.client_owner_accepted_at = organization.client_owner_accepted_at or utc_now()
        claimed_count += 1

    return claimed_count


def is_client_workspace(organization: Organization) -> bool:
    return bool(managing_agency_workspace_id(organization))


def client_invite_predates_owner(organization: Organization, invite: OrganizationInvite) -> bool:
    accepted_at = organization.client_owner_accepted_at
    return bool(accepted_at and (not invite.created_at or invite.created_at < accepted_at))


def canonical_client_workspace_role(
    organization: Organization | None,
    role: str,
) -> str:
    if organization is not None and is_client_workspace(organization):
        if role == "client":
            return "client_owner"
        if role == "member":
            return "client_user"
    return role


def validate_client_workspace_role_capacity(
    db,
    organization: Organization,
    role: str,
    *,
    exclude_invite_id: int | None = None,
):
    if not is_client_workspace(organization):
        return

    canonical_role = canonical_client_workspace_role(
        organization,
        role,
    )
    if canonical_role not in {"client_owner", "client_user"}:
        return

    member_query = db.query(OrganizationMember).filter(
        OrganizationMember.organization_id == organization.id,
    )
    member_roles = [
        canonical_client_workspace_role(organization, member.role)
        for member in member_query.all()
    ]

    invite_query = db.query(OrganizationInvite).filter(
        OrganizationInvite.organization_id == organization.id,
        OrganizationInvite.status == "pending",
    )
    if exclude_invite_id is not None:
        invite_query = invite_query.filter(
            OrganizationInvite.id != exclude_invite_id,
        )

    invite_roles = [
        canonical_client_workspace_role(organization, invite.role)
        for invite in invite_query.all()
    ]

    if canonical_role == "client_owner" and (
        has_accepted_owner(db, organization) or
        "client_owner" in member_roles or
        "client_owner" in invite_roles
    ):
        raise HTTPException(
            status_code=409,
            detail="A client workspace can have only one client owner",
        )

    if canonical_role == "client_user" and (
        "client_user" in member_roles or
        "client_user" in invite_roles
    ):
        raise HTTPException(
            status_code=409,
            detail="A client workspace can have only one client user. Revoke the pending invitation or remove the current collaborator first.",
        )


def get_owned_organization_or_404(
    db,
    user_id: str,
):
    organization = (
        db.query(Organization)
        .filter(
            Organization.owner_user_id == user_id
        )
        .first()
    )

    if not organization:
        raise HTTPException(
            status_code=404,
            detail="Organization not found",
        )

    return organization


def get_managed_organization_or_404(
    db,
    auth_context,
    *,
    lock: bool = False,
):
    if auth_context.workspace_role not in {"owner", "client_owner", "client"}:
        raise HTTPException(
            status_code=403,
            detail="Only workspace owners can manage workspace members",
        )

    query = db.query(Organization).filter(
        Organization.owner_user_id == auth_context.workspace_id,
    )
    organization = (query.with_for_update() if lock else query).first()

    if not organization:
        raise HTTPException(
            status_code=404,
            detail="Workspace not found",
        )

    if is_workspace_owner(db, organization, auth_context.user_id):
        return organization
    if is_client_workspace(organization):
        agency_owner_id = managing_agency_workspace_id(organization)
        authenticated_owner_ids = {
            clean_auth_value(auth_context.user_id),
            clean_auth_value(auth_context.external_user_id),
        }
        if agency_owner_id not in authenticated_owner_ids:
            raise HTTPException(
                status_code=403,
                detail="Only the agency workspace owner can manage client members",
            )
        if has_accepted_owner(db, organization):
            raise HTTPException(403, "The client has accepted ownership. Only the client owner can manage this workspace.")
    elif organization.owner_user_id != auth_context.user_id:
        raise HTTPException(403, "Only the workspace owner can manage workspace members")

    return organization


def clean_member_user_id(
    user_id: str,
) -> str:
    if not isinstance(
        user_id,
        str,
    ):
        raise HTTPException(
            status_code=400,
            detail="Member user id must be text",
        )

    clean_user_id = user_id.strip()

    if not clean_user_id:
        raise HTTPException(
            status_code=400,
            detail="Member user id is required",
        )

    return clean_user_id


def clean_invite_email(
    email: str,
) -> str:
    if not isinstance(
        email,
        str,
    ):
        raise HTTPException(
            status_code=400,
            detail="Invite email must be text",
        )

    clean_email = email.strip().lower()

    if not clean_email:
        raise HTTPException(
            status_code=400,
            detail="Invite email is required",
        )

    if not re.fullmatch(
        r"[^@\s]+@[^@\s]+\.[^@\s]+",
        clean_email,
    ):
        raise HTTPException(
            status_code=400,
            detail="Invite email must be a valid email address",
        )

    return clean_email


def clean_member_role(
    role: str,
) -> str:
    if not isinstance(
        role,
        str,
    ):
        raise HTTPException(
            status_code=400,
            detail="Invalid member role",
        )

    clean_role = role.strip().lower()
    allowed_roles = {
        "member",
        "client",
        "client_owner",
        "client_user",
        "owner",
    }

    if clean_role not in allowed_roles:
        raise HTTPException(
            status_code=400,
            detail="Invalid member role",
        )

    return clean_role


# =========================
# Organization Routes
# =========================


@router.get(
    "/workspaces",
    response_model=list[OrganizationWorkspaceResponse],
)
def get_accessible_workspaces(
    request: Request,
    include_managed_client_workspaces: bool = False,
    include_portal_origins: bool = False,
):
    auth_context = get_auth_context(
        request,
    )
    user_id = auth_context.user_id
    current_external_user_id = (
        auth_context.external_user_id or user_id
    )

    db = SessionLocal()

    try:
        include_hosted_routes = include_portal_origins and get_application().is_default and current_portal() is None
        portal_origins: dict[str, str | None] = {}

        def login_portal_origin(organization: Organization) -> str | None:
            if not include_hosted_routes or independent_client(organization):
                return None
            agency_id = managing_agency_workspace_id(organization) or organization.owner_user_id
            if agency_id not in portal_origins:
                portal = portal_for_workspace(db, agency_id)
                portal_origins[agency_id] = portal.origin if portal else None
            return portal_origins[agency_id]

        invite_email = auth_context.email if auth_context.email_verified else None
        if not invite_email and auth_context.auth_provider == "clerk" and auth_context.external_user_id and get_auth_jwks_url():
            # The browser address is only a lookup hint, never proof of ownership.
            # Avoid a provider call on every read when no matching invitation exists.
            hint = str(request.headers.get("X-User-Email") or "").strip().lower()
            pending = db.query(OrganizationInvite.id).filter_by(email=hint, status="pending").first() if hint else None
            if pending:
                invite_email = get_verified_clerk_primary_email(auth_context.external_user_id)
                if not invite_email:
                    raise HTTPException(403, "Verify your sign-in email address before accepting the workspace invitation.")
        claimed_invite_count = claim_pending_invites(
            db,
            user_id,
            invite_email,
            email_verified=bool(invite_email),
        )
        if claimed_invite_count:
            user = db.get(AppUser, user_id)
            if user and not user.email:
                user.email = invite_email
            if auth_context.external_user_id:
                db.query(AuthIdentity).filter_by(
                    user_id=user_id, provider=identity_provider(auth_context.auth_provider), subject=auth_context.external_user_id,
                ).update({"email": invite_email}, synchronize_session=False)
            db.commit()

        memberships = (
            db.query(
                Organization,
                OrganizationMember,
            )
            .join(
                OrganizationMember,
                OrganizationMember.organization_id == Organization.id,
            )
            .filter(
                OrganizationMember.clerk_user_id == user_id,
            )
            .order_by(
                Organization.name.asc(),
                Organization.id.asc(),
            )
            .all()
        )

        workspaces_by_owner: dict[str, OrganizationWorkspaceResponse] = {}

        owned_organizations = (
            db.query(Organization)
            .filter(
                Organization.owner_user_id == user_id,
            )
            .order_by(
                Organization.name.asc(),
                Organization.id.asc(),
            )
            .all()
        )

        for organization in owned_organizations:
            if not workspace_belongs_to_application(db, organization.owner_user_id):
                continue
            workspaces_by_owner[current_external_user_id] = (
                OrganizationWorkspaceResponse(
                    id=organization.id,
                    name=organization.name,
                    owner_user_id=current_external_user_id,
                    country=organization.country,
                    workspace_timezone=organization.workspace_timezone,
                    default_currency=organization.default_currency,
                    role="owner",
                    portal_origin=login_portal_origin(organization),
                    logo_url=organization.logo_url,
                    primary_color=organization.primary_color,
                    accent_color=organization.accent_color,
                    report_display_name=organization.report_display_name,
                    agency_owner_access_enabled=bool(
                        organization.agency_owner_access_enabled
                    ),
                    is_paused=workspace_is_paused(db, organization.owner_user_id),
                    is_managed_client=bool(managing_agency_workspace_id(organization)),
                    agency_removed=independent_client(organization),
                    client_owner_accepted=has_accepted_owner(db, organization),
                    independent_trial_started=organization.independent_trial_started_at is not None,
                )
            )

        for organization, membership in memberships:
            if not workspace_belongs_to_application(db, organization.owner_user_id):
                continue
            if managing_agency_workspace_id(organization) == user_id or (
                is_client_workspace(organization) and not has_accepted_owner(db, organization)
            ):
                continue

            owner_reference = (
                current_external_user_id
                if organization.owner_user_id == user_id
                else organization.owner_user_id
            )
            role = (
                "owner"
                if organization.owner_user_id == user_id
                else (
                    "member"
                    if (
                        membership.role == "client"
                        and ":client:" not in organization.owner_user_id
                    )
                    else membership.role
                )
            )
            if independent_client(organization):
                role = "owner" if is_workspace_owner(db, organization, user_id) else "member"
            workspaces_by_owner[owner_reference] = (
                OrganizationWorkspaceResponse(
                    id=organization.id,
                    name=organization.name,
                    owner_user_id=owner_reference,
                    country=organization.country,
                    workspace_timezone=organization.workspace_timezone,
                    default_currency=organization.default_currency,
                    role=role,
                    portal_origin=login_portal_origin(organization),
                    logo_url=organization.logo_url,
                    primary_color=organization.primary_color,
                    accent_color=organization.accent_color,
                    report_display_name=organization.report_display_name,
                    agency_owner_access_enabled=bool(
                        organization.agency_owner_access_enabled
                    ),
                    is_paused=workspace_is_paused(db, organization.owner_user_id),
                    is_managed_client=bool(managing_agency_workspace_id(organization)),
                    agency_removed=independent_client(organization),
                    client_owner_accepted=has_accepted_owner(db, organization),
                    independent_trial_started=organization.independent_trial_started_at is not None,
                )
            )

        if include_managed_client_workspaces and owned_organizations:
            managed_client_workspaces = (
                db.query(Organization)
                .filter(
                    managed_client_filter(user_id)
                )
                .order_by(
                    Organization.name.asc(),
                    Organization.id.asc(),
                )
                .all()
            )

            for client_workspace in managed_client_workspaces:
                if not workspace_belongs_to_application(db, client_workspace.owner_user_id):
                    continue
                workspaces_by_owner[client_workspace.owner_user_id] = (
                    OrganizationWorkspaceResponse(
                        id=client_workspace.id,
                        name=client_workspace.name,
                        owner_user_id=client_workspace.owner_user_id,
                        country=client_workspace.country,
                        workspace_timezone=client_workspace.workspace_timezone,
                        default_currency=client_workspace.default_currency,
                        role="managed_client",
                        logo_url=client_workspace.logo_url,
                        primary_color=client_workspace.primary_color,
                        accent_color=client_workspace.accent_color,
                        report_display_name=client_workspace.report_display_name,
                        agency_owner_access_enabled=bool(
                            client_workspace.agency_owner_access_enabled and has_accepted_owner(db, client_workspace)
                        ),
                        is_paused=bool(client_workspace.is_paused),
                        is_managed_client=True,
                        **managed_client_owner_details(db, client_workspace),
                    )
                )

        return list(
            workspaces_by_owner.values()
        )

    finally:
        db.close()


@router.post("/")
async def create_organization(
    request: Request,
    organization: OrganizationCreate,
):
    auth_context = get_auth_context(
        request,
    )

    if (
        auth_context.workspace_id != auth_context.user_id or
        auth_context.workspace_role != "owner"
    ):
        raise HTTPException(
            status_code=403,
            detail="Client workspaces use agency branding",
        )

    user_id = auth_context.user_id

    selected_plan = normalize_billing_plan(
        organization.plan,
    )
    if selected_plan not in PUBLIC_BILLING_PLANS:
        raise HTTPException(
            status_code=400,
            detail="Choose a subscription plan for your free trial",
        )

    first_name = clean_required_onboarding_value(
        organization.first_name,
        "First name",
    )
    last_name = clean_required_onboarding_value(
        organization.last_name,
        "Last name",
    )
    business_type = clean_required_onboarding_value(
        organization.business_type,
        "Business type",
        ONBOARDING_BUSINESS_TYPES,
        lowercase=True,
    )
    if is_agency_plan(selected_plan) != (business_type == "agency"):
        raise HTTPException(
            status_code=400,
            detail="Business type and trial plan must match",
        )
    if not plan_available(selected_plan):
        raise HTTPException(409, "This white-label plan is not open for new workspaces yet.")
    country = clean_required_onboarding_value(
        organization.country,
        "Country",
        ONBOARDING_COUNTRIES,
    )
    industry = clean_required_onboarding_value(
        organization.industry,
        "Industry",
        ONBOARDING_INDUSTRIES,
    )
    company_size = clean_required_onboarding_value(
        organization.company_size,
        "Company size",
        ONBOARDING_COMPANY_SIZES,
    )
    role = clean_required_onboarding_value(
        organization.role,
        "Role",
        ONBOARDING_ROLES,
    )
    primary_goal = clean_required_onboarding_value(
        organization.primary_goal,
        "Primary goal",
        ONBOARDING_GOALS,
    )
    agency_client_count = None
    if business_type == "agency":
        agency_client_count = clean_required_onboarding_value(
            organization.agency_client_count,
            "Agency client count",
            ONBOARDING_AGENCY_CLIENT_COUNTS,
        )

    db = SessionLocal()

    try:
        owner_email = str(organization_user_email(db, user_id) or "").strip() or (auth_context.email if auth_context.email_verified else None)
        if owner_email:
            lock_user_email(db, owner_email)
        require_unassigned_workspace_email(db, owner_email, user_id=user_id)
        existing = (
            db.query(Organization).filter(Organization.owner_user_id == user_id).first()
        )

        if existing:
            raise HTTPException(
                status_code=409,
                detail=WORKSPACE_EMAIL_CONFLICT,
            )

        organization_record = Organization(
            name=clean_organization_name(
                organization.name,
            ),
            owner_user_id=user_id,
            business_type=business_type,
            country=country,
            industry=industry,
            company_size=company_size,
            agency_client_count=agency_client_count,
            role=role,
            primary_goal=primary_goal,
        )
        apply_organization_branding(
            organization_record,
            organization,
        )

        db.add(organization_record)

        db.flush()

        profile_user = (
            db.query(AppUser)
            .filter(AppUser.id == user_id)
            .first()
        )
        if profile_user:
            profile_user.first_name = first_name
            profile_user.last_name = last_name
            profile_user.display_name = f"{first_name} {last_name}"
            if auth_context.email and not profile_user.email:
                profile_user.email = auth_context.email

        ensure_owner_membership(
            db,
            organization_record,
            user_id,
        )

        trial_start = utc_now()
        db.add(
            WorkspaceSubscription(
                workspace_id=user_id,
                provider=get_billing_config()["provider"],
                plan=selected_plan,
                status="trialing",
                current_period_start=trial_start,
                current_period_end=(
                    trial_start + timedelta(days=TRIAL_PERIOD_DAYS)
                ),
            )
        )

        db.commit()

        db.refresh(organization_record)

        return build_organization_response(
            organization_record,
            db,
        )

    finally:
        db.close()


@router.post(
    "/client-workspaces",
    response_model=OrganizationWorkspaceResponse | ExistingClientInvitationResponse,
)
def create_client_workspace(
    request: Request,
    payload: ClientWorkspaceCreate,
):
    auth_context = get_auth_context(
        request,
    )
    user_id = auth_context.user_id

    if (
        auth_context.workspace_id != user_id or
        auth_context.workspace_role != "owner"
    ):
        raise HTTPException(
            status_code=403,
            detail="Create client workspaces from the agency workspace",
        )

    client_name = clean_organization_name(
        payload.name,
    )
    client_email = clean_invite_email(
        payload.client_email,
    )

    db = SessionLocal()

    try:
        billing_notice = None
        agency_organization = get_owned_organization_or_404(
            db,
            user_id,
        )
        lock_user_email(db, client_email)
        db.refresh(agency_organization, with_for_update=True)
        subscription = (
            db.query(WorkspaceSubscription)
            .filter(
                WorkspaceSubscription.workspace_id == user_id,
            )
            .first()
        )
        access_state = build_subscription_access_state(subscription)
        plan = normalize_billing_plan(
            subscription.plan
            if subscription and access_state.access_allowed
            else FREE_PLAN
        )
        if not is_agency_plan(plan):
            raise HTTPException(
                status_code=403,
                detail="Client workspaces are available only on Agency plans",
            )
        existing_client = find_detached_client_for_email(db, client_email)
        if existing_client is not None:
            independent_subscription = db.query(WorkspaceSubscription).filter_by(workspace_id=existing_client.owner_user_id).first()
            if independent_subscription and (
                (independent_subscription.provider_subscription_id and independent_subscription.status not in {"canceled", "incomplete_expired"})
                or build_subscription_access_state(independent_subscription).access_allowed
            ):
                raise HTTPException(409, "This email belongs to a workspace with independent billing or access. Use Link an existing workspace to invite its owner. Any independent paid subscription must be canceled before joining.")
            # Do not provision a second workspace or charge for capacity before
            # the verified owner accepts the invitation to reconnect.
            return ExistingClientInvitationResponse(**send_existing_client_invitation(
                db, agency_organization, client_email, workspace=existing_client,
            ))
        require_unassigned_workspace_email(db, client_email)
        additional_client_workspaces = int(
            subscription.additional_client_workspaces
            if subscription
            else 0
        )
        client_workspace_limit = get_client_workspace_limit(
            plan,
            additional_client_workspaces,
        )
        client_workspace_count = (
            db.query(Organization)
            .filter(
                managed_client_filter(user_id)
            )
            .count()
        )
        if (
            client_workspace_limit is not None
            and client_workspace_count >= client_workspace_limit
        ):
            try:
                additional_client_workspaces, addon_item_id = (
                    add_deferred_client_workspace_capacity(
                        provider_subscription_id=(
                            subscription.provider_subscription_id
                            if subscription
                            else None
                        ),
                        current_additional_client_workspaces=(
                            additional_client_workspaces
                        ),
                    )
                )
            except BillingProviderUnavailable as error:
                plan_name = get_billing_plan_definition(plan)["name"]
                raise HTTPException(
                    status_code=402,
                    detail=(
                        f"{plan_name} includes {client_workspace_limit} client "
                        "workspace"
                        f"{'s' if client_workspace_limit != 1 else ''}. "
                        "Additional capacity could not be added. "
                        f"{error}"
                    ),
                ) from error

            if subscription:
                subscription.additional_client_workspaces = (
                    additional_client_workspaces
                )
                subscription.provider_addon_subscription_item_id = (
                    addon_item_id
                )
            client_workspace_limit = get_client_workspace_limit(
                plan,
                additional_client_workspaces,
            )
            billing_notice = (
                "One additional client workspace was added to your Agency "
                "subscription. The deferred prorated adjustment and the "
                "recurring add-on will appear on your next billing invoice."
            )
        workspace_owner_id = build_client_workspace_owner_id(
            user_id,
        )
        client_workspace = Organization(
            name=client_name,
            owner_user_id=workspace_owner_id,
            logo_url=agency_organization.logo_url,
            primary_color=agency_organization.primary_color,
            accent_color=agency_organization.accent_color,
            report_display_name=agency_organization.report_display_name,
            managing_agency_workspace_id=user_id,
        )

        db.add(client_workspace)
        db.flush()
        bind_workspace_application(db, workspace_owner_id)

        invite = OrganizationInvite(
            organization_id=client_workspace.id,
            email=client_email,
            role="client_owner",
            status="pending",
        )
        db.add(invite)

        db.commit()
        db.refresh(client_workspace)
        invite = send_invitation_email(db, client_workspace, invite)

        return OrganizationWorkspaceResponse(
            id=client_workspace.id,
            name=client_workspace.name,
            owner_user_id=client_workspace.owner_user_id,
            role="managed_client",
            logo_url=client_workspace.logo_url,
            primary_color=client_workspace.primary_color,
            accent_color=client_workspace.accent_color,
            report_display_name=client_workspace.report_display_name,
            agency_owner_access_enabled=bool(
                client_workspace.agency_owner_access_enabled
            ),
            billing_notice=billing_notice,
            invitation_email_status=invite.email_status,
            invitation_email_error=invite.email_error,
            is_managed_client=True,
            client_owner_contact_email=client_email,
        )

    finally:
        db.close()


def get_agency_client_for_management(db, auth_context, organization_id):
    agency = get_managed_organization_or_404(db, auth_context)
    if agency.owner_user_id != auth_context.user_id or auth_context.workspace_id != auth_context.user_id:
        raise HTTPException(403, "Only the agency workspace owner can manage client accounts")
    client = db.query(Organization).filter(Organization.id == organization_id).with_for_update().first()
    if client is None:
        raise HTTPException(404, "Client workspace not found")
    if managing_agency_workspace_id(client) != agency.owner_user_id:
        raise HTTPException(403, "Only client workspaces managed by this agency can be changed")
    return client


def ensure_client_workspace_idle(db, workspace_id, *, include_queued=True):
    from app.infrastructure.ingestion_jobs import ensure_workspace_jobs_idle, lock_workspace_queue
    from app.modules.reports.models import ReportAnalysisJob
    try:
        ensure_workspace_jobs_idle(db, [workspace_id], include_queued=include_queued)
    except HTTPException as error:
        if error.status_code == 409:
            raise HTTPException(409, "An import is active. Wait for it to finish before changing or deleting this client workspace.") from error
        raise
    lock_workspace_queue(db, "reports-analysis:" + workspace_id)
    report_jobs = db.query(ReportAnalysisJob).filter(
        ReportAnalysisJob.workspace_id == workspace_id,
        ReportAnalysisJob.status.in_({"queued", "running"}),
    ).with_for_update().all()
    if any(job.status == "running" or include_queued for job in report_jobs):
        raise HTTPException(409, "An analysis is active. Wait for it to finish before changing or deleting this client workspace.")
    from app.db.models import AIUsageEvent
    if db.query(AIUsageEvent.id).filter_by(workspace_id=workspace_id, status="reserved").first():
        raise HTTPException(409, "An AI request is active. Wait for it to finish before changing this workspace's agency.")


@router.put("/regional-settings", response_model=RegionalSettings)
def save_regional_settings(request: Request, payload: RegionalSettings):
    from .region import set_workspace_timezone

    auth = get_auth_context(request)
    with SessionLocal() as db:
        organization = db.query(Organization).filter_by(owner_user_id=auth.workspace_id).with_for_update().first()
        if not organization or not is_workspace_owner(db, organization, auth.user_id):
            raise HTTPException(403, "Only the workspace owner can change regional settings.")
        set_workspace_timezone(db, organization, payload.workspace_timezone)
        organization.default_currency = payload.default_currency
        db.commit()
        return payload


@router.patch("/client-workspaces/{organization_id}", response_model=OrganizationWorkspaceResponse)
def update_client_workspace_status(organization_id: int, payload: ClientWorkspaceStatusUpdate, request: Request):
    auth_context = get_auth_context(request)
    with SessionLocal() as db:
        client = get_agency_client_for_management(db, auth_context, organization_id)
        if payload.is_paused and not client.is_paused:
            ensure_client_workspace_idle(db, client.owner_user_id)
        client.is_paused = payload.is_paused
        db.commit()
        return OrganizationWorkspaceResponse(
            id=client.id, name=client.name, owner_user_id=client.owner_user_id, role="managed_client",
            logo_url=client.logo_url, primary_color=client.primary_color, accent_color=client.accent_color,
            report_display_name=client.report_display_name,
            agency_owner_access_enabled=bool(client.agency_owner_access_enabled), is_paused=bool(client.is_paused),
            is_managed_client=True,
            independent_trial_started=client.independent_trial_started_at is not None,
            **managed_client_owner_details(db, client),
        )


@router.delete(
    "/client-workspaces/{organization_id}",
    response_model=ClientWorkspaceDeleteResponse,
)
def delete_client_workspace(
    organization_id: int,
    request: Request,
):
    auth_context = get_auth_context(request)
    db = SessionLocal()

    try:
        client_workspace = get_agency_client_for_management(db, auth_context, organization_id)
        ensure_client_workspace_idle(db, client_workspace.owner_user_id)
        if has_accepted_owner(db, client_workspace):
            from app.modules.organizations.agency_accounts import detach_workspace
            detach_workspace(db, client_workspace)
            db.commit()
            return ClientWorkspaceDeleteResponse(deleted=False, removed=True, summary={})

        summary = delete_workspace_records(
            db,
            client_workspace.owner_user_id,
            client_workspace.id,
        )
        db.commit()

        return ClientWorkspaceDeleteResponse(
            deleted=True,
            summary=summary,
        )
    finally:
        db.close()


@router.get("/me")
async def get_my_organization(
    request: Request,
):
    auth_context = get_auth_context(
        request,
    )
    db = SessionLocal()

    try:
        if auth_context.workspace_role not in {
            "owner",
            "client",
            "client_owner",
            "client_user",
            "managed_client",
        }:
            return None

        organization = (
            db.query(Organization)
            .filter(
                Organization.owner_user_id == auth_context.workspace_id,
            )
            .first()
        )

        if not organization:
            return None

        return build_organization_response(organization, db)

    finally:
        db.close()


@router.patch(
    "/agency-owner-access",
    response_model=OrganizationResponse,
)
async def update_agency_owner_access(
    request: Request,
    payload: AgencyOwnerAccessUpdate,
):
    auth_context = get_auth_context(request)

    if auth_context.workspace_role not in {"client", "client_owner", "owner"}:
        raise HTTPException(
            status_code=403,
            detail="Only the client workspace owner can grant agency access",
        )

    db = SessionLocal()

    try:
        organization = (
            db.query(Organization)
            .filter(
                Organization.owner_user_id == auth_context.workspace_id,
            )
            .with_for_update()
            .first()
        )

        if not organization or not managing_agency_workspace_id(organization):
            raise HTTPException(
                status_code=403,
                detail="Agency access can only be configured in a client workspace",
            )

        if not is_workspace_owner(db, organization, auth_context.user_id):
            raise HTTPException(
                status_code=403,
                detail="Only the client workspace owner can grant agency access",
            )
        if organization.is_paused:
            raise HTTPException(403, "Agency access cannot be changed while the workspace is paused.")

        organization.agency_owner_access_enabled = payload.enabled
        db.commit()
        db.refresh(organization)

        return build_organization_response(organization, db)
    finally:
        db.close()


@router.get("/client-roster", response_model=list[AgencyClientRosterResponse])
def get_agency_client_roster(request: Request):
    auth = get_auth_context(request)
    if auth.workspace_id != auth.user_id or auth.workspace_role != "owner":
        raise HTTPException(403, "Only the agency owner can view the client directory.")
    with SessionLocal() as db:
        agency = get_owned_organization_or_404(db, auth.user_id)
        subscription = db.query(WorkspaceSubscription).filter_by(workspace_id=agency.owner_user_id).first()
        if not subscription or not is_agency_plan(subscription.plan):
            raise HTTPException(403, "An Agency plan is required to view the client directory.")
        # Listing the people is not a grant to read the client's business data.
        # Scope by the current agency relationship, not the historical ID prefix
        # or the optional agency data-sharing flag. Paused clients stay visible.
        workspaces = [workspace for workspace in db.query(Organization).filter(
            managed_client_filter(agency.owner_user_id),
        ).order_by(Organization.name, Organization.id).all() if workspace_belongs_to_application(db, workspace.owner_user_id)]
        members = workspace_directory(db, workspaces)
        contacts = directory_contacts(db, (member.user_id for rows in members.values() for member in rows))
        invites_by_workspace = {workspace.id: [] for workspace in workspaces}
        if workspaces:
            for invite in db.query(OrganizationInvite).filter(
                OrganizationInvite.organization_id.in_(invites_by_workspace), OrganizationInvite.status == "pending",
            ).order_by(OrganizationInvite.id).all():
                invites_by_workspace[invite.organization_id].append(invite)
        result = []
        for workspace in workspaces:
            people = []
            for member in members[workspace.id]:
                contact = contacts.get(member.user_id, DirectoryContact())
                people.append(dict(email=contact.email, name=contact.name, role=member.role,
                                   status="paused" if contact.paused else "joined"))
            joined_emails = {str(person["email"] or "").strip().lower() for person in people}
            for invite in invites_by_workspace[workspace.id]:
                if invite.email.strip().lower() in joined_emails:
                    continue
                role = directory_role(workspace, None, invite.role)
                # Accepted owners are represented by their live membership, not
                # a stale onboarding invitation for a former email address.
                if role == "client_owner" and any(person["role"] == role for person in people):
                    continue
                if role == "client_user" and client_invite_predates_owner(workspace, invite):
                    continue
                people.append(dict(email=invite.email, role=role, status="invited"))
            result.append(AgencyClientRosterResponse(workspace_id=workspace.owner_user_id, workspace_name=workspace.name,
                                                       is_paused=bool(workspace.is_paused), people=people))
        return result


@router.get(
    "/members",
    response_model=list[OrganizationMemberResponse],
)
async def get_organization_members(
    request: Request,
):
    auth_context = get_auth_context(
        request,
        allow_managed_client_workspace=True,
    )

    db = SessionLocal()

    try:
        organization = get_managed_organization_or_404(
            db,
            auth_context,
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
        return [
            serialize_organization_member(db, member)
            for member in members
        ]

    finally:
        db.close()


@router.post(
    "/members",
    response_model=OrganizationMemberResponse,
)
async def add_organization_member(
    request: Request,
    payload: OrganizationMemberCreate,
):
    auth_context = get_auth_context(
        request,
        allow_managed_client_workspace=True,
    )
    user_id = auth_context.user_id

    db = SessionLocal()

    try:
        organization = get_managed_organization_or_404(
            db,
            auth_context,
            lock=True,
        )
        if is_client_workspace(organization):
            raise HTTPException(403, "Client workspace users must join through an email invitation.")
        member_reference = clean_member_user_id(
            payload.clerk_user_id,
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
        member_role = clean_member_role(
            payload.role,
        )

        if (
            member_role == "owner"
            and member_user_id != user_id
        ):
            raise HTTPException(
                status_code=400,
                detail="Promote an existing agency member to assign ownership",
            )

        if member_role in {"client", "client_owner", "client_user"}:
            raise HTTPException(
                status_code=400,
                detail="Client members must belong to a client workspace",
            )

        if member_user_id == user_id:
            member_role = "owner"

        existing_member = (
            db.query(OrganizationMember)
            .filter(
                OrganizationMember.organization_id == organization.id,
                OrganizationMember.clerk_user_id == member_user_id,
            )
            .first()
        )

        if existing_member:
            existing_member.role = member_role
            db.commit()
            db.refresh(existing_member)

            return serialize_organization_member(
                db,
                existing_member,
            )

        member = OrganizationMember(
            organization_id=organization.id,
            clerk_user_id=member_user_id,
            role=member_role,
        )

        db.add(member)

        db.commit()

        db.refresh(member)

        return serialize_organization_member(
            db,
            member,
        )

    finally:
        db.close()


@router.get(
    "/invites",
    response_model=list[OrganizationInviteResponse],
)
async def get_organization_invites(
    request: Request,
):
    auth_context = get_auth_context(
        request,
        allow_managed_client_workspace=True,
    )

    db = SessionLocal()

    try:
        organization = get_managed_organization_or_404(
            db,
            auth_context,
        )

        return (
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

    finally:
        db.close()


@router.post(
    "/invites",
    response_model=OrganizationInviteResponse,
)
def add_organization_invite(
    request: Request,
    payload: OrganizationInviteCreate,
):
    auth_context = get_auth_context(
        request,
        allow_managed_client_workspace=True,
    )

    db = SessionLocal()

    try:
        invite_email = clean_invite_email(payload.email)
        lock_user_email(db, invite_email)
        organization = get_managed_organization_or_404(
            db,
            auth_context,
            lock=True,
        )
        invite_role = clean_member_role(
            payload.role,
        )

        if invite_role == "owner":
            raise HTTPException(
                status_code=400,
                detail="Invite the user as a member, then assign ownership",
            )

        is_client_workspace_record = is_client_workspace(organization)
        if (
            invite_role in {"client", "client_owner", "client_user"}
            and not is_client_workspace_record
        ):
            raise HTTPException(
                status_code=400,
                detail="Client invitations must belong to a client workspace",
            )

        if is_client_workspace_record:
            if invite_role == "client":
                invite_role = "client_owner"
            elif invite_role == "member":
                invite_role = "client_user"
            elif invite_role == "owner":
                raise HTTPException(
                    status_code=400,
                    detail="Client workspace invitations cannot be agency owners",
                )
            if invite_role == "client_user" and is_workspace_owner(db, organization, auth_context.user_id):
                if (auth_context.email or organization_user_email(db, auth_context.user_id) or "").strip().lower() == invite_email:
                    raise HTTPException(409, "You already own this workspace.")
            elif invite_role == "client_user":
                raise HTTPException(403, "Only the client workspace owner can invite other users.")

        require_unassigned_workspace_email(db, invite_email, organization_id=organization.id)
        existing_invite = (
            db.query(OrganizationInvite)
            .filter(
                OrganizationInvite.organization_id == organization.id,
                OrganizationInvite.email == invite_email,
            )
            .first()
        )

        if existing_invite:
            validate_client_workspace_role_capacity(
                db,
                organization,
                invite_role,
                exclude_invite_id=existing_invite.id,
            )
            existing_invite.role = invite_role
            if invite_role == "client_user" and client_invite_predates_owner(organization, existing_invite):
                existing_invite.created_at = utc_now()
            existing_invite.status = "pending"
            db.commit()
            db.refresh(existing_invite)

            return send_invitation_email(db, organization, existing_invite)

        validate_client_workspace_role_capacity(
            db,
            organization,
            invite_role,
        )

        invite = OrganizationInvite(
            organization_id=organization.id,
            email=invite_email,
            role=invite_role,
            status="pending",
        )

        db.add(invite)

        db.commit()

        db.refresh(invite)

        return send_invitation_email(db, organization, invite)

    finally:
        db.close()


@router.post("/invites/{invite_id}/send", response_model=OrganizationInviteResponse)
def resend_organization_invite(invite_id: int, request: Request):
    auth_context = get_auth_context(request, allow_managed_client_workspace=True)
    with SessionLocal() as db:
        organization = get_managed_organization_or_404(db, auth_context)
        invite = db.query(OrganizationInvite).filter_by(id=invite_id, organization_id=organization.id).first()
        if invite is None:
            raise HTTPException(404, "Invitation not found.")
        lock_user_email(db, invite.email)
        organization = get_managed_organization_or_404(db, auth_context, lock=True)
        require_unassigned_workspace_email(db, invite.email, organization_id=organization.id)
        if canonical_client_workspace_role(organization, invite.role) == "client_user":
            if is_client_workspace(organization) and (
                not is_workspace_owner(db, organization, auth_context.user_id)
                or client_invite_predates_owner(organization, invite)
            ):
                raise HTTPException(403, "Only the client workspace owner can issue a new invitation for this user.")
            validate_client_workspace_role_capacity(db, organization, invite.role, exclude_invite_id=invite.id)
        return send_invitation_email(db, organization, invite, resend=True)


# =========================
# Organization Member Role And Removal Routes For Owner Workspace Management
# =========================

@router.patch(
    "/members/{member_id}",
    response_model=OrganizationMemberResponse,
)
async def update_organization_member_role(
    member_id: int,
    request: Request,
    payload: OrganizationMemberRoleUpdate,
):
    auth_context = get_auth_context(
        request,
        allow_managed_client_workspace=True,
    )

    db = SessionLocal()

    try:
        organization = get_managed_organization_or_404(
            db,
            auth_context,
            lock=True,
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

        if member.clerk_user_id == organization.owner_user_id or member.role in {"client", "client_owner"}:
            raise HTTPException(
                status_code=400,
                detail="Owner role cannot be changed",
            )

        if is_client_workspace(organization):
            raise HTTPException(403, "Roles cannot be changed in a managed client workspace.")

        member.role = clean_member_role(payload.role)

        db.commit()
        db.refresh(member)

        return serialize_organization_member(
            db,
            member,
        )

    finally:
        db.close()


@router.delete(
    "/invites/{invite_id}",
)
async def remove_organization_invite(
    invite_id: int,
    request: Request,
):
    auth_context = get_auth_context(
        request,
        allow_managed_client_workspace=True,
    )

    db = SessionLocal()

    try:
        organization = get_managed_organization_or_404(
            db,
            auth_context,
            lock=True,
        )
        invite = (
            db.query(OrganizationInvite)
            .filter(
                OrganizationInvite.id == invite_id,
                OrganizationInvite.organization_id == organization.id,
            )
            .first()
        )

        if not invite:
            raise HTTPException(
                status_code=404,
                detail="Organization invite not found",
            )

        if is_client_workspace(organization) and invite.status != "pending":
            raise HTTPException(409, "This invitation is no longer pending. Refresh the collaborator list to manage access.")
        db.delete(invite)
        db.commit()

        return {
            "ok": True,
        }

    finally:
        db.close()


@router.delete(
    "/members/{member_id}",
)
async def remove_organization_member(
    member_id: int,
    request: Request,
):
    auth_context = get_auth_context(
        request,
        allow_managed_client_workspace=True,
    )

    db = SessionLocal()

    try:
        organization = get_managed_organization_or_404(
            db,
            auth_context,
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

        if member.clerk_user_id == organization.owner_user_id or member.role in {"client", "client_owner"}:
            raise HTTPException(
                status_code=400,
                detail="Owner cannot be removed",
            )

        db.delete(member)
        db.commit()

        return {
            "removed": True,
        }

    finally:
        db.close()


@router.patch("/me")
async def update_my_organization(
    request: Request,
    payload: OrganizationUpdate,
):
    auth_context = get_auth_context(
        request,
    )

    if auth_context.workspace_role != "owner":
        raise HTTPException(
            status_code=403,
            detail="Client workspaces use agency branding",
        )

    db = SessionLocal()

    try:
        organization = (
            db.query(Organization)
            .filter(
                Organization.owner_user_id == auth_context.workspace_id,
            )
            .first()
        )

        if not organization:
            raise HTTPException(
                status_code=404,
                detail="Organization not found",
            )

        organization.name = clean_organization_name(
            payload.name,
        )
        apply_organization_branding(
            organization,
            payload,
        )
        sync_client_workspace_branding(
            db,
            auth_context.workspace_id,
            organization,
        )

        db.commit()

        db.refresh(organization)

        return build_organization_response(
            organization,
            db,
        )

    finally:
        db.close()


# =========================
# Dataset Preferences
# =========================

@router.get(
    "/preferences/dashboard",
    response_model=DashboardPreferenceResponse,
)
async def get_dashboard_preference(
    request: Request,
):
    auth_context = get_auth_context(
        request,
    )

    db = SessionLocal()

    try:
        preference = find_user_preference(
            db,
            auth_context.user_id,
            auth_context.workspace_id,
        )

        return serialize_dashboard_preference(preference)

    finally:
        db.close()


@router.patch(
    "/preferences/dashboard",
    response_model=DashboardPreferenceResponse,
)
async def update_dashboard_preference(
    request: Request,
    payload: DashboardPreferenceUpdate,
):
    auth_context = get_auth_context(
        request,
    )
    selected_dashboard = clean_selected_dashboard(
        payload.selected_dashboard,
    )

    db = SessionLocal()

    try:
        preference = find_exact_user_preference(
            db,
            auth_context.user_id,
            auth_context.workspace_id,
        )

        if not preference:
            preference = UserPreference(
                clerk_user_id=auth_context.user_id,
                workspace_id=auth_context.workspace_id,
                selected_dashboard=selected_dashboard,
            )
            db.add(preference)
        else:
            preference.selected_dashboard = selected_dashboard

        db.commit()

        return serialize_dashboard_preference(preference)

    finally:
        db.close()


@router.get(
    "/preferences/dataset",
    response_model=DatasetPreferenceResponse,
)
async def get_dataset_preference(
    request: Request,
):
    auth_context = get_auth_context(
        request,
    )
    user_id = auth_context.user_id
    workspace_id = auth_context.workspace_id

    db = SessionLocal()

    try:
        preference = find_user_preference(
            db,
            user_id,
            workspace_id,
        )

        return serialize_user_preference(preference)

    finally:
        db.close()


@router.post(
    "/preferences/dataset",
    response_model=DatasetPreferenceResponse,
)
async def update_dataset_preference(
    request: Request,
    payload: DatasetPreferenceUpdate,
):
    auth_context = get_auth_context(
        request,
    )
    user_id = auth_context.user_id
    workspace_id = auth_context.workspace_id

    db = SessionLocal()

    try:
        clean_dataset_id = clean_preference_dataset_id(
            payload.dataset_id
        )
        clean_metric_targets_value = clean_metric_targets(
            payload.metric_targets
        )
        clean_dashboard_preferences_value = clean_dashboard_preferences(
            payload.dashboard_preferences
        )
        clean_dashboard_dataset_ids_value = clean_dashboard_dataset_ids(
            payload.dashboard_dataset_ids
        )
        clean_dashboard_views_value = clean_dashboard_views(
            payload.dashboard_views
        )

        preference = find_exact_user_preference(
            db,
            user_id,
            workspace_id,
        )

        if not preference:
            preference = UserPreference(
                clerk_user_id=user_id,
                workspace_id=workspace_id,
                selected_dataset_id=clean_dataset_id,
                selected_metric=clean_optional_selected_metric(
                    payload.selected_metric
                ),
                metric_targets=(
                    json.dumps(clean_metric_targets_value)
                    if clean_metric_targets_value is not None
                    else None
                ),
                dashboard_preferences=(
                    json.dumps(clean_dashboard_preferences_value)
                    if clean_dashboard_preferences_value is not None
                    else None
                ),
                dashboard_dataset_ids=(
                    json.dumps(clean_dashboard_dataset_ids_value)
                    if clean_dashboard_dataset_ids_value is not None
                    else None
                ),
                dashboard_views=(
                    json.dumps(clean_dashboard_views_value)
                    if clean_dashboard_views_value is not None
                    else None
                ),
            )

            db.add(preference)

        else:
            preference.selected_dataset_id = clean_dataset_id

            if "selected_metric" in payload.model_fields_set:
                preference.selected_metric = clean_optional_selected_metric(
                    payload.selected_metric
                )

            if "metric_targets" in payload.model_fields_set:
                preference.metric_targets = (
                    json.dumps(clean_metric_targets_value)
                    if clean_metric_targets_value is not None
                    else None
                )

            if "dashboard_preferences" in payload.model_fields_set:
                preference.dashboard_preferences = (
                    json.dumps(clean_dashboard_preferences_value)
                    if clean_dashboard_preferences_value is not None
                    else None
                )

            if "dashboard_dataset_ids" in payload.model_fields_set:
                preference.dashboard_dataset_ids = (
                    json.dumps(clean_dashboard_dataset_ids_value)
                    if clean_dashboard_dataset_ids_value is not None
                    else None
                )

            if "dashboard_views" in payload.model_fields_set:
                preference.dashboard_views = (
                    json.dumps(clean_dashboard_views_value)
                    if clean_dashboard_views_value is not None
                    else None
                )

        db.commit()

        return serialize_user_preference(preference)

    finally:
        db.close()
