"""Read-only membership inventory shared by agency and platform administration.

Client workspace IDs are storage namespaces, not sign-in accounts. Resolve the
people from actual memberships and only synthesize the missing owner membership
for an ordinary workspace whose key is a real account ID. This module never
grants access, changes roles or claims invitations.
"""

from dataclasses import dataclass
from datetime import datetime

from app.db.models import AppUser, AuthIdentity, OrganizationMember
from app.modules.organizations.ownership import independent_client, managing_agency_workspace_id


def is_workspace_reference(user_id: str | None) -> bool:
    return ":client:" in str(user_id or "")


def directory_role(organization, user_id: str | None, role: str) -> str:
    """Normalize legacy client roles for display without changing membership."""
    if user_id and user_id == organization.owner_user_id and not is_workspace_reference(user_id):
        role = "owner"
    if managing_agency_workspace_id(organization):
        return "client_owner" if role in {"owner", "client", "client_owner"} else "client_user" if role in {"member", "client_user"} else role
    if independent_client(organization):
        return "owner" if role in {"owner", "client", "client_owner"} else "member" if role == "client_user" else role
    return "owner" if user_id == organization.owner_user_id else role


@dataclass(frozen=True)
class DirectoryMember:
    id: int
    user_id: str
    role: str
    created_at: datetime | None
    stored_role: str = "owner"


@dataclass(frozen=True)
class DirectoryContact:
    email: str | None = None
    name: str | None = None
    paused: bool = False


def workspace_directory(db, organizations):
    """Load all requested workspace memberships in one query, in stable order."""
    by_id = {organization.id: organization for organization in organizations}
    members = {organization_id: [] for organization_id in by_id}
    if not by_id:
        return members
    rows = db.query(OrganizationMember).filter(OrganizationMember.organization_id.in_(by_id)).order_by(
        OrganizationMember.created_at, OrganizationMember.id,
    ).all()
    for row in rows:
        organization = by_id[row.organization_id]
        if is_workspace_reference(row.clerk_user_id) or row.clerk_user_id == managing_agency_workspace_id(organization):
            # Older records can contain a workspace placeholder or agency owner
            # membership. Neither represents a client login.
            continue
        members[row.organization_id].append(DirectoryMember(
            row.id, row.clerk_user_id, directory_role(organization, row.clerk_user_id, row.role), row.created_at, row.role,
        ))
    for organization_id, organization in by_id.items():
        owner = organization.owner_user_id
        if owner and not is_workspace_reference(owner) and not any(row.user_id == owner for row in members[organization_id]):
            members[organization_id].insert(0, DirectoryMember(0, owner, directory_role(organization, owner, "owner"), organization.created_at))
    return members


def directory_owner(organization, members):
    if not is_workspace_reference(organization.owner_user_id):
        return organization.owner_user_id
    owners = [member for member in members if member.role in {"owner", "client_owner"}]
    # Match the ownership resolver's preference for explicit client owner roles
    # over the legacy generic owner role if old records contain both.
    return min(owners, key=lambda member: (member.stored_role == "owner", member.id)).user_id if owners else None


def directory_contacts(db, user_ids):
    """Resolve only display identity fields; never read credential/token values."""
    identifiers = set(user_ids)
    if not identifiers:
        return {}
    contacts = {}
    for user in db.query(AppUser).filter(AppUser.id.in_(identifiers)).all():
        name = user.display_name or " ".join(part.strip() for part in (user.first_name, user.last_name) if part and part.strip())
        contacts[user.id] = DirectoryContact(str(user.email or "").strip() or None, name or None, user.access_paused_at is not None)
    missing = identifiers - {user_id for user_id, contact in contacts.items() if contact.email}
    if missing:
        identities = db.query(AuthIdentity.user_id, AuthIdentity.email).filter(
            AuthIdentity.user_id.in_(missing), AuthIdentity.revoked_at.is_(None), AuthIdentity.email.isnot(None),
        ).order_by(AuthIdentity.last_seen_at.desc(), AuthIdentity.id.desc()).all()
        for user_id, email in identities:
            contact = contacts.get(user_id, DirectoryContact())
            if not contact.email and email:
                contacts[user_id] = DirectoryContact(email, contact.name, contact.paused)
    return contacts
