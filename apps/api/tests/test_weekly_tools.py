import json
import unittest
from datetime import date, timedelta
from unittest.mock import patch

import pandas as pd
import numpy as np
from fastapi import HTTPException

from app.db.models import AppUser, Dataset, Organization, WeeklyReportPreference
from app.infrastructure import analysis_worker
from app.modules.alerts import router as alerts
from app.modules.alerts.email_delivery import build_weekly_report_email_html, build_weekly_report_email_text
from app.modules.performance.growth_schemas import definition_adapter
from app.modules.performance.models import PerformanceAnalysis
from app.modules.reports.cleanup import cleanup_source
from app.modules.reports.jobs import enqueue_weekly
from app.modules.reports.models import CurrentWeeklyReport, ReportAnalysisJob
from app.modules.reports.service import previous_window
from app.modules.reports.weekly import weekly_context, without_retired_weekly_tools
from app.modules.reports.weekly_tools import _comparison, _comparable_breakdown
from tests import test_budget_planner as budget, test_linked_business_analysis as linked
from tests import test_weekly_report_settings as weekly

API = "/api/v2/business-reports"


def report_week(anchor):
    window = weekly_context(anchor)["window"]
    return {"window": window, "previous_window": previous_window(window)}


class WeeklyToolWorkflowTests(unittest.TestCase):
    settings = weekly.WeeklyReportSettingsTests.settings
    draft_preview = weekly.WeeklyReportSettingsTests.draft_preview

    def setUp(self):
        weekly.WeeklyReportSettingsTests.setUp(self)
        self.tools = [{"kind": kind, "setup_id": kind} for kind in ("profit", "return")]
        dates = pd.date_range(end=weekly_context()["window"]["end"], periods=14)
        for identity, key, values in [(1, "spend", [5] * 14), (2, "net_sales", [10] * 7 + [20] * 7)]:
            self.frames[identity] = self.frames[identity][0], pd.DataFrame({"date": dates, key: values, "currency": "CAD"})
        loader = patch("app.modules.performance.service.load_dataframe_from_dataset",
                       side_effect=lambda dataset, **kwargs: self.frames[dataset.id][1].copy())
        loader.start()
        self.addCleanup(loader.stop)
        with self.Session() as db:
            db.add(AppUser(id="owner", email="owner@example.test"))
            db.add(Organization(name="Store", owner_user_id="owner"))
            for tool in self.tools:
                kind = tool["kind"]
                setup = {"kind": kind, "date_range": {"start": "2022-01-01", "end": "2022-02-01"}, "currency": "CAD",
                         "amounts_confirmed": True, "items": [{"name": "Store & online",
                            "revenue": {"dataset_id": 2, "metric_key": "net_sales", "date_column": "date"},
                            "costs": [{"dataset_id": 1, "metric_key": "spend", "date_column": "date"}]}]}
                db.add(PerformanceAnalysis(id=kind, kind=kind, user_id="owner", workspace_id="owner", job_id=kind,
                    name=kind, definition=json.dumps(setup), snapshot='{"headline":"Never reuse me"}'))
            db.commit()
        self.payload = {**self.settings(include_ai_analysis=False), "metrics": [], "weekly_tools": self.tools}

    def test_weekly_return_reconciles_the_business_total_for_the_report_week(self):
        from types import SimpleNamespace
        source, frame = self.frames[2]
        self.frames[4] = SimpleNamespace(**(vars(source) | {"id": 4, "file_name": "All sales.csv"})), frame.assign(net_sales=30)
        with self.Session() as db:
            db.add(Dataset(id=4, user_id="owner", workspace_id="owner", file_name="All sales.csv",
                           file_path="unused.csv", source_type="csv", row_count=14, column_count=3))
            setup = db.get(PerformanceAnalysis, "return")
            definition = json.loads(setup.definition)
            definition.update(return_view="by_channel", business_revenue={"dataset_id": 4, "metric_key": "net_sales", "date_column": "date"})
            setup.definition = json.dumps(definition)
            db.commit()
        _, preview = self.draft_preview(payload=self.payload)
        returns = preview["result"]["weekly_results"][1]
        row = next(row for row in returns["values"] if row["label"] == "Revenue not credited to selected channels")
        self.assertIn("70.00", row["current"])
        self.assertIn("140.00", row["previous"])
        self.assertTrue(any("not proven organic revenue" in note for note in returns["notes"]))

    def test_saved_forecast_only_refreshes_through_sunday_and_ignores_attached_test(self):
        from app.modules.forecasting.models import SavedForecast
        from tests.test_saved_forecasts import FORECAST, SETUP
        end = pd.Timestamp(weekly_context()["window"]["end"])
        frame = pd.DataFrame({"date": pd.date_range(end=end + pd.Timedelta(days=7), periods=28*7),
                              "orders": [3] * (27*7) + [10000] * 7})
        with self.Session() as db:
            SavedForecast.__table__.create(db.connection(), checkfirst=True)
            for identity, workspace in [("orders", "owner"), ("other", "other")]:
                db.add(SavedForecast(id=identity, user_id=workspace, workspace_id=workspace, name="Orders",
                                     source_ids="[1]", snapshot=json.dumps({"forecast": FORECAST, "setup": SETUP,
                                     "spending_test": {"secret": "old experiment"}})))
            db.commit()
        payload = {**self.payload, "weekly_tools": [{"kind": "forecast", "setup_id": "orders"}]}
        with patch("app.modules.forecasting.router.load_forecast_dataframe", return_value=frame):
            job, preview = self.draft_preview(payload=payload)
        report = preview["result"]
        self.assertNotIn("outcome_forecast", report)
        section, = report["weekly_results"]
        self.assertTrue(section["ready"], section)
        self.assertEqual(len(section["values"]), 4)
        self.assertEqual(section["values"][0]["label"], str((end + pd.Timedelta(days=1)).date()))
        self.assertAlmostEqual(section["chart"]["points"][0]["value"], 21.)
        self.assertEqual(section["chart"]["history"][-1]["period"], str((end - pd.Timedelta(days=6)).date()))
        self.assertNotIn("old experiment", json.dumps(section))
        for source in ("other", "missing"):
            response = self.client.post(f"{API}/weekly-preview-jobs", json={
                **payload, "weekly_tools": [{"kind": "forecast", "setup_id": source}]})
            self.assertEqual(response.status_code, 404, response.text)
        saved = self.client.post(f"{API}/jobs/{job}/save-weekly")
        self.assertEqual(saved.status_code, 201, saved.text)
        self.assertEqual(saved.json()["report"]["weekly_results"], [section])

        # Delivery reads fresh rows. Do not reuse the saved snapshot or preview.
        frame.loc[:, "orders"] = 6
        queued = self.client.post(f"{API}/weekly-owner-jobs?preview_job_id={job}&include_ai_analysis=false")
        self.assertEqual(queued.status_code, 202, queued.text)
        with patch("app.modules.forecasting.router.load_forecast_dataframe", return_value=frame), patch.object(
                alerts, "send_weekly_report_email", return_value={"recipients": ["owner@example.test"], "delivered_count": 1}) as send:
            analysis_worker.execute_job(queued.json()["job_id"])
        delivery = self.client.get(f"{API}/jobs/{queued.json()['job_id']}")
        self.assertEqual(delivery.json()["status"], "succeeded", delivery.text)
        send.assert_called_once()
        digest = send.call_args.args[0]
        for render in (build_weekly_report_email_text, build_weekly_report_email_html):
            message = render(digest)
            self.assertIn("Forecasts", message)
            self.assertIn("42.00", message)
            self.assertNotIn("old experiment", message)
        frame.drop(frame.index[-14:], inplace=True)
        with patch("app.modules.forecasting.router.load_forecast_dataframe", return_value=frame):
            _, preview = self.draft_preview(payload={**payload, "weekly_tools": self.tools[:1] + payload["weekly_tools"]})
        results = preview["result"]["weekly_results"]
        self.assertTrue(results[0]["ready"])
        self.assertFalse(results[1]["ready"])
        self.assertEqual(results[1]["values"], [])
        self.assertNotIn("chart", results[1])

    def test_tools_only_preview_save_send_and_archive(self):
        job, preview = self.draft_preview(payload=self.payload)
        report = preview["result"]
        self.assertTrue(report["tools_only"])
        self.assertEqual(report["metrics"], [])
        self.assertEqual(report["status"], "ready", report["weekly_results"])
        profit, returns = report["weekly_results"]
        self.assertIn("105.00 left", profit["values"][0]["current"])
        self.assertIn("105.00 left", report["intelligence"]["summary"])
        self.assertIn("35.00 left", profit["values"][0]["previous"])
        self.assertIn("4.00 per dollar", returns["values"][0]["current"])
        self.assertIn("2.00 per dollar", returns["values"][0]["previous"])
        with self.Session() as db:
            self.assertEqual(set(json.loads(db.get(ReportAnalysisJob, job).sources)), {"1", "2"})
        saved = self.client.post(f"{API}/jobs/{job}/save-weekly")
        self.assertEqual(saved.status_code, 201, saved.text)
        self.assertEqual(saved.json()["settings"]["current_report"]["weekly_results"], report["weekly_results"])

        self.frames[2][1].loc[:, "net_sales"] = 30
        response = self.client.post(f"{API}/weekly-owner-jobs?preview_job_id={job}&include_ai_analysis=false")
        self.assertEqual(response.status_code, 202, response.text)
        with patch.object(alerts, "send_weekly_report_email", return_value={"recipients": ["owner@example.test"], "delivered_count": 1}) as send:
            analysis_worker.execute_job(response.json()["job_id"])
        send.assert_called_once()
        digest = send.call_args.args[0]
        for render in (build_weekly_report_email_text, build_weekly_report_email_html):
            body = render(digest)
            for text in ("Profitability", "Return on spend", "175.00 left", "6.00 per dollar", "Next step"):
                self.assertIn(text, body)
            self.assertNotIn("0 selected metrics", body)
            self.assertNotIn("Never reuse me", body)
        self.assertIn("Store &amp; online", build_weekly_report_email_html(digest))
        archive = self.client.get(f"{API}/" + digest.cross_dataset_report["report_id"]).json()
        self.assertEqual(archive["weekly_results"], digest.cross_dataset_report["weekly_results"])
        with self.Session() as db:
            cleanup_source(db, 2)
            db.commit()
            self.assertIsNone(db.get(CurrentWeeklyReport, "owner"))
            self.assertFalse(db.query(WeeklyReportPreference).one().enabled)

    def test_weekly_return_compares_full_contributions_even_when_low_spending_changes(self):
        dates = pd.date_range(end=weekly_context()["window"]["end"], periods=300)
        spend = pd.Series(np.random.default_rng(71).permutation(300) + 10.)
        # The last week changes the earlier low-spending reference. Full
        # contributions remain comparable if delays, grain and coverage match.
        spend.iloc[-7:] = 1.
        for identity, key, series in [(1, "spend", spend), (2, "net_sales", 500 + 2 * spend.shift(1).fillna(0))]:
            self.frames[identity] = self.frames[identity][0], pd.DataFrame({"date": dates, key: series, "currency": "CAD"})
        with self.Session() as db:
            setup = db.get(PerformanceAnalysis, "return")
            setup.definition = json.dumps({**json.loads(setup.definition), "return_view": "combined"})
            db.commit()
        _, preview = self.draft_preview(payload=self.payload)
        returns = preview["result"]["weekly_results"][1]
        ratio, modeled, remainder = returns["values"]
        self.assertIn("per dollar", ratio["previous"])
        for row in (modeled, remainder):
            self.assertIn("95% model range", row["current"])
            self.assertIsNotNone(row["previous"])
        self.assertIn("Modeled contribution: spend", modeled["label"])
        self.assertEqual(remainder["label"], "Revenue not attributed to selected expenses")
        self.assertFalse(any("Previous modeled amounts" in note for note in returns["notes"]))

    def test_weekly_breakdowns_require_matching_basis_delays_and_complete_coverage(self):
        valid = {"basis": "modeled_components", "grain": "daily", "matched_periods": 7, "expected_periods": 7,
                 "expenses": [{"metric_id": "expense:1", "lag": 1, "matched_spend": 300}]}
        self.assertTrue(_comparable_breakdown(valid, {**valid, "expenses": [{**valid["expenses"][0], "matched_spend": 450}]}))
        self.assertFalse(_comparable_breakdown(valid, {**valid, "matched_periods": 6}))
        self.assertFalse(_comparable_breakdown(valid, {**valid, "grain": "weekly"}))
        self.assertFalse(_comparable_breakdown(valid, {**valid, "expenses": [{**valid["expenses"][0], "lag": 2}]}))
        wide = {**valid, "expenses": [{**valid["expenses"][0], "lag_start": 1, "lag": 3}]}
        narrow = {**valid, "expenses": [{**valid["expenses"][0], "lag_start": 2, "lag": 3}]}
        self.assertFalse(_comparable_breakdown(wide, narrow))
        self.assertFalse(_comparable_breakdown(valid, {**valid, "basis": "observed_low_spend",
                      "expenses": [{"metric_id": "expense:1", "lag": 1, "reference_spend": 20}]}))

    def test_schedule_keeps_valid_results_when_one_setup_is_removed(self):
        job, _ = self.draft_preview(payload=self.payload)
        self.assertEqual(self.client.post(f"{API}/jobs/{job}/save-weekly").status_code, 201)
        with self.Session() as db:
            db.delete(db.get(PerformanceAnalysis, "profit"))
            preference = db.query(WeeklyReportPreference).one()
            preference.include_recommendations = False
            db.commit()
            scheduled = enqueue_weekly(db, "owner", "owner", preference, send=True, scheduled=True, include_ai=False).id
        with patch.object(alerts, "send_weekly_report_email", return_value={"recipients": ["owner@example.test"], "delivered_count": 1}) as send:
            analysis_worker.execute_job(scheduled)
        send.assert_called_once()
        body = build_weekly_report_email_text(send.call_args.args[0])
        self.assertIn("Not assessed. Saved setup unavailable.", body)
        self.assertIn("4.00 per dollar", body)
        self.assertNotIn("105.00 left", body)
        self.assertNotIn("Next step:", body)

    def test_metrics_plus_tools_and_changed_setup(self):
        payload = {**self.payload, "metrics": self.settings()["metrics"][:1]}
        job, preview = self.draft_preview(payload=payload)
        self.assertEqual(len(preview["result"]["metrics"]), 1)
        self.assertEqual(len(preview["result"]["weekly_results"]), 2)
        self.assertNotIn("tools_only", preview["result"])
        with self.Session() as db:
            saved = db.get(PerformanceAnalysis, "profit")
            saved.definition = json.dumps({**json.loads(saved.definition), "currency": "USD"})
            db.commit()
        self.assertEqual(self.client.post(f"{API}/jobs/{job}/save-weekly").status_code, 409)

    def test_no_results_is_not_a_delivery_and_missing_history_is_not_zero(self):
        self.frames[1] = self.frames[1][0], self.frames[1][1].iloc[7:]
        _, preview = self.draft_preview(payload=self.payload)
        self.assertIsNone(preview["result"]["weekly_results"][0]["values"][0]["previous"])
        self.frames[1] = self.frames[1][0], self.frames[1][1].iloc[1:]
        _, preview = self.draft_preview(payload=self.payload)
        result = preview["result"]
        self.assertEqual(result["status"], "limited_coverage")
        self.assertIn("missing", result["weekly_results"][0]["headline"])
        self.assertIn("Not assessed: Profitability, Return on spend", result["intelligence"]["summary"])
        from types import SimpleNamespace
        with self.assertRaisesRegex(HTTPException, "No weekly analysis"):
            alerts.validate_weekly_report_digest_for_delivery(SimpleNamespace(enabled=True, cross_dataset_report=result))

    def test_reject_invalid_tools_wrong_workspace_and_empty_report(self):
        for tools in ([], self.tools * 2, [{"kind": "return", "setup_id": "profit"}], [{"kind": "connections", "setup_id": "1"}],
                      self.tools + [{"kind": "spending", "setup_id": "plan"}],
                      self.tools + [{"kind": "impact", "setup_id": "assessment"}]):
            response = self.client.post(f"{API}/weekly-preview-jobs", json={**self.payload, "weekly_tools": tools})
            self.assertEqual(response.status_code, 422, response.text)
        response = self.client.post(f"{API}/weekly-preview-jobs", json=self.payload, headers={"X-Workspace-Id": "someone-else"})
        self.assertEqual(response.status_code, 404, response.text)

    def test_existing_weekly_selection_drops_retired_tools_without_touching_snapshots(self):
        job, _ = self.draft_preview(payload=self.payload)
        saved = self.client.post(f"{API}/jobs/{job}/save-weekly")
        self.assertEqual(saved.status_code, 201, saved.text)
        retired = [{"kind": "spending", "setup_id": "old-plan", "source_ids": [999]},
                   {"kind": "impact", "setup_id": "old-assessment", "source_ids": [998]}]
        with self.Session() as db:
            preference = db.query(WeeklyReportPreference).one()
            definition = json.loads(preference.weekly_report_definition)
            definition["weekly_tools"].extend(retired)
            preference.weekly_report_definition = json.dumps(definition)
            current = db.get(CurrentWeeklyReport, "owner")
            current.definition = json.dumps(definition)
            original = current.snapshot
            db.commit()
        response = self.client.get(f"{API}/weekly-settings")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual([tool["kind"] for tool in response.json()["definition"]["weekly_tools"]], ["profit", "return"])
        self.assertIsNone(response.json()["current_report"])
        with self.Session() as db:
            self.assertEqual(db.get(CurrentWeeklyReport, "owner").snapshot, original)
            preference = db.query(WeeklyReportPreference).one()
            definition["weekly_tools"] = retired
            preference.weekly_report_definition = json.dumps(definition)
            db.commit()
        response = self.client.post(f"{API}/weekly-jobs")
        self.assertEqual(response.status_code, 400, response.text)
        self.assertNotIn("weekly_tools", without_retired_weekly_tools(definition))


class WeeklyCalculatorTests(unittest.TestCase):
    def compare(self, setup, frames, anchor):
        with patch("app.modules.performance.service.load_frames", return_value=frames):
            return _comparison(None, "owner", "owner", setup, report_week(anchor), anchor)

    def test_product_sales_uses_matched_totals(self):
        frames = linked.product_data()
        partial = self.compare(linked.product_setup(), frames, date(2025, 1, 6))
        self.assertFalse(partial["ready"])
        self.assertIn("coverage", partial["headline"])
        frame = frames[3][1]
        frame["record_date"] = pd.to_datetime(frame["record_date"]).replace({
            pd.Timestamp("2025-01-01"): pd.Timestamp("2024-12-30"),
            pd.Timestamp("2025-01-03"): pd.Timestamp("2025-01-05")})
        result = self.compare(linked.product_setup(), frames, date(2025, 1, 6))
        self.assertTrue(result["ready"], result)
        self.assertEqual(result["values"][0]["current"], "11")
        self.assertEqual(result["values"][1]["label"], "lamp")

    def test_retention_counts_only_newly_matured_buyers(self):
        anchor = date(2025, 3, 3)
        setup = definition_adapter.validate_python({"kind": "retention", "amounts_confirmed": True, "return_days": 30,
            "source": {"dataset_id": 1, "date_column": "date"}, "customer_column": "customer", "order_column": "order",
            "date_range": {"start": "2024-01-01", "end": "2024-12-31"}})
        first = anchor - timedelta(days=31)
        dates = [first - timedelta(days=7), first, first + timedelta(days=5), anchor - timedelta(days=1)]
        frame = pd.DataFrame({"date": dates, "customer": ["older", "eligible", "eligible", "new"], "order": [1, 2, 3, 4]})
        result = self.compare(setup, {1: (budget.frames()[1][0], frame)}, anchor)
        self.assertEqual(result["values"][0]["current"], "1 of 1 (100.0%)")
        self.assertEqual(result["values"][0]["previous"], "0 of 1 (0.0%)")

    def test_cash_plan_keeps_opening_balance_date_and_expires(self):
        setup = definition_adapter.validate_python({"kind": "cashflow", "amounts_confirmed": True,
            "source": {"dataset_id": 1, "date_column": "date"}, "start_date": "2025-01-06",
            "currency": "CAD", "weeks": 4, "incoming_metric": "revenue", "outgoing_metric": "spend", "opening_balance": 200})
        dataset = budget.frames()[1][0]
        dataset.source_config = '{"selected_metric_columns":["revenue","spend"]}'
        frame = pd.DataFrame({"date": ["2025-01-07", "2025-01-18"], "revenue": [100, 10], "spend": [30, 40]})
        result = self.compare(setup, {1: (dataset, frame)}, date(2025, 1, 13))
        self.assertTrue(result["ready"], result)
        self.assertIn("2025-01-06", result["notes"][0])
        self.assertIn("Reconcile", result["action"])
        self.assertEqual(result["values"][0]["current"], "CAD 240.00")
        self.assertFalse(self.compare(setup, {}, date(2025, 2, 3))["ready"])

    def test_conversion_steps_use_the_same_week(self):
        from app.modules.reports.weekly_tools import _summary

        setup = definition_adapter.validate_python({"kind": "conversion", "amounts_confirmed": True,
            "source": {"dataset_id": 1, "date_column": "date"}, "date_range": {"start": "2024-01-01", "end": "2024-12-31"},
            "steps": [{"name": "Leads", "metric_key": "leads"}, {"name": "Orders", "metric_key": "orders"}]})
        dataset = budget.frames()[1][0]
        dataset.source_config = '{"selected_metric_columns":["leads","orders"]}'
        frame = pd.DataFrame({"date": pd.date_range("2025-01-06", periods=14), "leads": 10, "orders": [2] * 7 + [4] * 7})
        result = self.compare(setup, {1: (dataset, frame)}, date(2025, 1, 20))
        self.assertTrue(result["ready"], result)
        self.assertEqual(result["values"][-1], {"label": "Overall conversion", "current": "40%", "previous": "20%"})
