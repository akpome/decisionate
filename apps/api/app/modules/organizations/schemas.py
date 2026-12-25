from typing import Any, Literal

from pydantic import BaseModel, Field, StrictBool


class OrganizationCreate(BaseModel):
    name: str
    plan: str = "professional"
    first_name: str | None = None
    last_name: str | None = None
    business_type: str | None = None
    country: str | None = None
    industry: str | None = None
    company_size: str | None = None
    agency_client_count: str | None = None
    role: str | None = None
    primary_goal: str | None = None
    logo_url: str | None = None
    primary_color: str | None = None
    accent_color: str | None = None
    report_display_name: str | None = None


class ClientWorkspaceCreate(BaseModel):
    name: str
    client_email: str


class ExistingClientInvitationResponse(BaseModel):
    existing_workspace_invitation: Literal[True] = True
    id: str
    email_status: str
    email_error: str | None = None


class ClientWorkspaceStatusUpdate(BaseModel):
    is_paused: StrictBool


class AgencyOwnerAccessUpdate(BaseModel):
    enabled: StrictBool


class OrganizationUpdate(BaseModel):
    name: str
    logo_url: str | None = None
    primary_color: str | None = None
    accent_color: str | None = None
    report_display_name: str | None = None


class HostedPortalColors(BaseModel):
    primary_color: str
    accent_color: str
    background_color: str


class OrganizationResponse(BaseModel):
    id: int
    name: str
    owner_user_id: str | None = None
    logo_url: str | None = None
    hosted_portal_logo_url: str | None = None
    hosted_portal_colors: HostedPortalColors | None = None
    primary_color: str | None = None
    accent_color: str | None = None
    report_display_name: str | None = None
    business_type: str | None = None
    country: str | None = None
    industry: str | None = None
    company_size: str | None = None
    agency_client_count: str | None = None
    role: str | None = None
    primary_goal: str | None = None
    agency_owner_access_enabled: bool = False
    is_managed_client: bool = False
    agency_removed: bool = False
    independent_trial_started: bool = False


class RegionalSettings(BaseModel):
    workspace_timezone: str = Field(min_length=1, max_length=80)
    default_currency: str | None = Field(pattern=r"^[A-Z]{3}$")


class OrganizationWorkspaceResponse(BaseModel):
    id: int
    workspace_timezone: str | None = None
    default_currency: str | None = None
    name: str
    owner_user_id: str
    role: str
    portal_origin: str | None = None
    logo_url: str | None = None
    primary_color: str | None = None
    accent_color: str | None = None
    report_display_name: str | None = None
    business_type: str | None = None
    country: str | None = None
    industry: str | None = None
    company_size: str | None = None
    agency_client_count: str | None = None
    primary_goal: str | None = None
    agency_owner_access_enabled: bool = False
    is_paused: bool = False
    billing_notice: str | None = None
    invitation_email_status: str | None = None
    invitation_email_error: str | None = None
    is_managed_client: bool = False
    agency_removed: bool = False
    client_owner_accepted: bool = False
    client_owner_contact_email: str | None = None
    independent_trial_started: bool = False


class AgencyClientPersonResponse(BaseModel):
    email: str | None = None
    name: str | None = None
    role: str
    status: Literal["joined", "paused", "invited"]


class AgencyClientRosterResponse(BaseModel):
    workspace_id: str
    workspace_name: str
    is_paused: bool
    people: list[AgencyClientPersonResponse]


class ClientWorkspaceDeleteResponse(BaseModel):
    deleted: bool
    summary: dict[str, int]
    removed: bool = False


class WorkspaceDeleteConfirmation(BaseModel):
    confirmation: str


class AgencyInvitationCreate(BaseModel):
    email: str


class OrganizationMemberResponse(BaseModel):
    id: int
    organization_id: int
    clerk_user_id: str
    role: str
    email: str | None = None


class OrganizationInviteResponse(BaseModel):
    id: int
    organization_id: int
    email: str
    role: str
    status: str
    email_status: str | None = None
    email_error: str | None = None


class OrganizationInviteCreate(BaseModel):
    email: str
    role: str = "member"


class OrganizationMemberCreate(BaseModel):
    clerk_user_id: str
    role: str = "member"


class OrganizationMemberRoleUpdate(BaseModel):
    role: str


class DatasetPreferenceUpdate(BaseModel):
    dataset_id: int

    selected_metric: str | None = None

    metric_targets: dict[str, dict[str, float]] | None = None

    dashboard_preferences: dict[str, dict[str, Any]] | None = None

    dashboard_dataset_ids: dict[str, int] | None = None

    dashboard_views: dict[str, dict[str, dict[str, Any]]] | None = None


class DatasetPreferenceResponse(BaseModel):
    selected_dataset_id: int | None

    selected_metric: str | None = None

    metric_targets: dict[str, dict[str, float]] | None = None

    dashboard_preferences: dict[str, dict[str, Any]] | None = None

    dashboard_dataset_ids: dict[str, int] | None = None

    dashboard_views: dict[str, dict[str, dict[str, Any]]] | None = None


class DashboardPreferenceUpdate(BaseModel):
    selected_dashboard: str


class DashboardPreferenceResponse(BaseModel):
    selected_dashboard: str
