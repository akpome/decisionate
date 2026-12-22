import json
import unittest
from datetime import timedelta
from unittest.mock import patch

from app.db.models import AppUser, AuthIdentity, DataSourceConnection, Organization, OrganizationInvite, OrganizationMember, PlatformAdminRole, WorkspaceSubscription, utc_now
from app.modules import platform_admin
from tests import test_client_invitations as invitations


class AccountDirectoriesTests(unittest.TestCase):
    headers = invitations.ClientInvitationFlowTests.headers

    def setUp(self):
        invitations.ClientInvitationFlowTests.setUp(self)
        for value in (patch.object(platform_admin, "SessionLocal", self.Session),
                      patch.object(platform_admin, "configured_platform_admin_references", return_value=set()),
                      patch.object(platform_admin, "configured_platform_admin_emails", return_value=set())):
            value.start()
            self.addCleanup(value.stop)
        self.reattached = "other:client:reattached"
        self.detached = "agency:client:detached"
        self.pending = "agency:client:pending"
        with self.Session() as db:
            db.get(AppUser, "client").display_name = "Client Owner"
            db.query(AuthIdentity).filter_by(user_id="client").one().email = "actual-owner@example.test"
            db.add_all([
                AppUser(id="operator", email="operator@example.test"),
                AppUser(id="limited", email="limited@example.test"),
                AppUser(id="other", email="other@example.test"),
                AppUser(id="collaborator", email="worker@example.test"),
                AppUser(id="reattached-owner", email="reattached@example.test"),
                AppUser(id="detached-owner", email="detached@example.test"),
                AppUser(id="other-owner", email="other-owner@example.test"),
                AppUser(id="professional", email="pro@example.test"),
                AppUser(id="agency-staff", email="staff@example.test"),
                AppUser(id="unassigned", email="unassigned@example.test"),
                AppUser(id=self.workspace),  # legacy synthetic namespace, not a login
                PlatformAdminRole(user_id="operator"),
                PlatformAdminRole(user_id="limited", permissions=json.dumps(["users"])),
                Organization(id=5, name="Reattached Shop", owner_user_id=self.reattached, managing_agency_workspace_id="agency", is_paused=True),
                Organization(id=6, name="Detached Shop", owner_user_id=self.detached, agency_detached_at=utc_now(), business_type="business"),
                Organization(id=7, name="Pending Shop", owner_user_id=self.pending),
                Organization(id=8, name="Professional Shop", owner_user_id="professional", business_type="business"),
                OrganizationMember(organization_id=1, clerk_user_id="agency-staff", role="member"),
                OrganizationMember(organization_id=2, clerk_user_id="client", role="client"),
                OrganizationMember(organization_id=2, clerk_user_id="collaborator", role="client_user"),
                OrganizationMember(organization_id=2, clerk_user_id="agency", role="owner"),
                OrganizationMember(organization_id=2, clerk_user_id=self.workspace, role="owner"),
                OrganizationMember(organization_id=4, clerk_user_id="other-owner", role="client_owner"),
                OrganizationMember(organization_id=5, clerk_user_id="reattached-owner", role="owner"),
                OrganizationMember(organization_id=5, clerk_user_id="collaborator", role="member"),
                OrganizationMember(organization_id=6, clerk_user_id="detached-owner", role="client_owner"),
                OrganizationInvite(organization_id=7, email="pending@example.test", role="client_owner", status="pending"),
                WorkspaceSubscription(workspace_id="professional", plan="professional", status="active"),
                WorkspaceSubscription(workspace_id="other", plan="agency", status="active", current_period_end=utc_now() + timedelta(days=30)),
                WorkspaceSubscription(workspace_id=self.detached, plan="professional", status="active"),
                DataSourceConnection(user_id="agency", workspace_id=self.workspace, source_type="shopify", display_name="Shop", status="connected", connection_config='{"secret":"do-not-expose"}', last_synced_at=utc_now()),
                DataSourceConnection(user_id="client", workspace_id=self.workspace, source_type="shopify", display_name="Second shop", status="connected"),
                DataSourceConnection(user_id="client", workspace_id=self.workspace, source_type="meta_ads", display_name="Draft ads", status="draft"),
                DataSourceConnection(user_id="agency", workspace_id=None, source_type="google_ads", display_name="Legacy ads", status="connected"),
                DataSourceConnection(user_id="other-owner", workspace_id="other:client:one", source_type="xero", display_name="Accounting", status="connected"),
            ])
            db.commit()

    def get(self, path, actor="operator", workspace=None):
        self.actor, self.email = actor, actor + "@example.test"
        return self.client.get(path, headers=self.headers(workspace))

    def test_agency_sees_its_current_client_members_without_business_data_access(self):
        response = self.get("/organizations/client-roster", "agency")
        self.assertEqual(response.status_code, 200, response.text)
        roster = {row["workspace_id"]: row for row in response.json()}
        self.assertEqual(set(roster), {self.workspace, self.reattached, self.pending})
        self.assertEqual({(p["role"], p["email"], p["status"]) for p in roster[self.workspace]["people"]}, {
            ("client_owner", "actual-owner@example.test", "joined"), ("client_user", "worker@example.test", "joined"),
        })
        self.assertTrue(roster[self.reattached]["is_paused"])
        self.assertEqual({p["role"] for p in roster[self.reattached]["people"]}, {"client_owner", "client_user"})
        self.assertEqual(roster[self.pending]["people"], [{"email": "pending@example.test", "name": None, "role": "client_owner", "status": "invited"}])
        self.assertEqual(self.get("/organizations/members", "agency", self.workspace).status_code, 403)
        other = self.get("/organizations/client-roster", "other")
        self.assertEqual(other.status_code, 200, other.text)
        self.assertEqual([row["workspace_id"] for row in other.json()], ["other:client:one"])
        for actor, workspace in (("client", self.workspace), ("collaborator", self.workspace), ("agency-staff", "agency"), ("professional", None)):
            self.assertEqual(self.get("/organizations/client-roster", actor, workspace).status_code, 403)

    def test_platform_admin_users_are_complete_searchable_and_paginated(self):
        response = self.get("/admin/users?limit=200")
        self.assertEqual(response.status_code, 200, response.text)
        users = {row["clerk_user_id"]: row for row in response.json()}
        self.assertNotIn(self.workspace, users)
        self.assertNotIn(self.pending, users)
        self.assertTrue({"agency", "professional", "client", "collaborator", "reattached-owner", "detached-owner", "other-owner", "unassigned", "operator"} <= set(users))
        self.assertEqual(users["client"]["email"], "actual-owner@example.test")
        self.assertEqual(users["client"]["roles"], ["client_owner"])
        self.assertTrue(users["reattached-owner"]["owner"])
        self.assertEqual(users["detached-owner"]["account_types"], ["professional"])
        self.assertEqual(users["detached-owner"]["roles"], ["owner"])
        self.assertEqual(users["collaborator"]["organization_count"], 2)
        self.assertEqual({(profile["workspace_name"], profile["account_name"], profile["role"]) for profile in users["collaborator"]["account_profiles"]}, {
            ("Client Shop", "North Star Agency", "client_user"), ("Reattached Shop", "North Star Agency", "client_user"),
        })
        self.assertEqual([row["clerk_user_id"] for row in self.get("/admin/users?search=agency+client+user").json()], ["collaborator"])
        pages = []
        for offset in range(0, len(users), 3):
            pages.extend(row["clerk_user_id"] for row in self.get(f"/admin/users?limit=3&offset={offset}").json())
        self.assertEqual(pages, sorted(users))
        self.assertEqual(self.get("/admin/users", "agency").status_code, 403)
        self.assertEqual(self.get("/admin/users", "limited").status_code, 200)
        self.assertEqual(self.get("/admin/organizations", "limited").status_code, 403)

    def test_workspaces_show_real_owners_and_metadata_only_connector_inventory(self):
        response = self.get("/admin/organizations")
        self.assertEqual(response.status_code, 200, response.text)
        workspaces = {row["owner_user_id"]: row for row in response.json()}
        client = workspaces[self.workspace]
        self.assertEqual((client["owner_account_id"], client["owner_email"], client["member_count"]), ("client", "actual-owner@example.test", 2))
        self.assertEqual(workspaces[self.reattached]["owner_account_id"], "reattached-owner")
        self.assertEqual(workspaces[self.detached]["owner_account_id"], "detached-owner")
        self.assertIsNone(workspaces[self.pending]["owner_account_id"])
        self.assertEqual(workspaces[self.pending]["member_count"], 0)
        self.assertEqual({(c["source_type"], c["status"], c["connection_count"]) for c in client["connectors"]}, {("shopify", "connected", 2), ("meta_ads", "draft", 1)})
        self.assertEqual([c["source_type"] for c in workspaces["agency"]["connectors"]], ["google_ads"])
        self.assertEqual([c["source_type"] for c in workspaces["other:client:one"]["connectors"]], ["xero"])
        self.assertEqual(workspaces["professional"]["connectors"], [])
        self.assertNotIn("do-not-expose", response.text)
        self.assertNotIn("connection_config", response.text)
        members = self.get("/admin/organizations/2/members")
        self.assertEqual(members.status_code, 200, members.text)
        self.assertEqual({(row["clerk_user_id"], row["role"]) for row in members.json()}, {("client", "client_owner"), ("collaborator", "client_user")})
        owner = next(row for row in members.json() if row["role"] == "client_owner")
        self.assertEqual(self.client.patch(f"/admin/organizations/2/members/{owner['id']}", headers=self.headers(), json={"role": "member"}).status_code, 400)
        self.assertEqual(self.client.delete(f"/admin/organizations/2/members/{owner['id']}", headers=self.headers()).status_code, 400)

    def test_inventory_distinguishes_reconnect_requirements_from_unused_drafts(self):
        with self.Session() as db:
            db.add_all([
                DataSourceConnection(user_id="client", workspace_id=self.workspace, source_type="shopify", display_name="Needs reconnect", status="draft", authorization_error="private-provider-error", authorization_error_at=utc_now()),
                DataSourceConnection(user_id="client", workspace_id=self.workspace, source_type="shopify", display_name="New shop", status="draft", authorization_error=" "),
                DataSourceConnection(user_id="professional", workspace_id=None, source_type="shopify", display_name="Legacy shop", status="connected"),
                DataSourceConnection(user_id="professional", workspace_id="missing-workspace", source_type="shopify", display_name="Orphaned connection", status="connected"),
            ])
            db.commit()
        response = self.get("/admin/organizations")
        self.assertEqual(response.status_code, 200, response.text)
        workspaces = {row["owner_user_id"]: row["connectors"] for row in response.json()}
        groups = {(c["source_type"], c["status"]): (c["connection_count"], c["reconnect_required_count"]) for c in workspaces[self.workspace]}
        self.assertEqual(groups["shopify", "connected"], (2, 0))
        self.assertEqual(groups["shopify", "draft"], (2, 1))
        self.assertEqual(groups["meta_ads", "draft"], (1, 0))
        self.assertEqual(workspaces["professional"][0]["connection_count"], 1)
        self.assertNotIn("private-provider-error", response.text)
        self.assertNotIn("authorization_error", response.text)
        self.assertNotIn("connection_config", response.text)


if __name__ == "__main__":
    unittest.main()
