import json
import unittest
from datetime import datetime, timedelta
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import FastAPI, Request
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect, text

from app.modules import usage_activity as activity
from scripts.retire_legacy_usage_logs import retire_legacy_usage_logs


class UsageActivityTests(unittest.TestCase):
    now = datetime(2026, 12, 1, 12)

    def setUp(self):
        folder = self.enterContext(TemporaryDirectory())
        self.enterContext(patch.dict("os.environ", {"USAGE_ACTIVITY_LOG_DIR": folder}))
        self.clock = self.enterContext(patch.object(activity, "utc_now", return_value=self.now))
        self.app = FastAPI()
        self.app.middleware("http")(activity.collect_usage_activity)

        @self.app.post("/datasets/{dataset_id}/work")
        def work(dataset_id: str, request: Request):
            request.state.auth_context = SimpleNamespace(user_id="private-user", workspace_id="private-workspace")
            return {}

        self.client = self.enterContext(TestClient(self.app))

    def log(self):
        return self.client.post("/datasets/private-path/work?token=private-token", json={"secret": "private-body"})

    def test_logs_route_template_only(self):
        self.assertEqual(self.log().status_code, 200)
        self.client.get("/missing/private-path")
        raw = activity.log_path(activity.log_directory(), 0).read_text()
        self.assertNotIn("private-", raw)
        self.assertEqual(json.loads(raw)["route"], "/datasets/{dataset_id}/work")
        summary = activity.activity_summary(self.now - timedelta(days=1), self.now, limit=5)
        self.assertEqual(summary["total_events"], 1)
        self.assertEqual(summary["recent_events"][0]["status_code"], 200)
        self.assertEqual(activity.activity_summary(self.now, self.now, scoped=True)["total_events"], 0)

    def test_rotation_caps_files_and_reports_newest_events(self):
        with patch.object(activity, "FILE_BYTES", 200), patch.object(activity, "FILE_COUNT", 3):
            for i in range(10):
                self.clock.return_value = self.now + timedelta(seconds=i)
                self.log()
            summary = activity.activity_summary(self.now, self.clock.return_value, limit=2)
        self.assertEqual(len(list(activity.log_directory().glob("requests.jsonl*"))), 3)
        self.assertEqual(summary["total_events"], 3)
        self.assertEqual(summary["recent_events"][0]["created_at"], self.clock.return_value.isoformat())
        self.assertEqual(len(summary["recent_events"]), 2)

    def test_old_files_do_not_extend_visible_history(self):
        self.log()
        end = self.now + timedelta(days=31)
        self.assertEqual(activity.activity_summary(self.now, end)["total_events"], 0)

    def test_legacy_cleanup_is_opt_in_and_idempotent(self):
        engine = create_engine("sqlite://")
        self.addCleanup(engine.dispose)
        with engine.begin() as connection:
            connection.execute(text("CREATE TABLE usage_activity_events (id INTEGER PRIMARY KEY)"))
            connection.execute(text("CREATE TABLE audit_records (id INTEGER PRIMARY KEY)"))
            with patch("builtins.print"):
                retire_legacy_usage_logs(connection)
                self.assertTrue(inspect(connection).has_table("usage_activity_events"))
                retire_legacy_usage_logs(connection, apply=True)
                retire_legacy_usage_logs(connection, apply=True)
            self.assertFalse(inspect(connection).has_table("usage_activity_events"))
            self.assertTrue(inspect(connection).has_table("audit_records"))
