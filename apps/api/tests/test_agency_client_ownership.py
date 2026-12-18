import unittest
from datetime import timedelta
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from sqlalchemy import create_engine, text

from app.db.models import AgencyClientInvitation, AppUser, Dataset, Organization, OrganizationInvite, OrganizationMember, WorkspaceSubscription, utc_now
from app.modules.platform_admin import delete_internal_user_records
from app.modules.billing.lifecycle import get_subscription_for_workspace
from app.modules.organizations import agency_accounts, router
from app.modules.organizations.branding import get_managing_agency
from app.modules.workspace_lifecycle import require_workspace_active, workspace_is_paused
from tests import test_client_invitations as invitation_tests


class AgencyClientOwnershipTests(unittest.TestCase):
    headers = invitation_tests.ClientInvitationFlowTests.headers

    def setUp(self):
        invitation_tests.ClientInvitationFlowTests.setUp(self)
        for item in (patch.object(agency_accounts, "SessionLocal", self.Session), patch.object(agency_accounts, "send_platform_system_email")):
            value = item.start(); self.addCleanup(item.stop)
            if item.attribute == "send_platform_system_email": self.mail = value
        with self.Session() as db:
            db.add_all([
                OrganizationMember(organization_id=2, clerk_user_id="client", role="client_owner"),
                Dataset(id=21, file_name="kept.csv", file_path="manual_upload", row_count=2, column_count=1, user_id="client", workspace_id=self.workspace),
                WorkspaceSubscription(workspace_id="other", plan="agency", status="active", current_period_end=utc_now() + timedelta(days=30)),
            ]); db.commit()

    def detach(self):
        self.actor, self.email, self.verified = "agency", "agency@example.test", True
        return self.client.delete("/organizations/client-workspaces/2", headers=self.headers())

    def client_request(self, path, method="post", **kwargs):
        self.actor, self.email, self.verified = "client", "client@example.test", True
        return getattr(self.client, method)("/organizations/" + path, headers=self.headers(self.workspace), **kwargs)

    def invite(self, agency="other"):
        self.actor, self.email, self.verified = agency, agency + "@example.test", True
        response = self.client.post("/organizations/agency-invitations", headers=self.headers(), json={"email": "client@example.test"})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()["id"]

    def test_agency_removal_preserves_workspace_and_revokes_all_former_agency_access(self):
        response = self.detach(); self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual((response.json()["deleted"], response.json()["removed"]), (False, True))
        with self.Session() as db:
            organization = db.get(Organization, 2)
            self.assertEqual(organization.owner_user_id, self.workspace)
            self.assertIsNotNone(db.get(Dataset, 21)); self.assertEqual(db.query(OrganizationMember).count(), 1)
            self.assertTrue(organization.is_paused); self.assertFalse(organization.agency_owner_access_enabled)
            self.assertEqual(get_subscription_for_workspace(db, self.workspace).workspace_id, self.workspace)
            self.assertIsNone(get_managing_agency(db, organization))
        listing = self.client.get("/organizations/workspaces?include_managed_client_workspaces=true", headers=self.headers())
        self.assertFalse(any(item["id"] == 2 for item in listing.json()))
        for path in ("/datasets/21", "/organizations/invites"):
            self.assertEqual(self.client.get(path, headers=self.headers(self.workspace)).status_code, 403)
        self.assertEqual(self.detach().status_code, 403)

    def test_trial_restores_full_owner_access_to_the_same_data_and_cannot_restart(self):
        self.detach()
        response = self.client_request("independent-trial")
        self.assertEqual(response.status_code, 200, response.text)
        with self.Session() as db:
            organization = db.get(Organization, 2); subscription = get_subscription_for_workspace(db, self.workspace)
            self.assertEqual((subscription.plan, subscription.status), ("professional", "trialing"))
            self.assertFalse(organization.is_paused); self.assertIsNotNone(db.get(Dataset, 21))
            end = subscription.current_period_end
        self.assertEqual(self.client_request("independent-trial").status_code, 409)
        listing = self.client_request("workspaces", "get")
        workspace = next(item for item in listing.json() if item["id"] == 2)
        self.assertEqual(workspace["role"], "owner"); self.assertFalse(workspace["is_managed_client"])
        self.assertTrue(workspace["independent_trial_started"])
        with self.Session() as db: self.assertEqual(get_subscription_for_workspace(db, self.workspace).current_period_end, end)

    def test_accepted_client_owners_cannot_be_removed_or_demoted_by_an_agency(self):
        for method, path, payload in (("delete", "/organizations/members/1", None),
                                      ("patch", "/organizations/members/1", {"role": "member"})):
            response = getattr(self.client, method)(path, headers=self.headers(self.workspace if "/members/" in path else None), **({"json": payload} if payload else {}))
            self.assertEqual(response.status_code, 403, response.text)
        with self.Session() as db: self.assertIsNotNone(db.get(OrganizationMember, 1))

    def test_only_the_client_owner_can_delete_the_workspace_with_its_name_confirmed(self):
        denied = self.client.request("DELETE", "/organizations/workspace", headers=self.headers(self.workspace), json={"confirmation": "Client Shop"})
        self.assertEqual(denied.status_code, 403)
        with self.Session() as db:
            db.add(OrganizationMember(organization_id=2, clerk_user_id="collaborator", role="client_user"))
            db.commit()
        self.actor, self.email = "collaborator", "collaborator@example.test"
        denied = self.client.request("DELETE", "/organizations/workspace", headers=self.headers(self.workspace), json={"confirmation": "Client Shop"})
        self.assertEqual(denied.status_code, 403, denied.text)
        self.actor, self.email = "client", "client@example.test"
        for confirmation, code in (("wrong", 400), ("Client Shop", 200)):
            response = self.client.request("DELETE", "/organizations/workspace", headers=self.headers(self.workspace), json={"confirmation": confirmation})
            self.assertEqual(response.status_code, code, response.text)
        with self.Session() as db:
            self.assertIsNone(db.get(Organization, 2)); self.assertIsNone(db.get(Dataset, 21)); self.assertIsNotNone(db.get(Organization, 1))
            self.assertEqual(db.query(OrganizationMember).filter_by(organization_id=2).count(), 0)
            self.assertEqual(db.query(OrganizationInvite).filter_by(organization_id=2).count(), 0)
            self.assertEqual(db.query(WorkspaceSubscription).filter_by(workspace_id="agency").one().status, "active")

    def test_owner_contact_changes_from_pending_to_current_owner_only_in_the_agency_list(self):
        def client_row():
            result = self.client.get("/organizations/workspaces?include_managed_client_workspaces=true", headers=self.headers())
            self.assertEqual(result.status_code, 200, result.text)
            return next(row for row in result.json() if row["id"] == 2)

        with self.Session() as db:
            db.query(OrganizationMember).filter_by(organization_id=2).delete()
            db.commit()
        pending = client_row()
        self.assertFalse(pending["client_owner_accepted"])
        self.assertEqual(pending["client_owner_contact_email"], "client@example.test")
        self.actor, self.email = "client", "client@example.test"
        claimed = self.client.get("/organizations/workspaces", headers=self.headers())
        self.assertEqual(claimed.status_code, 200, claimed.text)
        with self.Session() as db:
            db.get(AppUser, "client").email = "current-owner@example.test"
            db.commit()
        self.actor, self.email = "agency", "agency@example.test"
        accepted = client_row()
        self.assertTrue(accepted["client_owner_accepted"])
        self.assertEqual(accepted["client_owner_contact_email"], "current-owner@example.test")
        self.assertEqual(self.client.get("/organizations/members", headers=self.headers(self.workspace)).status_code, 403)
        normal = self.client_request("workspaces", "get")
        self.assertTrue(all(row.get("client_owner_contact_email") is None for row in normal.json()))

    def test_deleting_an_owned_workspace_releases_the_email_for_a_new_invitation(self):
        with self.Session() as db:
            db.get(AppUser, "client").email = "client@example.test"
            db.commit()
        def create_replacement():
            self.actor, self.email = "agency", "agency@example.test"
            return self.client.post("/organizations/client-workspaces", headers=self.headers(),
                json={"name": "Replacement", "client_email": "client@example.test"})

        self.assertEqual(create_replacement().status_code, 409)
        self.actor, self.email = "client", "client@example.test"
        result = self.client.request("DELETE", "/organizations/workspace", headers=self.headers(self.workspace), json={"confirmation": "Client Shop"})
        self.assertEqual(result.status_code, 200, result.text)
        created = create_replacement()
        self.assertEqual(created.status_code, 200, created.text)
        self.assertEqual(created.json()["invitation_email_status"], "sent")

    def test_active_client_owner_can_share_once_with_a_verified_collaborator_and_revoke_access(self):
        def invite(email, role="client_user"):
            return self.client_request("invites", json={"email": email, "role": role})

        self.assertEqual(invite("client@example.test").status_code, 409)
        self.assertEqual(invite("no-owner@example.test", role="client_owner").status_code, 409)
        result = invite("collaborator@example.test")
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual(result.json()["email_status"], "sent")
        self.assertEqual(self.send.call_args.args[0], "collaborator@example.test")
        self.assertIn("workspace_id", self.send.call_args.args[2])
        self.assertEqual(invite("additional@example.test").status_code, 409)

        self.actor, self.email, self.verified = "collaborator", "collaborator@example.test", False
        self.assertEqual(self.client.get("/organizations/workspaces", headers=self.headers()).json(), [])
        self.verified = True
        result = self.client.get("/organizations/workspaces", headers=self.headers())
        self.assertEqual([(item["owner_user_id"], item["role"]) for item in result.json()], [(self.workspace, "client_user")])
        self.assertEqual(self.client.post("/organizations/invites", headers=self.headers(self.workspace),
                                         json={"email": "no-access@example.test", "role": "client_user"}).status_code, 403)
        self.assertEqual(self.client.get("/organizations/members", headers=self.headers(self.workspace)).status_code, 403)
        members = self.client_request("members", "get").json()
        collaborator = next(member for member in members if member["role"] == "client_user")
        self.assertEqual(self.client_request(f"members/{collaborator['id']}", "delete").status_code, 200)
        self.actor, self.email = "collaborator", "collaborator@example.test"
        self.assertEqual(self.client.get("/organizations/workspaces", headers=self.headers()).json(), [])

    def test_client_owner_can_grant_and_revoke_access_for_only_the_managing_agency_owner(self):
        path = "/organizations/agency-owner-access"
        with self.Session() as db:
            db.add(OrganizationMember(organization_id=2, clerk_user_id="collaborator", role="client_user"))
            db.commit()

        def agency_read(actor="agency"):
            self.actor, self.email = actor, actor + "@example.test"
            return self.client.get("/organizations/me", headers=self.headers(self.workspace))

        self.assertEqual(agency_read().status_code, 403)
        result = self.client_request("agency-owner-access", "patch", json={"enabled": True})
        self.assertEqual(result.status_code, 200, result.text)
        self.assertTrue(result.json()["agency_owner_access_enabled"])
        self.assertEqual(agency_read().json()["name"], "Client Shop")
        self.assertEqual(self.client.get("/organizations/members", headers=self.headers(self.workspace)).status_code, 403)
        for actor in ("agency", "collaborator", "other"):
            self.actor, self.email = actor, actor + "@example.test"
            denied = self.client.patch(path, headers=self.headers(self.workspace), json={"enabled": False})
            self.assertEqual(denied.status_code, 403, denied.text)
        self.assertEqual(agency_read("other").status_code, 403)
        self.assertEqual(agency_read().status_code, 200)

        result = self.client_request("agency-owner-access", "patch", json={"enabled": False})
        self.assertEqual(result.status_code, 200, result.text)
        self.assertFalse(result.json()["agency_owner_access_enabled"])
        self.assertEqual(agency_read().status_code, 403)
        with self.Session() as db:
            self.assertEqual(get_subscription_for_workspace(db, self.workspace).workspace_id, "agency")
            self.assertEqual(db.get(Organization, 2).owner_user_id, self.workspace)
            db.get(Organization, 2).is_paused = True
            db.commit()
        self.assertEqual(self.client_request("agency-owner-access", "patch", json={"enabled": True}).status_code, 403)

    def test_owner_of_linked_existing_workspace_can_change_agency_access(self):
        with self.Session() as db:
            db.add(Organization(id=9, name="Already established", owner_user_id="existing", managing_agency_workspace_id="agency"))
            db.commit()
        self.actor, self.email = "existing", "existing@example.test"
        enabled = self.client.patch("/organizations/agency-owner-access", headers=self.headers(), json={"enabled": True})
        self.assertEqual(enabled.status_code, 200, enabled.text)
        self.assertTrue(enabled.json()["agency_owner_access_enabled"])
        invalid = self.client.patch("/organizations/agency-owner-access", headers=self.headers(), json={"enabled": "false"})
        self.assertEqual(invalid.status_code, 422)
        self.assertEqual(self.client.post("/organizations/leave-agency", headers=self.headers()).status_code, 200)
        detached = self.client.patch("/organizations/agency-owner-access", headers=self.headers(), json={"enabled": True})
        self.assertEqual(detached.status_code, 403, detached.text)

    def test_new_agency_can_only_add_the_existing_workspace_after_verified_owner_approval(self):
        self.detach(); invitation = self.invite()
        self.assertEqual(self.mail.call_args.args[0], "client@example.test")
        before = self.client_request("agency-invitations", "get")
        self.assertEqual(before.json()[0]["id"], invitation)
        response = self.client_request(f"agency-invitations/{invitation}/accept")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertIsNone(response.json()["portal_origin"])
        with self.Session() as db:
            organization = db.get(Organization, 2)
            self.assertEqual(organization.managing_agency_workspace_id, "other")
            self.assertEqual(organization.owner_user_id, self.workspace)
            self.assertIsNotNone(db.get(Dataset, 21)); self.assertFalse(organization.agency_owner_access_enabled)
            self.assertEqual(get_subscription_for_workspace(db, self.workspace).workspace_id, "other")
        self.actor = "agency"
        self.assertEqual(self.client.get("/datasets/21", headers=self.headers(self.workspace)).status_code, 403)
        self.actor = "other"
        self.assertEqual(self.client.get("/datasets/21", headers=self.headers(self.workspace)).status_code, 403)
        listing = self.client.get("/organizations/workspaces?include_managed_client_workspaces=true", headers=self.headers())
        self.assertTrue(any(item["id"] == 2 for item in listing.json()))
        self.assertEqual(self.client_request(f"agency-invitations/{invitation}/accept").status_code, 409)

    def test_old_agency_can_reinvite_but_cannot_reclaim_the_workspace_without_consent(self):
        self.detach(); invitation = self.invite("agency")
        body = self.mail.call_args.args[2]
        url = urlsplit(next(word for word in body.split() if word.startswith("https://")))
        self.assertEqual((url.hostname, url.path), ("app.example.test", "/sign-in"))
        self.assertEqual(parse_qs(url.query)["redirect_url"], ["/settings"])
        self.assertIn("Under Agency invitations, choose Join agency or Decline", body)
        with self.Session() as db: self.assertIsNone(db.get(Organization, 2).managing_agency_workspace_id)
        available = self.client_request("agency-invitations", "get")
        self.assertEqual(available.json(), [{"id": invitation, "agency_name": "North Star Agency"}])
        self.assertEqual(self.client_request(f"agency-invitations/{invitation}/accept").status_code, 200)
        listing = self.client_request("workspaces", "get").json()
        client_workspace = next(item for item in listing if item["id"] == 2)
        self.assertEqual(client_workspace["owner_user_id"], self.workspace)
        self.assertFalse(client_workspace["agency_removed"])
        self.assertFalse(client_workspace["is_paused"])
        with self.Session() as db:
            self.assertEqual(db.get(Organization, 2).managing_agency_workspace_id, "agency")
            self.assertFalse(db.get(Organization, 2).agency_owner_access_enabled)
            self.assertEqual(db.get(Dataset, 21).workspace_id, self.workspace)
            require_workspace_active(self.workspace, db)

    def test_normal_client_creation_reinvites_a_detached_owner_without_new_workspace_or_billing(self):
        self.assertEqual(self.client_request("leave-agency").status_code, 200)
        with self.Session() as db:
            db.get(AppUser, "client").email = "client@example.test"
            db.commit()
            original_count = db.query(Organization).count()
            owner_memberships = db.query(OrganizationMember).count()
        self.actor, self.email = "agency", "agency@example.test"
        with patch.object(router, "add_deferred_client_workspace_capacity") as add_capacity:
            result = self.client.post("/organizations/client-workspaces", headers=self.headers(), json={"name": "Do not replace original", "client_email": " CLIENT@example.test "})
            self.assertEqual(result.status_code, 200, result.text)
            add_capacity.assert_not_called()
        data = result.json()
        self.assertTrue(data["existing_workspace_invitation"])
        self.assertEqual(data["email_status"], "sent")
        self.send.assert_not_called()
        self.assertEqual(self.mail.call_args.args[0], "client@example.test")
        sign_in = urlsplit(next(word for word in self.mail.call_args.args[2].split() if word.startswith("https://")))
        destination = urlsplit(parse_qs(sign_in.query)["redirect_url"][0])
        self.assertEqual(destination.path, "/settings")
        self.assertEqual(parse_qs(destination.query)["workspace_id"], [self.workspace])
        with self.Session() as db:
            self.assertEqual(db.query(Organization).count(), original_count)
            self.assertEqual(db.get(Organization, 2).name, "Client Shop")
            self.assertIsNone(db.get(Organization, 2).managing_agency_workspace_id)
            self.assertEqual(db.query(OrganizationMember).count(), owner_memberships)
            self.assertEqual(db.get(AgencyClientInvitation, data["id"]).organization_id, 2)
            self.assertEqual(db.get(AgencyClientInvitation, data["id"]).status, "pending")
        listing = self.client.get("/organizations/workspaces?include_managed_client_workspaces=true", headers=self.headers())
        self.assertFalse(any(item["id"] == 2 for item in listing.json()))
        self.assertEqual(self.client.get("/datasets/21", headers=self.headers(self.workspace)).status_code, 403)
        self.assertEqual(self.client_request("agency-invitations", "get").json()[0]["id"], data["id"])
        self.assertEqual(self.client_request(f"agency-invitations/{data['id']}/accept").status_code, 200)
        with self.Session() as db:
            self.assertEqual(db.get(Organization, 2).managing_agency_workspace_id, "agency")
            self.assertFalse(db.get(Organization, 2).is_paused)
            self.assertFalse(db.get(Organization, 2).agency_owner_access_enabled)
            self.assertEqual(db.get(Dataset, 21).workspace_id, self.workspace)
        self.actor, self.email = "other", "other@example.test"
        linked = self.client.post("/organizations/client-workspaces", headers=self.headers(), json={"name": "Duplicate", "client_email": "client@example.test"})
        self.assertEqual(linked.status_code, 409, linked.text)
        # Reinviting just after a second unlink is a new consent request, not
        # a retry of the previously accepted delivery.
        self.assertEqual(self.client_request("leave-agency").status_code, 200)
        self.actor, self.email = "agency", "agency@example.test"
        again = self.client.post("/organizations/client-workspaces", headers=self.headers(), json={"name": "Client Shop", "client_email": "client@example.test"})
        self.assertEqual(again.status_code, 200, again.text)
        self.assertTrue(again.json()["existing_workspace_invitation"])
        self.assertEqual(again.json()["id"], data["id"])

    def test_normal_creation_cannot_reinvite_a_detached_member_or_independently_subscribed_owner(self):
        self.detach()
        with self.Session() as db:
            db.get(AppUser, "client").email = "client@example.test"
            db.add(AppUser(id="member", email="member@example.test"))
            db.add(OrganizationMember(organization_id=2, clerk_user_id="member", role="client_user"))
            subscription = db.query(WorkspaceSubscription).filter_by(workspace_id=self.workspace).one()
            subscription.status, subscription.provider_subscription_id = "active", "sub_independent"
            subscription.current_period_end = utc_now() + timedelta(days=30)
            db.commit()
        for email in ("client@example.test", "member@example.test"):
            result = self.client.post("/organizations/client-workspaces", headers=self.headers(), json={"name": "Duplicate", "client_email": email})
            self.assertEqual(result.status_code, 409, result.text)
        self.mail.assert_not_called()
        self.send.assert_not_called()

    def test_active_independent_trial_requires_the_explicit_existing_workspace_flow(self):
        self.detach()
        self.assertEqual(self.client_request("independent-trial").status_code, 200)
        with self.Session() as db:
            db.get(AppUser, "client").email = "client@example.test"
            db.commit()
        self.actor, self.email = "agency", "agency@example.test"
        result = self.client.post("/organizations/client-workspaces", headers=self.headers(), json={"name": "Client Shop", "client_email": "client@example.test"})
        self.assertEqual(result.status_code, 409, result.text)
        self.assertIn("Link an existing workspace", result.json()["detail"])
        self.mail.assert_not_called()

    def test_targeted_reconnection_cannot_be_accepted_for_a_different_workspace(self):
        self.detach()
        with self.Session() as db:
            db.get(AppUser, "client").email = "client@example.test"
            db.commit()
        result = self.client.post("/organizations/client-workspaces", headers=self.headers(), json={"name": "Client Shop", "client_email": "client@example.test"})
        self.assertEqual(result.status_code, 200, result.text)
        invitation_id = result.json()["id"]
        other_workspace = "other:client:detached-two"
        with self.Session() as db:
            db.add(Organization(id=5, name="Another workspace", owner_user_id=other_workspace, agency_detached_at=utc_now()))
            db.add(OrganizationMember(organization_id=5, clerk_user_id="client", role="client_owner"))
            db.commit()
        self.actor, self.email = "client", "client@example.test"
        self.assertEqual(self.client.get("/organizations/agency-invitations", headers=self.headers(other_workspace)).json(), [])
        for action in ("accept", "decline"):
            response = self.client.post(f"/organizations/agency-invitations/{invitation_id}/{action}", headers=self.headers(other_workspace))
            self.assertEqual(response.status_code, 404, response.text)
        self.assertEqual(self.client_request(f"agency-invitations/{invitation_id}/accept").status_code, 200)

    def test_other_users_and_unverified_addresses_cannot_accept_an_invitation(self):
        self.detach(); invitation = self.invite()
        self.actor, self.email = "agency", "client@example.test"
        response = self.client.post(f"/organizations/agency-invitations/{invitation}/accept", headers=self.headers(self.workspace))
        self.assertEqual(response.status_code, 403)
        self.actor, self.email, self.verified = "client", "wrong@example.test", True
        response = self.client.post(f"/organizations/agency-invitations/{invitation}/accept", headers=self.headers(self.workspace))
        self.assertEqual(response.status_code, 404)
        self.email, self.verified = "client@example.test", False
        with patch.object(agency_accounts, "get_auth_jwks_url", return_value=None):
            response = self.client.post(f"/organizations/agency-invitations/{invitation}/accept", headers=self.headers(self.workspace))
        self.assertEqual(response.status_code, 403)

    def test_declining_or_full_agency_capacity_preserves_independent_ownership(self):
        self.detach(); invitation = self.invite()
        with patch.object(agency_accounts, "get_client_workspace_limit", return_value=1):
            response = self.client_request(f"agency-invitations/{invitation}/accept")
        self.assertEqual(response.status_code, 409)
        self.assertEqual(self.client_request(f"agency-invitations/{invitation}/decline").status_code, 200)
        with self.Session() as db:
            self.assertEqual(db.get(AgencyClientInvitation, invitation).status, "declined")
            self.assertIsNone(db.get(Organization, 2).managing_agency_workspace_id)

    def test_a_trial_cannot_be_reset_by_joining_and_leaving_an_agency(self):
        self.detach(); self.assertEqual(self.client_request("independent-trial").status_code, 200)
        invitation = self.invite("agency")
        self.assertEqual(self.client_request(f"agency-invitations/{invitation}/accept").status_code, 200)
        self.detach(); self.assertEqual(self.client_request("independent-trial").status_code, 409)

    def test_client_ownership_cannot_be_removed_to_restore_agency_deletion_rights(self):
        self.actor, self.email = "client", "client@example.test"
        response = self.client.delete("/organizations/members/1", headers=self.headers(self.workspace))
        self.assertEqual(response.status_code, 400)
        response = self.detach()
        self.assertFalse(response.json()["deleted"])

    def test_accepted_ownership_remains_protected_if_legacy_membership_is_missing(self):
        with self.Session() as db:
            db.get(Organization, 2).client_owner_accepted_at = utc_now()
            db.query(OrganizationMember).filter_by(organization_id=2).delete()
            db.commit()
        response = self.detach()
        self.assertEqual(response.status_code, 200, response.text)
        self.assertFalse(response.json()["deleted"])
        with self.Session() as db:
            self.assertIsNotNone(db.get(Organization, 2))
            self.assertIsNotNone(db.get(Dataset, 21))

    def test_expired_independent_trials_keep_settings_but_block_analysis(self):
        self.detach(); self.client_request("independent-trial")
        with self.Session() as db:
            get_subscription_for_workspace(db, self.workspace).current_period_end = utc_now() - timedelta(days=1)
            db.commit()
        self.assertEqual(self.client.get("/datasets/21", headers=self.headers(self.workspace)).status_code, 402)
        self.assertEqual(self.client_request("me", "get").status_code, 200)
        with self.Session() as db:
            self.assertTrue(workspace_is_paused(db, self.workspace))

    def test_paying_directly_restores_access_without_starting_the_trial(self):
        self.detach()
        with self.Session() as db:
            self.assertTrue(workspace_is_paused(db, self.workspace))
            subscription = get_subscription_for_workspace(db, self.workspace)
            subscription.status = "active"
            subscription.provider_subscription_id = "sub_independent"
            subscription.current_period_end = utc_now() + timedelta(days=30)
            db.commit()
            require_workspace_active(self.workspace, db)
            self.assertFalse(workspace_is_paused(db, self.workspace))
        listing = self.client_request("workspaces", "get")
        workspace = next(item for item in listing.json() if item["id"] == 2)
        self.assertFalse(workspace["is_paused"])
        self.assertFalse(workspace["independent_trial_started"])

    def test_deleting_an_agency_account_does_not_delete_accepted_client_workspaces(self):
        with self.Session() as db:
            db.get(Dataset, 21).user_id = "agency"
            delete_internal_user_records(db, "agency")
            db.commit()
            self.assertIsNone(db.get(Organization, 1))
            self.assertIsNotNone(db.get(Organization, 2)); self.assertIsNotNone(db.get(Dataset, 21))
            self.assertIsNotNone(db.get(Organization, 2).agency_detached_at)

    def test_an_independent_paid_subscription_must_be_canceled_before_joining_or_deleting(self):
        self.detach(); invitation = self.invite()
        with self.Session() as db:
            subscription = db.query(WorkspaceSubscription).filter_by(workspace_id=self.workspace).one()
            subscription.provider_subscription_id, subscription.status = "sub_existing", "active"
            subscription.current_period_end = utc_now() + timedelta(days=30)
            db.commit()
        self.assertEqual(self.client_request(f"agency-invitations/{invitation}/accept").status_code, 409)
        self.actor, self.email = "client", "client@example.test"
        response = self.client.request("DELETE", "/organizations/workspace", headers=self.headers(self.workspace), json={"confirmation": "Client Shop"})
        self.assertEqual(response.status_code, 409)


class AgencyOwnershipMigrationTests(unittest.TestCase):
    def test_legacy_accepted_owners_are_protected_without_restoring_removed_agencies(self):
        engine = create_engine("sqlite://")
        self.addCleanup(engine.dispose)
        with engine.begin() as connection:
            connection.execute(text("CREATE TABLE organizations (id INTEGER PRIMARY KEY, owner_user_id VARCHAR)"))
            connection.execute(text("CREATE TABLE organization_members (organization_id INTEGER, role VARCHAR)"))
            connection.execute(text("CREATE TABLE organization_invites (organization_id INTEGER, status VARCHAR, role VARCHAR)"))
            connection.execute(text("INSERT INTO organizations VALUES (1, 'agency:client:accepted'), (2, 'agency:client:pending'), (3, 'agency:client:legacy')"))
            connection.execute(text("INSERT INTO organization_members VALUES (1, 'client_owner')"))
            connection.execute(text("INSERT INTO organization_invites VALUES (2, 'pending', 'client_owner'), (3, 'accepted', 'client')"))
        from app.db import legacy_schema

        with patch.object(legacy_schema, "engine", engine):
            legacy_schema.ensure_agency_relationship_columns()
            with engine.begin() as connection:
                rows = connection.execute(text("SELECT id, client_owner_accepted_at FROM organizations ORDER BY id")).all()
                self.assertIsNotNone(rows[0][1])
                self.assertIsNone(rows[1][1])
                self.assertIsNotNone(rows[2][1])
                connection.execute(text("UPDATE organizations SET agency_detached_at = '2026-11-12', independent_trial_started_at = '2026-11-12' WHERE id = 1"))
            legacy_schema.ensure_agency_relationship_columns()
        with engine.connect() as connection:
            row = connection.execute(text("SELECT managing_agency_workspace_id, agency_detached_at, independent_trial_started_at, client_owner_accepted_at FROM organizations WHERE id = 1")).one()
            self.assertEqual(tuple(row[:3]), (None, '2026-11-12', '2026-11-12'))
            self.assertEqual(row[3], rows[0][1])


if __name__ == "__main__": unittest.main()
