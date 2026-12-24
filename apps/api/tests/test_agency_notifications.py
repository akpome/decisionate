import asyncio
import json
import unittest
from email.utils import parseaddr
from types import SimpleNamespace
from unittest.mock import patch

from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.db.models import (
    AppUser, AuthIdentity, DataIngestionJob, DataSourceConnection, HostedSubdomainPortal,
    Organization, OrganizationMember, PlatformMaintenanceNotice, WorkspaceApplication, utc_now,
)
from app.modules.alerts import email_delivery
from app.modules.alerts.router import (
    build_weekly_report_digest,
    build_weekly_report_test_digest,
    get_weekly_report_branding,
)
from app.modules.alerts.schemas import WeeklyReportPreferenceResponse
from app.modules.billing.notifications import get_workspace_owner_email
from app.modules.datasets.services import authorization_notifications
from app.modules.datasets import router as datasets
from app.modules.datasets.services.connectors import ConnectorUnavailable
from app.modules.hosted_subdomains.context import PortalContext, portal_scope
from app.modules.organizations.branding import get_client_email_branding
from app.modules import platform_admin


class AgencyNotificationTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine("sqlite://")
        for model in (AppUser, AuthIdentity, Organization, OrganizationMember, WorkspaceApplication,
                      DataIngestionJob, DataSourceConnection, HostedSubdomainPortal):
            model.__table__.create(self.engine)
        self.db = Session(self.engine)
        self.agency = Organization(
            name="North Star Agency",
            owner_user_id="agency-owner",
            report_display_name="Client Insights",
            logo_url="https://example.com/agency.png",
        )
        self.client = Organization(
            name="Smith Dental",
            owner_user_id="agency-owner:client:smith",
            report_display_name="Old Agency Name",
        )
        self.db.add_all([
            self.agency, self.client,
            AppUser(id="agency-owner", email="agency@example.com"),
            AppUser(id="client-owner", email="client@example.com"),
            AppUser(id="client-user", email="teammate@example.com"),
        ])
        self.db.flush()
        self.owner = OrganizationMember(
            organization_id=self.client.id,
            clerk_user_id="client-owner",
            role="client_owner",
        )
        self.db.add_all([
            self.owner,
            OrganizationMember(
                organization_id=self.client.id,
                clerk_user_id="client-user",
                role="client_user",
            ),
        ])
        self.db.commit()

    def tearDown(self):
        self.db.close()
        self.engine.dispose()

    def preference(self, prefix=""):
        return WeeklyReportPreferenceResponse(
            enabled=True, cadence="weekly", delivery_day="monday",
            recipient_emails=["client@example.com"], metric_focus=[],
            include_recommendations=True, subject_prefix=prefix,
        )

    def digest(self, prefix=""):
        branding = get_weekly_report_branding(self.db, self.client.owner_user_id)
        return build_weekly_report_digest(
            self.preference(prefix), [], branding["brand_name"],
            include_ai_analysis=False, branding=branding,
        )

    def email_settings(self, provider):
        return {
            "provider": provider, "configured": True,
            "smtp_host": "smtp.example.com", "smtp_port": 587,
            "smtp_username": "", "smtp_password": "",
            "smtp_use_tls": False, "smtp_use_ssl": False,
            "smtp_timeout_seconds": 10,
            "smtp_from_email": "alerts@decisionate.ca",
            "smtp_from_name": "Decisionate Alerts",
            "resend_from_email": "alerts@decisionate.ca",
            "resend_from_name": "Decisionate Alerts",
            "resend_api_url": "https://api.resend.com/emails",
            "resend_api_key": "test-key",
        }

    def test_actual_agency_name_is_kept_alongside_custom_report_brand(self):
        with patch("app.modules.alerts.router.complete_week", return_value={"start": "2026-11-02", "end": "2026-11-08"}):
            digest = self.digest("[Client KPI]")
        self.assertEqual(digest.brand_name, "Client Insights")
        self.assertEqual(digest.agency_name, "North Star Agency")
        self.assertEqual(digest.brand_logo_url, self.agency.logo_url)
        self.assertEqual(
            digest.subject,
            "[Client KPI] North Star Agency Weekly Intelligence - Smith Dental - 2026-11-02 to 2026-11-08",
        )
        self.assertNotIn("Old Agency Name", digest.subject)

    def test_test_email_subject_and_bodies_include_agency_and_client(self):
        branding = get_weekly_report_branding(self.db, self.client.owner_user_id)
        digest = build_weekly_report_test_digest(None, branding["brand_name"], branding)
        self.assertIn("North Star Agency", digest.subject)
        self.assertIn("Smith Dental", digest.subject)
        for builder in (
            email_delivery.build_weekly_report_email_text,
            email_delivery.build_weekly_report_email_html,
        ):
            self.assertIn("Prepared for Smith Dental by North Star Agency", builder(digest))

    def test_sender_keeps_verified_platform_address_with_punctuation_and_unicode(self):
        self.agency.name = "Agence Nord, Inc. \u00c9quipe"
        self.db.commit()
        digest = self.digest()
        for provider in ("smtp", "resend"):
            message = email_delivery.build_weekly_report_email_message(
                digest, "client@example.com", self.email_settings(provider),
            )
            self.assertEqual(
                parseaddr(str(message["From"])),
                (f"{self.agency.name} via Decisionate", "alerts@decisionate.ca"),
            )

    def test_both_transports_preserve_agency_sender_subject_and_bodies(self):
        digest = self.digest()
        for provider in ("smtp", "resend"):
            with self.subTest(provider=provider), patch.object(
                email_delivery, "get_platform_email_settings",
                return_value=self.email_settings(provider),
            ), patch.object(email_delivery.smtplib, "SMTP") as smtp, patch.object(
                email_delivery, "urlopen",
            ) as urlopen:
                smtp.return_value.__enter__.return_value.send_message.return_value = {}
                urlopen.return_value.__enter__.return_value.status = 200
                result = email_delivery.send_weekly_report_email(digest)
            self.assertEqual(result["delivered_count"], 1)
            if provider == "smtp":
                message = smtp.return_value.__enter__.return_value.send_message.call_args.args[0]
                subject = str(message["Subject"])
                sender = str(message["From"])
                text = message.get_body(preferencelist=("plain",)).get_content()
                html = message.get_body(preferencelist=("html",)).get_content()
            else:
                payload = json.loads(urlopen.call_args.args[0].data)
                subject, sender = payload["subject"], payload["from"]
                text, html = payload["text"], payload["html"]
            self.assertIn("North Star Agency", subject)
            self.assertIn("North Star Agency via Decisionate", sender)
            self.assertEqual(parseaddr(sender)[1], "alerts@decisionate.ca")
            for body in (text, html):
                self.assertIn("Prepared for Smith Dental by North Star Agency", body)
            self.assertIn(self.agency.logo_url, html)
            self.assertNotIn("/icons/decisionate-logo.png", html)
            self.assertNotIn('alt="Decisionate"', html)

    def test_agency_rename_applies_without_changing_client_settings(self):
        self.agency.name = "New Agency Name"
        self.db.commit()
        self.assertIn("New Agency Name", self.digest().subject)
        self.assertEqual(self.client.report_display_name, "Old Agency Name")

    def test_blank_report_brand_uses_agency_name(self):
        self.agency.report_display_name = "   "
        self.db.commit()
        digest = self.digest()
        self.assertEqual(digest.brand_name, "North Star Agency")
        self.assertEqual(digest.agency_name, "North Star Agency")

    def test_two_clients_keep_their_own_agency_identity_and_recipient(self):
        other_agency = Organization(name="Other Agency", owner_user_id="other-owner", logo_url="https://example.com/other-agency.png")
        other_client = Organization(name="Other Client", owner_user_id="other-owner:client:other")
        self.db.add_all([
            other_agency, other_client,
            AppUser(id="other-client-owner", email="other-client@example.com"),
        ])
        self.db.flush()
        self.db.add(OrganizationMember(
            organization_id=other_client.id,
            clerk_user_id="other-client-owner",
            role="client_owner",
        ))
        self.db.commit()
        for client, agency_name, recipient in (
            (self.client, "North Star Agency", "client@example.com"),
            (other_client, "Other Agency", "other-client@example.com"),
        ):
            branding = get_weekly_report_branding(self.db, client.owner_user_id)
            self.assertEqual(branding["agency_name"], agency_name)
            self.assertEqual(get_workspace_owner_email(self.db, client), recipient)
            digest = build_weekly_report_test_digest(None, branding["brand_name"], branding)
            html = email_delivery.build_weekly_report_email_html(digest)
            self.assertIn(branding["brand_logo_url"], html)
            self.assertNotIn("/icons/decisionate-logo.png", html)
            other_logo = other_agency.logo_url if client is self.client else self.agency.logo_url
            self.assertNotIn(other_logo, html)

    def test_agency_text_is_escaped_in_html_and_header_newlines_are_normalized(self):
        self.agency.name = "North <Star> & Agency\r\nTeam"
        self.db.commit()
        digest = self.digest()
        self.assertNotIn("\n", digest.subject)
        html = email_delivery.build_weekly_report_email_html(digest)
        self.assertIn("North &lt;Star&gt; &amp; Agency Team", html)
        self.assertNotIn("North <Star>", html)

    def test_unrelated_and_missing_agencies_are_not_used(self):
        self.db.add(Organization(name="Other Agency", owner_user_id="other-owner"))
        self.client.owner_user_id = "missing-owner:client:smith"
        self.db.commit()
        branding = get_weekly_report_branding(self.db, self.client.owner_user_id)
        self.assertEqual(branding["agency_name"], "")
        self.assertEqual(branding["brand_name"], "Decisionate")
        self.assertIsNone(branding["brand_logo_url"])
        digest = build_weekly_report_test_digest(None, branding["brand_name"], branding)
        self.assertNotIn("<img", email_delivery.build_weekly_report_email_html(digest))

    def test_client_owner_email_resolves_member_and_legacy_owner_role(self):
        for role in ("client_owner", "client", "owner"):
            self.owner.role = role
            self.db.commit()
            self.assertEqual(get_workspace_owner_email(self.db, self.client), "client@example.com")

    def test_client_owner_email_can_use_linked_identity(self):
        self.db.get(AppUser, "client-owner").email = None
        self.db.add(AuthIdentity(
            user_id="client-owner", provider="clerk", subject="external-client",
            email="identity@example.com",
        ))
        self.db.commit()
        self.assertEqual(get_workspace_owner_email(self.db, self.client), "identity@example.com")

    def test_missing_client_owner_does_not_notify_agency_or_teammate(self):
        self.db.delete(self.owner)
        self.db.commit()
        self.assertIsNone(get_workspace_owner_email(self.db, self.client))

    def test_reauthorization_notice_uses_agency_name_and_client_owner(self):
        connection = SimpleNamespace(
            id=17, workspace_id=self.client.owner_user_id, user_id="agency-owner",
            source_type="quickbooks", display_name="Client QuickBooks",
            authorization_error="Authorization expired",
            authorization_notification_error=None,
            authorization_notification_sent_at=None,
        )
        with patch.object(
            authorization_notifications, "send_platform_system_email",
        ) as send:
            self.assertTrue(authorization_notifications.notify_workspace_owner_of_authorization_failure(self.db, connection))
            self.assertFalse(authorization_notifications.notify_workspace_owner_of_authorization_failure(self.db, connection))
        send.assert_called_once()
        recipient, subject, body = send.call_args.args
        self.assertEqual(recipient, "client@example.com")
        self.assertIn("North Star Agency", subject)
        self.assertNotIn("Decisionate", subject)
        self.assertNotIn("Decisionate", body)
        self.assertIn("Smith Dental is managed by North Star Agency", body)
        self.assertEqual(send.call_args.kwargs["sender_name"], "North Star Agency via Decisionate")
        self.assertEqual(send.call_args.kwargs["branding"], get_client_email_branding(self.db, self.client))

    def test_import_failure_notifies_client_owner_once_until_reconnected(self):
        connection = DataSourceConnection(
            user_id="agency-owner", workspace_id=self.client.owner_user_id,
            source_type="quickbooks", display_name="Dental invoices", status="connected",
        )
        self.db.add(connection)
        self.db.flush()
        job = DataIngestionJob(user_id=connection.user_id, workspace_id=connection.workspace_id,
                               connection_id=connection.id, status="running")
        self.db.add(job)
        self.db.commit()
        with patch.object(authorization_notifications, "send_platform_system_email") as send:
            for message in ("Token expired: private-provider-detail", "Authorization revoked"):
                datasets._persist_ingestion_job_failure(
                    self.db, job.id, ConnectorUnavailable(message), mark_authorization_failure=True,
                )
            send.assert_called_once()
            recipient, subject, body = send.call_args.args
            self.assertEqual(recipient, "client@example.com")
            self.assertIn("North Star Agency", subject)
            self.assertIn("Dental invoices", body)
            self.assertNotIn("private-provider-detail", body)
            self.assertIn("workspace_id=agency-owner%3Aclient%3Asmith", body)
            self.assertIsNotNone(connection.authorization_notification_sent_at)
            self.assertEqual(job.status, "failed")
            self.assertEqual(connection.status, "draft")
            connection.authorization_error = connection.authorization_notification_error = None
            connection.authorization_error_at = connection.authorization_notification_sent_at = None
            connection.status = "connected"
            self.db.commit()
            datasets._persist_ingestion_job_failure(
                self.db, job.id, ConnectorUnavailable("Token expired"), mark_authorization_failure=True,
            )
            self.assertEqual(send.call_count, 2)
            self.assertNotEqual(send.call_args_list[0].kwargs["idempotency_key"], send.call_args_list[1].kwargs["idempotency_key"])

    def test_missing_client_owner_does_not_redirect_failed_delivery_to_agency(self):
        self.db.delete(self.owner)
        self.db.commit()
        connection = SimpleNamespace(
            id=17, workspace_id=self.client.owner_user_id, user_id="agency-owner",
            source_type="quickbooks", authorization_error="Authorization expired",
        )
        with patch.object(authorization_notifications, "send_platform_system_email") as send:
            self.assertFalse(authorization_notifications.notify_workspace_owner_of_authorization_failure(self.db, connection))
            send.assert_not_called()

    def test_scheduler_retries_failed_email_with_same_delivery_key(self):
        connection = DataSourceConnection(
            user_id="agency-owner", workspace_id=self.client.owner_user_id, source_type="quickbooks",
            display_name="Dental invoices", status="connected",
        )
        self.db.add(connection)
        self.db.commit()
        with (
            self.assertLogs(authorization_notifications.logger, level="WARNING"),
            patch.object(authorization_notifications, "send_platform_system_email",
                         side_effect=[RuntimeError("Mail unavailable"), None]) as send,
        ):
            datasets.record_scheduled_connector_failure(
                self.db, connection, ConnectorUnavailable("QuickBooks authorization has expired"), [],
            )
            self.assertIsNone(connection.authorization_notification_sent_at)
            for _ in range(2):
                datasets.queue_due_source_connection(self.db, connection, None, utc_now())
            self.assertIsNotNone(connection.authorization_notification_sent_at)
            self.assertEqual(send.call_count, 2)
            self.assertEqual(send.call_args_list[0].kwargs["idempotency_key"],
                             send.call_args_list[1].kwargs["idempotency_key"])

    def test_client_portal_applies_only_to_managed_client_not_independent_workspace(self):
        agency_portal = PortalContext("abc", "agency-owner", "north.decisionate.app",
                                      {"name": "North Portal", "logo_url": self.agency.logo_url,
                                       "support_email": "support@example.com"}, True)
        with (
            portal_scope(agency_portal),
            patch.object(authorization_notifications, "portal_for_workspace", return_value=agency_portal) as resolve,
            patch.object(email_delivery, "get_platform_email_settings", return_value=self.email_settings("smtp")),
            patch.object(email_delivery, "_send_platform_message") as send,
        ):
            for org, address, name in (
                (self.client, "client@example.com", "North Portal"),
                (self.agency, "agency@example.com", "Decisionate"),
                (self.client, "client@example.com", "Decisionate"),
            ):
                if org is self.client and name == "Decisionate":
                    org.agency_detached_at = utc_now()
                    self.db.commit()
                connection = SimpleNamespace(id=17, workspace_id=org.owner_user_id, user_id="agency-owner",
                    source_type="shopify", display_name="Store", authorization_error="Authorization expired")
                self.assertTrue(authorization_notifications.notify_workspace_owner_of_authorization_failure(self.db, connection))
                message = send.call_args.args[0]
                self.assertEqual(str(message["To"]), address)
                self.assertTrue(str(message["Subject"]).startswith(name + ":"))
                self.assertTrue(str(message["From"]).startswith(name))
                html = message.get_body(preferencelist=("html",)).get_content()
                if name == "Decisionate":
                    self.assertNotIn("north.decisionate.app", html)
                    self.assertNotIn(self.agency.logo_url, html)
                    self.assertIn("/icons/decisionate-logo.png", html)
                    self.assertIsNone(message.get("Reply-To"))
                else:
                    self.assertIn("https://north.decisionate.app/connections", html)
                    self.assertIn(self.agency.logo_url, html)
                    self.assertEqual(message["Reply-To"], "support@example.com")
            resolve.assert_called_once_with(self.db, self.client.owner_user_id)

    def test_agency_owner_report_keeps_decisionate_logo_not_agency_logo(self):
        branding = get_weekly_report_branding(self.db, self.agency.owner_user_id)
        digest = build_weekly_report_test_digest(None, branding["brand_name"], branding)
        html = email_delivery.build_weekly_report_email_html(digest)
        self.assertIn("/icons/decisionate-logo.png", html)
        self.assertNotIn(self.agency.logo_url, html)
        self.assertIsNone(get_client_email_branding(self.db, self.agency))

    def test_reauthorization_transport_keeps_only_managing_agency_logo(self):
        for provider in ("smtp", "resend"):
            connection = SimpleNamespace(id=17, workspace_id=self.client.owner_user_id, user_id="agency-owner",
                source_type="quickbooks", display_name="Client QuickBooks", authorization_error="Authorization expired",
                authorization_notification_error=None, authorization_notification_sent_at=None)
            with self.subTest(provider=provider), patch.object(email_delivery, "get_platform_email_settings",
                    return_value=self.email_settings(provider)), patch.object(email_delivery.smtplib, "SMTP") as smtp, patch.object(
                        email_delivery, "urlopen") as http:
                smtp.return_value.__enter__.return_value.send_message.return_value = {}
                http.return_value.__enter__.return_value.status = 200
                self.assertTrue(authorization_notifications.notify_workspace_owner_of_authorization_failure(self.db, connection))
                if provider == "smtp":
                    message = smtp.return_value.__enter__.return_value.send_message.call_args.args[0]
                    html = message.get_body(preferencelist=("html",)).get_content()
                    self.assertEqual(str(message["To"]), "client@example.com")
                else:
                    payload = json.loads(http.call_args.args[0].data)
                    html = payload["html"]
                    self.assertEqual(payload["to"], ["client@example.com"])
            self.assertIn(self.agency.logo_url, html)
            self.assertNotIn("/icons/decisionate-logo.png", html)

    def test_missing_managing_agency_never_injects_decisionate_into_client_notice(self):
        self.client.owner_user_id = "missing-owner:client:smith"
        self.db.commit()
        branding = get_client_email_branding(self.db, self.client)
        self.assertTrue(branding["is_managed_client"])
        self.assertIsNone(branding["brand_logo_url"])
        with patch.object(email_delivery, "get_platform_email_settings", return_value=self.email_settings("resend")), patch.object(
                email_delivery, "_send_platform_message") as send:
            email_delivery.send_platform_system_email("client@example.com", "Notice", "Body", branding=branding)
        html = send.call_args.args[0].get_body(preferencelist=("html",)).get_content()
        self.assertIn("Smith Dental", html)
        self.assertNotIn("<img", html)

    def test_maintenance_keeps_client_branding_and_owner_platform_branding(self):
        branding = platform_admin.maintenance_owner_email_branding(self.db)
        self.assertEqual(set(branding), {"agency@example.com", "client@example.com"})
        self.assertIsNone(branding["agency@example.com"])
        self.assertEqual(branding["client@example.com"]["brand_logo_url"], self.agency.logo_url)
        self.assertEqual(platform_admin.maintenance_owner_emails(self.db), sorted(branding))
        with patch.object(platform_admin, "send_platform_system_email") as send:
            result = platform_admin.send_maintenance_emails(sorted(branding), "Maintenance", "Body", recipient_branding=branding)
        self.assertEqual(result, (2, 0, None))
        calls = {call.args[0]: call.kwargs for call in send.call_args_list}
        self.assertEqual(calls["agency@example.com"], {})
        self.assertEqual(calls["client@example.com"]["branding"], branding["client@example.com"])
        self.assertEqual(calls["client@example.com"]["sender_name"], "North Star Agency via Decisionate")

    def test_maintenance_deduplicates_dual_role_owner_with_platform_brand(self):
        self.db.add(Organization(name="Own business", owner_user_id="client-owner"))
        self.db.commit()
        branding = platform_admin.maintenance_owner_email_branding(self.db)
        self.assertEqual(set(branding), {"agency@example.com", "client@example.com"})
        self.assertIsNone(branding["client@example.com"])

    def test_maintenance_publish_and_completion_pass_recipient_branding(self):
        PlatformMaintenanceNotice.__table__.create(self.engine)
        expected = platform_admin.maintenance_owner_email_branding(self.db)
        payload = platform_admin.PlatformAdminMaintenanceUpdate(message="Scheduled update", scheduled_at=utc_now())
        with patch.object(platform_admin, "SessionLocal", return_value=self.db), patch.object(platform_admin,
                "require_platform_admin", return_value=SimpleNamespace(user_id="agency-owner")), patch.object(platform_admin,
                "record_platform_admin_audit"), patch.object(platform_admin, "send_maintenance_emails", return_value=(2, 0, None)) as send:
            announcement = asyncio.run(platform_admin.update_platform_admin_maintenance(payload, SimpleNamespace()))
            completion = asyncio.run(platform_admin.complete_platform_admin_maintenance(SimpleNamespace()))
        self.assertEqual(announcement.email_sent_count, 2)
        self.assertEqual(completion.email_sent_count, 2)
        self.assertEqual(send.call_count, 2)
        for call in send.call_args_list:
            self.assertEqual(call.args[0], sorted(expected))
            self.assertEqual(call.kwargs["recipient_branding"], expected)

    def test_system_sender_override_preserves_platform_address_and_default_sender(self):
        with patch.object(
            email_delivery, "get_platform_email_settings",
            return_value=self.email_settings("resend"),
        ), patch.object(email_delivery, "_send_platform_message") as send:
            email_delivery.send_platform_system_email("client@example.com", "Notice", "Body", sender_name="North Star Agency via Decisionate")
            email_delivery.send_platform_system_email("client@example.com", "Notice", "Body")
        self.assertEqual(parseaddr(str(send.call_args_list[0].args[0]["From"])), ("North Star Agency via Decisionate", "alerts@decisionate.ca"))
        self.assertEqual(parseaddr(str(send.call_args_list[1].args[0]["From"])), ("Decisionate Alerts", "alerts@decisionate.ca"))


if __name__ == "__main__":
    unittest.main()
