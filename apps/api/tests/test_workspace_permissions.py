import unittest
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import HTTPException

from app.modules.auth_context import AuthContext
from app.modules.datasets.services.auth import (
    auth_context_cache_key,
    require_workspace_data_manager,
    require_workspace_connection_viewer,
)
from app.modules.alerts.router import require_weekly_report_manager
from app.modules.decisions import router as decisions
from app.modules.reports.router import require_report_writer, require_review_writer
from app.db.models import DataSourceConnection, Dataset, OrganizationMember
from app.modules.datasets import router as datasets
from app.modules.oauth import router as oauth
from tests import test_agency_client_ownership as ownership_tests


def build_request(
    role: str,
):
    request = SimpleNamespace(
        state=SimpleNamespace(),
    )

    setattr(
        request.state,
        auth_context_cache_key,
        AuthContext(
            user_id="user-1",
            workspace_id="agency-1",
            workspace_role=role,
        ),
    )

    return request


class WorkspacePermissionTests(unittest.TestCase):
    def test_client_role_can_modify_workspace_data_setup(self):
        require_workspace_data_manager(
            build_request("client")
        )

    def test_client_owner_role_can_modify_workspace_data_setup(self):
        require_workspace_data_manager(
            build_request("client_owner")
        )

    def test_client_user_role_cannot_modify_workspace_data_setup(self):
        with self.assertRaises(HTTPException) as context:
            require_workspace_data_manager(build_request("client_user"))
        self.assertEqual(context.exception.status_code, 403)

    def test_member_role_cannot_modify_workspace_data_setup(self):
        with self.assertRaises(HTTPException) as context:
            require_workspace_data_manager(
                build_request("member")
            )

        self.assertEqual(context.exception.status_code, 403)

    def test_managed_client_role_cannot_modify_workspace_data_setup(self):
        with self.assertRaises(HTTPException) as context:
            require_workspace_data_manager(
                build_request("managed_client")
            )

        self.assertEqual(context.exception.status_code, 403)

    def test_owner_role_can_modify_workspace_data_setup(self):
        require_workspace_data_manager(
            build_request("owner")
        )

    def test_client_owner_and_legacy_client_can_manage_all_operational_tools(self):
        for role in ("owner", "client_owner", "client"):
            request = build_request(role)
            require_workspace_data_manager(request)
            require_workspace_connection_viewer(request)
            require_report_writer(request)
            require_review_writer(request)
            require_weekly_report_manager(role)
            with patch.object(decisions, "get_auth_context", return_value=getattr(request.state, auth_context_cache_key)):
                decisions.require_decision_manager(request)

    def test_client_user_cannot_write_shared_reports_reviews_alerts_or_decisions(self):
        request = build_request("client_user")
        for guard in (require_workspace_connection_viewer, require_report_writer, require_review_writer):
            with self.subTest(guard=guard.__name__), self.assertRaises(HTTPException) as denied:
                guard(request)
            self.assertEqual(denied.exception.status_code, 403)
        with self.assertRaises(HTTPException):
            require_weekly_report_manager("client_user")
        with patch.object(decisions, "get_auth_context", return_value=getattr(request.state, auth_context_cache_key)):
            with self.assertRaises(HTTPException):
                decisions.require_decision_manager(request)
            # Even an old decision assigned to this collaborator must not grant
            # owner-only lifecycle writes after their access is restricted.
            with self.assertRaises(HTTPException):
                decisions.require_decision_owner_or_workspace_owner(None, SimpleNamespace(clerk_user_id="user-1"), request)


class ClientWorkspaceOperationTests(unittest.TestCase):
    headers = ownership_tests.AgencyClientOwnershipTests.headers

    def setUp(self):
        ownership_tests.AgencyClientOwnershipTests.setUp(self)
        for module in (datasets, oauth, decisions):
            self.enterContext(patch.object(module, "SessionLocal", self.Session))
        self.enterContext(patch.object(decisions, "resolve_user_reference", side_effect=lambda user: user.removesuffix("-external")))
        self.enterContext(patch.object(decisions, "resolve_workspace_reference", side_effect=lambda workspace, user, **_: workspace or user))
        self.client.app.include_router(datasets.router, prefix="/datasets")
        self.client.app.include_router(oauth.router, prefix="/oauth")
        self.client.app.include_router(decisions.router)
        with self.Session() as db:
            db.add(OrganizationMember(organization_id=2, clerk_user_id="collaborator", role="client_user"))
            db.add(DataSourceConnection(id=47, user_id="client", workspace_id=self.workspace, source_type="shopify",
                                        display_name="Shopify", status="connected", connection_config="{}"))
            db.commit()

    def test_active_client_owner_uses_operational_routes_and_collaborator_cannot_modify_them(self):
        self.actor, self.email = "client", "client@example.test"
        headers = self.headers(self.workspace)
        created = self.client.post("/datasets/", headers=headers, json={"file_name": "shop.csv", "rows": [{"orders": 3}]})
        self.assertEqual(created.status_code, 200, created.text)
        dataset_id = created.json()["id"]
        self.assertEqual(created.json()["workspace_id"], self.workspace)
        self.assertEqual(self.client.get("/datasets/source-connections", headers=headers).status_code, 200)
        self.assertEqual(self.client.delete("/oauth/connections/47/authorization", headers=headers).status_code, 200)
        decision = self.client.post("/decisions/", headers=headers, json={"dataset_id": dataset_id, "title": "Extend opening hours", "action": "Open one hour earlier", "expected_outcome": "Increase orders"})
        self.assertEqual(decision.status_code, 200, decision.text)
        decision_id = decision.json()["id"]
        lifecycle = self.client.get(f"/decisions/{decision_id}/lifecycle-access", headers=headers)
        self.assertEqual(lifecycle.status_code, 200, lifecycle.text)
        self.assertTrue(lifecycle.json()["can_archive"])

        self.actor, self.email = "collaborator", "collaborator@example.test"
        headers = self.headers(self.workspace)
        self.assertEqual(self.client.get("/datasets/", headers=headers).status_code, 200)
        self.assertEqual(self.client.get("/datasets/source-connections", headers=headers).status_code, 403)
        self.assertEqual(self.client.post("/datasets/", headers=headers, json={"file_name": "blocked.csv", "rows": [{"orders": 1}]}).status_code, 403)
        self.assertEqual(self.client.delete(f"/datasets/{dataset_id}", headers=headers).status_code, 403)
        self.assertEqual(self.client.delete("/oauth/connections/47/authorization", headers=headers).status_code, 403)
        self.assertEqual(self.client.post("/decisions/", headers=headers, json={"dataset_id": dataset_id, "title": "Another action"}).status_code, 403)
        lifecycle = self.client.get(f"/decisions/{decision_id}/lifecycle-access", headers=headers)
        self.assertEqual(lifecycle.status_code, 200, lifecycle.text)
        self.assertFalse(lifecycle.json()["can_archive"])
        self.assertFalse(lifecycle.json()["is_workspace_owner"])
        self.assertEqual(self.client.patch(f"/decisions/{decision_id}/archive", headers=headers).status_code, 403)
        with self.Session() as db:
            self.assertIsNotNone(db.get(Dataset, dataset_id))
            self.assertEqual(db.get(DataSourceConnection, 47).status, "draft")


if __name__ == "__main__":
    unittest.main()
