import json
import os
import tempfile
import unittest
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.models import Dataset
from app.modules.forecasting import saved
from app.modules.forecasting.models import SavedForecast
from app.modules.forecasting.preview_token import issue_preview_token
from app.modules.reports import router as report_routes
from app.modules.reports.cleanup import cleanup_source
from app.modules.reports.models import ReportAnalysisJob


BASE = "/api/v2/saved-forecasts"
FORECAST = {"dataset_id": 1, "file_name": "Orders", "dimension_filter": None,
            "historical": [{"date": "2026-12-07", "orders": 108}],
            "forecast": {"value_column": "orders", "date_column": "date", "forecast": [110.1]}}
SETUP = {"aggregation": "weekly", "aggregation_type": "sum", "start_date": "2024-01-01",
         "period_filter": "3y", "seasonal_business": False}
SPENDING = {
    "status": "needs_evidence", "checks": ["The usual result already meets the goal."],
    "definition": {
        "name": "Overtime test", "mode": "extra_spending", "outcome_goal": 110,
        "outcome": {"dataset_id": 1, "metric_key": "orders", "date_column": "date"},
        "options": [{"dataset_id": 2, "metric_key": "cost", "date_column": "date", "name": "Overtime"}],
        "budget": 50, "currency": "CAD", "start_date": "2026-12-21", "weeks": 1,
    },
}


class SavedForecastTests(unittest.TestCase):
    def setUp(self):
        folder = self.enterContext(tempfile.TemporaryDirectory())
        engine = create_engine(f"sqlite:///{folder}/forecasts.db")
        self.addCleanup(engine.dispose)
        for model in [Dataset, ReportAnalysisJob, SavedForecast]:
            model.__table__.create(engine)
        self.sessions = sessionmaker(bind=engine)
        with self.sessions.begin() as db:
            db.add_all(Dataset(id=number, user_id="owner", workspace_id="shop", file_name=f"Data {number}", file_path="fixture.csv", row_count=150, column_count=2)
                       for number in [1, 2])
            db.add(ReportAnalysisJob(id="preview", workspace_id="shop", user_id="owner", kind="budget_plan",
                                     request_key="preview", definition=json.dumps(SPENDING["definition"]),
                                     result=json.dumps(SPENDING), sources='{"1":"revision","2":"revision"}', status="succeeded"))
        self.enterContext(patch.dict(os.environ, {"REPORT_PAYLOAD_OBJECT_STORAGE_ENABLED": "0"}))
        self.enterContext(patch.object(saved, "identity", lambda request: (request.headers.get("user", "owner"), request.headers.get("workspace", "shop"))))
        self.enterContext(patch.object(report_routes, "get_workspace_role", lambda request: request.headers.get("role", "owner")))
        app = FastAPI()
        app.include_router(saved.router)

        def database():
            with self.sessions() as db:
                yield db
        app.dependency_overrides[saved.database] = database
        self.client = self.enterContext(TestClient(app))

    def save(self, **values):
        return self.client.post(BASE, json={"name": "  December outlook  ",
                                            "preview_token": issue_preview_token(FORECAST, SETUP, "owner", "shop"), **values})

    def test_reopen_after_the_preview_job_is_removed(self):
        created = self.save(spending_job_id="preview")
        self.assertEqual(created.status_code, 201, created.text)
        self.assertEqual(created.json()["name"], "December outlook")
        identity = created.json()["forecast_id"]
        with self.sessions.begin() as db:
            db.delete(db.get(ReportAnalysisJob, "preview"))
        self.assertEqual(self.client.get(BASE).json()["forecasts"], [created.json()])
        snapshot = self.client.get(f"{BASE}/{identity}").json()
        self.assertEqual(snapshot["forecast"], FORECAST)
        self.assertEqual(snapshot["setup"], SETUP)
        self.assertEqual(snapshot["spending_test"], SPENDING)

    def test_save_and_reopen_preserves_every_spending_scenario_breakdown(self):
        usual = {"total": 100, "unallocated": {"amount": 80, "percent": 80},
                 "expenses": [{"name": "Overtime", "spend": 100, "reference_spend": 50, "amount": 20, "percent": 20}]}
        projection = {"total": 120, "unallocated": {"amount": 80, "percent": 100 * 80 / 120},
                      "expenses": [{"name": "Overtime", "spend": 120, "reference_spend": 50, "amount": 40, "percent": 100 * 40 / 120}]}
        breakdown = {"status": "ready", "basis": "observed_low_spend", "weeks": 1, "usual": usual,
                     "scenario_projections": [{"name": "Overtime", "increase_pct": 20, "projection": projection}]}
        spending = {**SPENDING, "result_breakdown": breakdown}
        with self.sessions.begin() as db:
            db.get(ReportAnalysisJob, "preview").result = json.dumps(spending)
        saved = self.save(spending_job_id="preview")
        self.assertEqual(saved.status_code, 201, saved.text)
        identity = saved.json()["forecast_id"]
        with self.sessions.begin() as db:
            db.delete(db.get(ReportAnalysisJob, "preview"))
        self.assertEqual(self.client.get(f"{BASE}/{identity}").json()["spending_test"]["result_breakdown"], breakdown)

    def test_save_without_spending_and_delete(self):
        created = self.save().json()
        path = f"{BASE}/{created['forecast_id']}"
        self.assertIsNone(self.client.get(path).json()["spending_test"])
        self.assertEqual(self.client.delete(path, headers={"role": "viewer"}).status_code, 403)
        self.assertEqual(self.client.delete(path).status_code, 200)
        self.assertEqual(self.client.get(path).status_code, 404)

    def test_rename_forecast_keeps_calculations_and_spending_test(self):
        created = self.save(spending_job_id="preview").json()
        identity = created["forecast_id"]
        path = f"{BASE}/{identity}"
        renamed = self.client.patch(f"{path}/name", json={"name": "  January outlook  "})
        self.assertEqual(renamed.status_code, 200, renamed.text)
        after = self.client.get(path).json()
        self.assertEqual(after["name"], "January outlook")
        self.assertEqual(after["forecast"], FORECAST)
        self.assertEqual(after["spending_test"], SPENDING)
        self.assertEqual(after["setup"], SETUP)
        self.assertEqual(self.client.patch(f"{path}/name", json={"name": "Viewer"}, headers={"role": "viewer"}).status_code, 403)
        self.assertEqual(self.client.patch(f"{path}/name", json={"name": "Other"}, headers={"workspace": "other"}).status_code, 404)

    def test_reject_invalid_previews_and_unrelated_spending(self):
        token = issue_preview_token(FORECAST, SETUP, "owner", "shop")
        for payload_token, headers, expected in [
            (token[:16] + ("A" if token[16] != "A" else "B") + token[17:], {}, 409),
            (token, {"role": "viewer"}, 403), (token, {"workspace": "other"}, 404),
            (token, {"user": "another-user"}, 404),
        ]:
            response = self.client.post(BASE, json={"name": "Test", "preview_token": payload_token}, headers=headers)
            self.assertEqual(response.status_code, expected, response.text)
        wrong = {**FORECAST, "forecast": {**FORECAST["forecast"], "value_column": "revenue"}}
        mismatched = self.save(preview_token=issue_preview_token(wrong, SETUP, "owner", "shop"), spending_job_id="preview")
        self.assertEqual(mismatched.status_code, 422)
        self.assertEqual(self.client.get(BASE).json()["forecasts"], [])

    def test_list_and_detail_check_all_sources_and_source_cleanup_removes_snapshot(self):
        identity = self.save(spending_job_id="preview").json()["forecast_id"]
        path = f"{BASE}/{identity}"
        self.assertEqual(self.client.get(path, headers={"workspace": "other"}).status_code, 404)
        self.assertEqual(self.client.get(BASE, headers={"workspace": "other"}).json()["forecasts"], [])
        with self.sessions.begin() as db:
            db.get(Dataset, 2).workspace_id = "other"
        self.assertIn(self.client.get(path).status_code, {403, 404})
        self.assertEqual(self.client.get(BASE).json()["forecasts"], [])
        with self.sessions.begin() as db:
            cleanup_source(db, 2)
            self.assertIsNone(db.get(SavedForecast, identity))
