from __future__ import annotations

import logging
from urllib.parse import urlencode

from app.application_context import get_application
from app.configuration import get_runtime_configuration
from app.db.models import DataSourceConnection, Organization, utc_now
from app.modules.billing.notifications import get_workspace_owner_email
from app.modules.alerts.email_delivery import send_platform_system_email
from app.modules.datasets.services.connectors import connector_display_name
from app.modules.hosted_subdomains.context import portal_for_workspace, portal_scope
from app.modules.organizations.branding import get_client_email_branding
from app.modules.organizations.ownership import managing_agency_workspace_id


logger = logging.getLogger(__name__)


def notify_workspace_owner_of_authorization_failure(
    db,
    connection,
) -> bool:
    """Send one notice until the connection is reauthorized, retrying failed delivery."""
    authorization_error = str(
        getattr(connection, "authorization_error", "") or ""
    ).strip()
    if not authorization_error:
        return False

    if getattr(connection, "authorization_notification_error", None):
        return False

    workspace_reference = str(
        getattr(connection, "workspace_id", None)
        or getattr(connection, "user_id", None)
        or ""
    ).strip()
    if not workspace_reference:
        logger.warning(
            "Could not notify workspace owner about connector authorization failure",
            extra={"connection_id": getattr(connection, "id", None)},
        )
        return False

    try:
        # Multiple object imports and the scheduler can encounter the same
        # expired grant. Recheck after locking, including a possible reconnect.
        if isinstance(connection, DataSourceConnection):
            connection = db.get(DataSourceConnection, connection.id, populate_existing=True, with_for_update=True)
            if not connection or not connection.authorization_error or connection.authorization_notification_error:
                db.rollback()
                return False
            authorization_error = connection.authorization_error
            workspace_reference = connection.workspace_id or connection.user_id

        organization = (
            db.query(Organization)
            .filter(Organization.owner_user_id == workspace_reference)
            .first()
        )
        if not organization:
            db.rollback()
            logger.warning(
                "Could not find workspace for connector authorization notification",
                extra={
                    "connection_id": getattr(connection, "id", None),
                    "workspace_id": workspace_reference,
                },
            )
            return False

        recipient = get_workspace_owner_email(db, organization)
        if not recipient:
            db.rollback()
            logger.warning(
                "Workspace owner has no email for connector authorization notification",
                extra={
                    "connection_id": getattr(connection, "id", None),
                    "workspace_id": workspace_reference,
                },
            )
            return False

        source_label = connector_display_name(
            str(getattr(connection, "source_type", "") or "")
        )
        # A professional or agency's own workspace may also have a portal.
        # Only managed clients receive their managing agency's presentation.
        managed = managing_agency_workspace_id(organization)
        portal = portal_for_workspace(db, workspace_reference) if managed and get_application().is_default else None
        with portal_scope(portal):
            branding = get_client_email_branding(db, organization)
            application = get_application().name
            name = " ".join(str(
                (branding["agency_name"] or branding["brand_name"]) if branding else application
            ).split())
            web_url = get_runtime_configuration().web_url.rstrip("/")
            connections_url = f"{web_url}/connections?" + urlencode({"workspace_id": workspace_reference})
            display_name = " ".join(str(getattr(connection, "display_name", None) or source_label).split())
            workspace_name = " ".join(organization.name.split())
            subject = f"{name}: Action required: reauthorize {source_label}"
            # Provider error strings can contain links and credential details.
            body = (
                f'Hello,\n\n{name} can no longer access the {source_label} connection '
                f'"{display_name}" in the {workspace_name} workspace. '
                "New data cannot sync until you restore access.\n\n"
                f'To reauthorize it, open Connections and choose "Reconnect with OAuth" for "{display_name}":\n'
                f"{connections_url}\n\n"
                "Sign in with the provider account that has access and approve the requested permissions. "
                "Then return to Connections and check the next sync."
            )
            sender_options = {}
            if branding:
                body += f"\n\n{workspace_name} is managed by {name}."
                sender_options = {"sender_name": f"{name} via {application}", "branding": branding}
            if failed_at := getattr(connection, "authorization_error_at", None):
                sender_options["idempotency_key"] = f"oauth-failure-{connection.id}-{failed_at:%Y%m%d%H%M%S%f}"
            send_platform_system_email(recipient, subject, body, **sender_options)
    except Exception:
        db.rollback()
        logger.warning(
            "Connector authorization notification could not be sent",
            extra={
                "connection_id": getattr(connection, "id", None),
                "workspace_id": workspace_reference,
            },
            exc_info=True,
        )
        return False

    try:
        connection.authorization_notification_error = authorization_error
        connection.authorization_notification_sent_at = utc_now()
        db.commit()
    except Exception:
        db.rollback()
        logger.warning(
            "Connector authorization notification status could not be saved",
            extra={
                "connection_id": getattr(connection, "id", None),
                "workspace_id": workspace_reference,
            },
            exc_info=True,
        )
    return True
