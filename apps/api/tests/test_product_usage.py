import json
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from app.modules import product_usage


ORIGIN = {"Origin": "https://app.decisionate.ca"}
EVENT = {
    "event": "analysis_previewed",
    "screen": "return_on_spend",
    "browser_id": "d553e9a7-eb2f-4d97-abc4-86145787f01d",
    "session_id": 1797000000,
    "engagement_ms": 400,
}


class ProductUsageTests(unittest.TestCase):
    def setUp(self):
        app = FastAPI()
        app.include_router(product_usage.router)
        self.client = TestClient(app)
        self.addCleanup(self.client.close)

    def test_disabled_and_active_deliveries_are_separate_from_user_identity(self):
        auth = SimpleNamespace(application_id="decisionate-ca", user_id="private-account")
        with (
            patch.object(product_usage, "get_auth_context", return_value=auth),
            patch.object(product_usage, "_credentials") as configuration,
            patch.object(product_usage, "consume_request_budget", return_value=True) as budget,
            patch.object(product_usage, "HTTPSConnection") as connection,
        ):
            configuration.return_value = None
            self.assertEqual(self.client.get("/api/v2/product-usage/status", headers=ORIGIN).json(), {"enabled": False})
            self.assertEqual(self.client.post("/api/v2/product-usage/events", headers=ORIGIN, json=EVENT).json(), {"accepted": False})
            budget.assert_not_called()
            connection.assert_not_called()
            configuration.return_value = ("G-PRACTICE", "mock-secret")
            connection.return_value.getresponse.return_value.status = 204
            self.assertEqual(self.client.get("/api/v2/product-usage/status", headers=ORIGIN).json(), {"enabled": True})
            response = self.client.post("/api/v2/product-usage/events", headers=ORIGIN, json=EVENT)
            self.assertEqual(response.status_code, 202)
            self.assertTrue(response.json()["accepted"])
            method, path, body, headers = connection.return_value.request.call_args.args
            self.assertEqual(headers, {"Content-Type": "application/json"})
            self.assertEqual((method, path), ("POST", "/mp/collect?measurement_id=G-PRACTICE&api_secret=mock-secret"))
            delivered = json.loads(body)
            self.assertRegex(delivered.pop("client_id"), r"^[1-9]\d*\.[1-9]\d*$")
            self.assertEqual(delivered, {
                "consent": {"ad_user_data": "DENIED", "ad_personalization": "DENIED"},
                "events": [{"name": "analysis_previewed", "params": {
                    "tool": "return_on_spend", "session_id": EVENT["session_id"], "engagement_time_msec": 400,
                }}],
            })
            self.assertNotIn("private-account", repr(budget.call_args_list))
            self.assertEqual(budget.call_count, 2)

    def test_excludes_other_origins_portals_unverified_sessions_and_extra_data(self):
        path = "/api/v2/product-usage/events"
        with patch.object(product_usage, "get_auth_context") as authenticate, patch.object(product_usage, "_deliver") as deliver:
            self.assertEqual(self.client.post(path, headers={"Origin": "https://agency.decisionate.app"}, json=EVENT).status_code, 403)
            authenticate.assert_not_called()
            authenticate.side_effect = HTTPException(401, "Authentication required")
            self.assertEqual(self.client.post(path, headers=ORIGIN, json=EVENT).status_code, 401)
            authenticate.side_effect = None
            authenticate.return_value = SimpleNamespace(application_id="agency")
            self.assertEqual(self.client.post(path, headers=ORIGIN, json=EVENT).status_code, 403)
            for extra in [{"workspace_id": "123"}, {"screen": "/datasets/17"}, {"event": "anything_else"}, {"browser_id": "not-a-uuid"}]:
                self.assertEqual(self.client.post(path, headers=ORIGIN, json={**EVENT, **extra}).status_code, 422)
            deliver.assert_not_called()

    def test_rate_limited_events_are_not_delivered(self):
        with (
            patch.object(product_usage, "get_auth_context", return_value=SimpleNamespace(application_id="decisionate-ca", user_id="test")),
            patch.object(product_usage, "_credentials", return_value=("G-PRACTICE", "mock-secret")),
            patch.object(product_usage, "consume_request_budget", side_effect=[True, False]),
            patch.object(product_usage, "_deliver") as deliver,
        ):
            self.assertEqual(self.client.post("/api/v2/product-usage/events", headers=ORIGIN, json=EVENT).json(), {"accepted": False})
            deliver.assert_not_called()
