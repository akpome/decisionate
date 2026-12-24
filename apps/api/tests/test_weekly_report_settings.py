import json
import random
import unittest
from datetime import date, datetime, timedelta, timezone
from unittest.mock import patch
from zoneinfo import ZoneInfo

import pandas as pd

from fastapi import HTTPException
from sqlalchemy import create_engine, text
from app.db import legacy_schema
from app.db.models import AppUser, Dataset, Organization, WeeklyReportPreference
from app.infrastructure import analysis_worker
from app.modules.alerts import router as alerts
from app.modules.alerts.email_delivery import build_weekly_report_email_html, build_weekly_report_email_text
from app.modules.reports import jobs
from app.modules.reports.cleanup import cleanup_source, cleanup_workspace
from app.modules.reports.models import BusinessReport, CurrentWeeklyReport, ReportAnalysisJob
from app.modules.reports.weekly import weekly_context, weekly_settings_context
from tests import test_business_reports as fixtures


class WeeklyReportSettingsTests(unittest.TestCase):
    setUp = fixtures.BusinessReportWorkflowTests.setUp

    def settings(self, weekly_targets=None, **updates):
        value = fixtures.definition(grain="weekly", **updates)
        value.pop("date_range")
        if weekly_targets is not None:
            value["weekly_targets"] = weekly_targets
        return value

    def put(self, **updates):
        response = self.client.put("/api/v2/business-reports/weekly-settings", json=self.settings(**updates))
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def draft_preview(self, *, payload=None, **updates):
        response = self.client.post("/api/v2/business-reports/weekly-preview-jobs",
                                    json=payload if payload is not None else self.settings(**updates))
        self.assertEqual(response.status_code, 202, response.text)
        identity = response.json()["job_id"]
        with patch.object(alerts, "load_dataframe_from_dataset", side_effect=lambda dataset: self.frames[dataset.id][1].copy()), \
                patch.object(alerts, "send_weekly_report_email") as send:
            analysis_worker.execute_job(identity)
            send.assert_not_called()
        result = self.client.get(f"/api/v2/business-reports/jobs/{identity}").json()
        self.assertEqual(result["status"], "succeeded", result)
        return identity, result

    def test_draft_preview_does_not_save_settings_or_a_report(self):
        identity, result = self.draft_preview(name="Unsaved weekly draft")
        self.assertEqual(result["definition"]["name"], "Unsaved weekly draft")
        self.assertEqual(result["result"]["name"], "Unsaved weekly draft")
        self.assertFalse(result["weekly_settings_saved"])
        with self.Session() as db:
            self.assertEqual(db.query(WeeklyReportPreference).count(), 0)
            self.assertEqual(db.query(BusinessReport).count(), 0)
        self.assertIsNone(self.client.get("/api/v2/business-reports/weekly-settings").json()["definition"])
        unsaved_send = self.client.post(f"/api/v2/business-reports/weekly-owner-jobs?preview_job_id={identity}")
        self.assertEqual(unsaved_send.status_code, 409, unsaved_send.text)

    def test_targets_are_saved_with_preview_and_included_in_the_sent_report(self):
        with self.Session() as db:
            db.add(AppUser(id="owner", email="owner@example.test"))
            db.add(Organization(name="Owner workspace", owner_user_id="owner"))
            db.commit()
        window = weekly_context()["window"]
        dates = pd.date_range(window["start"], window["end"])
        for identity, column, amount in [(1, "spend", 3), (2, "net_sales", 10)]:
            source = self.frames[identity][0]
            self.frames[identity] = source, pd.DataFrame({"date": dates, column: amount, "currency": "CAD"})
        targets = [
            {"dataset_id": 1, "metric_key": "spend", "direction": "at_most", "value": 20},
            {"dataset_id": 2, "metric_key": "net_sales", "direction": "at_least", "value": 70},
        ]
        identity, preview = self.draft_preview(weekly_targets=targets, include_anomalies=False, include_relationships=False)
        assessment = preview["result"]["weekly_target_assessments"]
        self.assertEqual([(item["status"], item["actual"], item["gap"]) for item in assessment], [("missed", 21, 1), ("met", 70, 0)])
        self.assertEqual([item["previous_observations"] for item in preview["result"]["metrics"]], [0, 0])

        saved = self.client.post(f"/api/v2/business-reports/jobs/{identity}/save-weekly")
        self.assertEqual(saved.status_code, 201, saved.text)
        self.assertEqual(saved.json()["settings"]["definition"]["weekly_targets"], targets)
        self.assertEqual(saved.json()["report"]["weekly_target_assessments"], assessment)
        send_job = self.client.post(f"/api/v2/business-reports/weekly-owner-jobs?preview_job_id={identity}&include_ai_analysis=false")
        self.assertEqual(send_job.status_code, 202, send_job.text)
        send_id = send_job.json()["job_id"]
        with patch.object(alerts, "load_dataframe_from_dataset", side_effect=lambda dataset: self.frames[dataset.id][1].copy()), \
                patch.object(alerts, "send_weekly_report_email", return_value={"recipients": ["owner@example.test"], "delivered_count": 1}) as send:
            analysis_worker.execute_job(send_id)
        delivery = self.client.get(f"/api/v2/business-reports/jobs/{send_id}")
        self.assertEqual(delivery.json()["status"], "succeeded", delivery.text)
        send.assert_called_once()
        digest = send.call_args.args[0]
        self.assertEqual(digest.cross_dataset_report["weekly_target_assessments"], assessment)
        for render in (build_weekly_report_email_text, build_weekly_report_email_html):
            email = render(digest)
            for text in ("Weekly targets", "At most CAD 20.00", "Target missed", "At least CAD 70.00", "Target met"):
                self.assertIn(text, email)
        archive_id = digest.cross_dataset_report["report_id"]
        self.put(name="Target cleared")
        archive = self.client.get(f"/api/v2/business-reports/{archive_id}")
        self.assertEqual(archive.json()["weekly_target_assessments"], assessment)

    def test_weekly_outlook_roles_regression_and_targets_survive_preview_save_and_delivery(self):
        with self.Session() as db:
            db.add(AppUser(id="owner", email="owner@example.test"))
            db.add(Organization(name="Owner workspace", owner_user_id="owner"))
            db.add(Dataset(id=4, user_id="owner", workspace_id="owner", file_path="unused.csv", file_name="Email.csv",
                           source_type="csv", source_config='{"selected_metric_columns":["expense"]}', row_count=840, column_count=3))
            db.commit()
        end = weekly_context()["window"]["end"]
        dates = pd.date_range(end=end, periods=120 * 7)
        rng = random.Random(495)
        ads = [rng.randint(70, 210) for _ in range(120)]
        emails = [rng.randint(60, 170) for _ in range(120)]
        sales = [3 * ads[j - 2] + .6 * emails[j - 1] + rng.uniform(-3, 3) if j >= 2 else 400 for j in range(120)]
        for identity, column, values in [(1, "spend", ads), (2, "net_sales", sales), (4, "expense", emails)]:
            self.frames[identity] = fixtures.SimpleNamespace(id=identity, file_name=f"Source {identity}.csv", source_type="csv",
                source_config=json.dumps({"selected_metric_columns": [column]})), pd.DataFrame(
                    {"date": dates, column: [item / 7 for item in values for _ in range(7)], "currency": "CAD"})
        metrics = fixtures.definition()["metrics"] + [dict(dataset_id=4, date_column="date", metric_key="expense", aggregation="sum")]
        outcome = {"dataset_id": 2, "metric_key": "net_sales"}
        input_roles = [{"dataset_id": 1, "metric_key": "spend"}, {"dataset_id": 4, "metric_key": "expense"}]
        target = {**outcome, "value": 0, "direction": "at_least"}
        identity, result = self.draft_preview(metrics=metrics, forecast_outcome=outcome, weekly_targets=[target],
            relationship_roles={"outcome": outcome, "inputs": input_roles}, include_anomalies=False, lag={"enabled": True, "maximum": 4})
        preview = result["result"]
        forecast = preview["outcome_forecast"]
        self.assertEqual((preview["grain"], forecast["grain"], forecast["status"]), ("daily", "weekly", "ready"))
        self.assertEqual(len(forecast["points"]), 4)
        self.assertEqual(forecast["points"][0]["period"], str(date.fromisoformat(end) + timedelta(days=1)))
        self.assertEqual(forecast["regression"]["status"], "ready")
        self.assertEqual(len(forecast["regression"]["inputs"]), 2)
        breakdown = forecast["regression"]["revenue_breakdown"]
        self.assertEqual(breakdown["status"], "ready", breakdown)
        self.assertEqual(breakdown["basis"], "modeled_components")
        self.assertEqual((breakdown["matched_periods"], breakdown["expected_periods"]), (1, 1))
        self.assertAlmostEqual(breakdown["observed"], sales[-1])
        pairs = {(item["lead_metric"], item["metric_b"]["id"]) for item in preview["findings"]}
        self.assertEqual(pairs, {("1:spend", "2:net_sales"), ("4:expense", "2:net_sales")})
        self.assertTrue(all(item["lag"] > 0 for item in preview["findings"]))
        self.assertEqual(preview["weekly_target_assessments"][0]["status"], "met")
        shift = forecast["regression"]["spending_shift"]
        self.assertEqual(shift["status"], "ready")
        self.assertEqual(shift["increase"]["id"], "1:spend")

        saved = self.client.post(f"/api/v2/business-reports/jobs/{identity}/save-weekly")
        self.assertEqual(saved.status_code, 201, saved.text)
        self.assertEqual(saved.json()["settings"]["definition"]["relationship_roles"]["inputs"], input_roles)
        self.assertEqual(saved.json()["report"]["outcome_forecast"], forecast)
        queued = self.client.post(f"/api/v2/business-reports/weekly-owner-jobs?preview_job_id={identity}&include_ai_analysis=false")
        self.assertEqual(queued.status_code, 202, queued.text)
        with patch.object(alerts, "load_dataframe_from_dataset", side_effect=lambda dataset: self.frames[dataset.id][1].copy()), \
                patch.object(alerts, "send_weekly_report_email", return_value={"recipients": ["owner@example.test"], "delivered_count": 1}) as send:
            analysis_worker.execute_job(queued.json()["job_id"])
        send.assert_called_once()
        digest = send.call_args.args[0]
        self.assertEqual(digest.cross_dataset_report["outcome_forecast"], forecast)
        for render in (build_weekly_report_email_text, build_weekly_report_email_html):
            text = render(digest)
            self.assertIn("Four-week outlook", text)
            self.assertIn("Predictive contributions", text)
            self.assertIn("Modeled revenue breakdown", text)
            self.assertIn("95% model range:", text)
            self.assertIn("Full modeled contribution of selected expenses", text)
            self.assertIn("not attributed to the selected expenses", text)
            self.assertIn("not proven organic revenue", text)
        self.assertIn("Same-budget spending test", build_weekly_report_email_text(digest))
        digest.cross_dataset_report["intelligence"]["include_forecast_actions"] = False
        self.assertNotIn("Same-budget spending test", build_weekly_report_email_text(digest))

    def test_single_source_outlook_does_not_forecast_from_an_incomplete_week(self):
        end = weekly_context()["window"]["end"]
        dates = pd.date_range(end=end, periods=20 * 7)
        source = self.frames[2][0]
        self.frames[2] = source, pd.DataFrame({"date": dates[:-1], "net_sales": 20, "currency": "CAD"})
        reference = fixtures.definition()["metrics"][1]
        outcome = {"dataset_id": 2, "metric_key": "net_sales"}
        _, preview = self.draft_preview(payload={**self.settings(include_anomalies=False), "metrics": [reference], "forecast_outcome": outcome})
        result = preview["result"]
        self.assertFalse(result["definition"]["include_relationships"])
        self.assertEqual(result["definition"]["scope"], "single")
        self.assertEqual(result["outcome_forecast"]["status"], "unavailable")
        self.assertIn("seven days", result["outcome_forecast"]["reason"])

    def test_one_dataset_previews_saves_and_queues_owner_delivery(self):
        with self.Session() as db:
            db.add(AppUser(id="owner", email="owner@example.test"))
            db.add(Organization(name="Owner workspace", owner_user_id="owner"))
            db.commit()
        window = weekly_context()["window"]
        dates = pd.date_range(window["start"], window["end"])
        self.frames[2] = self.frames[2][0], pd.DataFrame({"date": dates, "net_sales": 10, "currency": "CAD"})
        reference = fixtures.definition()["metrics"][1]
        target = {"dataset_id": 2, "metric_key": "net_sales", "direction": "at_least", "value": 70}
        identity, preview = self.draft_preview(payload={
            **self.settings(), "metrics": [reference], "weekly_targets": [target], "include_relationships": True,
        })
        self.assertEqual(preview["definition"]["scope"], "single")
        self.assertFalse(preview["definition"]["include_relationships"])
        self.assertEqual(preview["result"]["status"], "ready")
        self.assertEqual(preview["result"]["weekly_target_assessments"][0]["status"], "met")
        saved = self.client.post(f"/api/v2/business-reports/jobs/{identity}/save-weekly")
        self.assertEqual(saved.status_code, 201, saved.text)
        self.assertEqual(saved.json()["settings"]["definition"]["metrics"], [reference])
        self.assertTrue(saved.json()["settings"]["enabled"])
        queued = self.client.post(f"/api/v2/business-reports/weekly-owner-jobs?preview_job_id={identity}&include_ai_analysis=false")
        self.assertEqual(queued.status_code, 202, queued.text)
        send_id = queued.json()["job_id"]
        with patch.object(alerts, "load_dataframe_from_dataset", side_effect=lambda dataset: self.frames[dataset.id][1].copy()), \
                patch.object(alerts, "send_weekly_report_email", return_value={"recipients": ["owner@example.test"], "delivered_count": 1}) as send:
            analysis_worker.execute_job(send_id)
        delivered = self.client.get(f"/api/v2/business-reports/jobs/{send_id}").json()
        self.assertEqual(delivered["status"], "succeeded", delivered)
        send.assert_called_once()
        self.assertEqual(send.call_args.args[0].cross_dataset_report["dataset_count"], 1)

    def test_targets_must_be_numeric_and_unique_to_selected_metrics(self):
        target = {"dataset_id": 1, "metric_key": "spend", "direction": "at_most", "value": 0}
        for targets in ([target, target], [{**target, "metric_key": "unselected"}], [{**target, "value": "NaN"}],
                        [{**target, "value": True}], [{**target, "direction": "unknown"}]):
            with self.subTest(targets=targets):
                response = self.client.post("/api/v2/business-reports/weekly-preview-jobs", json=self.settings(weekly_targets=targets))
                self.assertEqual(response.status_code, 422, response.text)
        self.assertEqual(self.put(weekly_targets=[target])["definition"]["weekly_targets"], [target])

    def test_weekly_preview_save_and_future_delivery_use_recognizable_default_name(self):
        generated = "Report (034a3449-983d-4130-8cb4-c6d870713c06)"
        identity, result = self.draft_preview(name=generated)
        self.assertEqual(result["definition"]["name"], "Weekly Business Report")
        self.assertEqual(result["result"]["name"], "Weekly Business Report")
        saved = self.client.post(f"/api/v2/business-reports/jobs/{identity}/save-weekly")
        self.assertEqual(saved.status_code, 201, saved.text)
        self.assertEqual(saved.json()["report"]["name"], "Weekly Business Report")
        with self.Session() as db:
            preference = db.query(WeeklyReportPreference).one()
            self.assertEqual(json.loads(preference.weekly_report_definition)["name"], "Weekly Business Report")
            self.assertEqual(jobs.weekly_configuration(db, preference, "owner")["template"]["name"], "Weekly Business Report")

    def test_legacy_generated_name_keeps_current_report_accessible_without_rewriting_evidence(self):
        identity, _ = self.save_preview()
        evidence = self.client.post(f"/api/v2/business-reports/weekly-current/evidence?preview_job_id={identity}").json()
        generated = "Weekly Report (034a3449-983d-4130-8cb4-c6d870713c06)"
        with self.Session() as db:
            preference = db.query(WeeklyReportPreference).one()
            current = db.query(CurrentWeeklyReport).one()
            archive = db.get(BusinessReport, evidence["report_id"])
            for record, field in ((preference, "weekly_report_definition"), (current, "definition"), (archive, "definition")):
                setattr(record, field, json.dumps({**json.loads(getattr(record, field)), "name": generated}))
            snapshot = json.loads(current.snapshot)
            snapshot["name"] = snapshot["definition"]["name"] = generated
            current.snapshot = archive.snapshot = json.dumps(snapshot)
            archive.name = generated
            db.commit()
            original = (preference.weekly_report_definition, current.definition, current.snapshot, archive.snapshot)
        settings = self.client.get("/api/v2/business-reports/weekly-settings").json()
        self.assertEqual(settings["definition"]["name"], "Weekly Business Report")
        self.assertEqual(settings["current_report"]["analysis_job_id"], identity)
        self.assertEqual(settings["current_report"]["name"], "Weekly Business Report")
        self.assertEqual(settings["current_report"]["definition"]["name"], "Weekly Business Report")
        self.assertEqual(self.client.get(f"/api/v2/business-reports/{evidence['report_id']}").json()["name"], generated)
        with self.Session() as db:
            preference = db.query(WeeklyReportPreference).one()
            current = db.query(CurrentWeeklyReport).one()
            archive = db.get(BusinessReport, evidence["report_id"])
            self.assertEqual(jobs.weekly_configuration(db, preference, "owner")["template"]["name"], "Weekly Business Report")
            self.assertEqual((preference.weekly_report_definition, current.definition, current.snapshot, archive.snapshot), original)

    def test_preview_uses_draft_without_replacing_live_configuration_then_saves_both_once(self):
        self.put(name="Existing weekly settings")
        with self.Session() as db:
            preference = db.query(WeeklyReportPreference).one()
            preference.enabled = 1
            preference.recipient_emails = '["owner@example.test"]'
            preference.delivery_day = "friday"
            db.commit()
        identity, result = self.draft_preview(name="New preview", method="spearman", seasonal_business=True)
        self.assertEqual(result["result"]["definition"]["method"], "spearman")
        self.assertEqual(self.client.get("/api/v2/business-reports/weekly-settings").json()["definition"]["name"], "Existing weekly settings")
        saved = self.client.post(f"/api/v2/business-reports/jobs/{identity}/save-weekly")
        self.assertEqual(saved.status_code, 201, saved.text)
        self.assertEqual(saved.json()["report"]["name"], "New preview")
        self.assertEqual(saved.json()["settings"]["definition"]["name"], "New preview")
        reopened = self.client.get(f"/api/v2/business-reports/jobs/{identity}").json()
        self.assertTrue(reopened["weekly_settings_saved"])
        self.assertTrue(reopened["result"]["weekly_current"])
        self.assertEqual(reopened["result"]["analysis_job_id"], identity)
        self.assertNotIn("report_id", reopened["result"])
        self.assertEqual(reopened["definition"]["grain"], "weekly")
        with patch.object(jobs, "weekly_owner_recipient", return_value="owner@example.test"):
            send = self.client.post(f"/api/v2/business-reports/weekly-owner-jobs?preview_job_id={identity}")
        self.assertEqual(send.status_code, 202, send.text)
        with self.Session() as db:
            preference = db.query(WeeklyReportPreference).one()
            self.assertEqual(preference.enabled, 1)
            self.assertEqual(preference.delivery_day, "friday")
            self.assertEqual(json.loads(preference.recipient_emails), ["owner@example.test"])
            self.assertEqual(db.query(BusinessReport).count(), 0)
            self.assertEqual(db.query(CurrentWeeklyReport).count(), 1)
        retry = self.client.post(f"/api/v2/business-reports/jobs/{identity}/save-weekly")
        self.assertEqual(retry.status_code, 201, retry.text)
        self.assertEqual(retry.json()["report"]["analysis_job_id"], identity)
        # A lost response/retry must not overwrite a later explicitly saved configuration.
        self.put(name="Later settings")
        again = self.client.post(f"/api/v2/business-reports/jobs/{identity}/save-weekly")
        self.assertEqual(again.status_code, 409, again.text)
        self.assertEqual(self.client.get("/api/v2/business-reports/weekly-settings").json()["definition"]["name"], "Later settings")
        with self.Session() as db:
            self.assertEqual(db.query(BusinessReport).count(), 0)
        stale_send = self.client.post(f"/api/v2/business-reports/weekly-owner-jobs?preview_job_id={identity}")
        self.assertEqual(stale_send.status_code, 409, stale_send.text)

    def save_preview(self, **updates):
        identity, _ = self.draft_preview(**updates)
        response = self.client.post(f"/api/v2/business-reports/jobs/{identity}/save-weekly")
        self.assertEqual(response.status_code, 201, response.text)
        return identity, response.json()["report"]

    def test_rename_current_report_preserves_preview_and_delivery_preferences(self):
        identity, _ = self.draft_preview(name="Original")
        saved = self.client.post(f"/api/v2/business-reports/jobs/{identity}/save-weekly", json={"name": "First title"})
        self.assertEqual(saved.status_code, 201, saved.text)
        self.assertEqual(saved.json()["report"]["name"], "First title")
        with self.Session() as db:
            current = db.query(CurrentWeeklyReport).one()
            snapshot = current.snapshot
            preference = db.query(WeeklyReportPreference).one()
            delivery = (preference.enabled, preference.delivery_day, preference.recipient_emails)
        path = f"/api/v2/business-reports/weekly-current/name?preview_job_id={identity}"
        renamed = self.client.patch(path, json={"name": "Monday review"})
        self.assertEqual(renamed.status_code, 200, renamed.text)
        self.assertEqual(renamed.json()["report"]["name"], "Monday review")
        settings = self.client.get("/api/v2/business-reports/weekly-settings").json()
        self.assertEqual(settings["definition"]["name"], "Monday review")
        self.assertEqual(settings["current_report"]["analysis_job_id"], identity)
        self.assertEqual(settings["current_report"]["metrics"], saved.json()["report"]["metrics"])
        self.assertEqual(self.client.patch("/api/v2/business-reports/weekly-current/name?preview_job_id=old",
                                           json={"name": "Stale"}).status_code, 409)
        with self.Session() as db:
            self.assertEqual(db.query(CurrentWeeklyReport).one().snapshot, snapshot)
            preference = db.query(WeeklyReportPreference).one()
            self.assertEqual((preference.enabled, preference.delivery_day, preference.recipient_emails), delivery)

    def test_new_preview_replaces_one_current_report_even_when_the_name_changes(self):
        first, _ = self.save_preview(name="First report")
        second, report = self.save_preview(name="Replacement")
        self.assertNotEqual(first, second)
        self.assertEqual(report["name"], "Replacement")
        settings = self.client.get("/api/v2/business-reports/weekly-settings").json()
        self.assertEqual(settings["current_report"]["analysis_job_id"], second)
        self.assertEqual(self.client.get("/api/v2/business-reports?workflow=weekly").json(), [])
        with self.Session() as db:
            self.assertEqual(db.query(CurrentWeeklyReport).count(), 1)
            self.assertEqual(db.query(BusinessReport).count(), 0)
        self.assertEqual(self.client.post(f"/api/v2/business-reports/jobs/{first}/save-weekly").status_code, 409)
        self.assertFalse(self.client.get(f"/api/v2/business-reports/jobs/{first}").json()["weekly_settings_saved"])

    def test_imported_performance_reference_is_retained_in_weekly_setup(self):
        identity, _ = self.draft_preview(payload={**self.settings(), "weekly_performance_report_id": "copied-performance"})
        response = self.client.post(f"/api/v2/business-reports/jobs/{identity}/save-weekly")
        self.assertEqual(response.status_code, 201, response.text)
        report = response.json()["report"]
        settings = self.client.get("/api/v2/business-reports/weekly-settings").json()
        self.assertEqual(settings["definition"]["weekly_performance_report_id"], "copied-performance")
        self.assertEqual(report["definition"]["metrics"], settings["definition"]["metrics"])

    def test_saving_first_preview_enables_default_owner_schedule_without_sending(self):
        identity, _ = self.save_preview()
        self.assertTrue(self.client.get("/api/v2/business-reports/weekly-settings").json()["enabled"])
        with self.Session() as db:
            preference = db.query(WeeklyReportPreference).one()
            self.assertIsNone(preference.recipient_emails)
            self.assertEqual(preference.delivery_day, "monday")
            self.assertIsNone(preference.last_sent_at)
            self.assertEqual(db.query(ReportAnalysisJob).one().id, identity)

    def test_concurrent_previews_with_identical_settings_cannot_overwrite_a_newer_save(self):
        self.save_preview()
        first, _ = self.draft_preview()
        second, _ = self.draft_preview()
        self.assertEqual(self.client.post(f"/api/v2/business-reports/jobs/{second}/save-weekly").status_code, 201)
        self.assertEqual(self.client.post(f"/api/v2/business-reports/jobs/{first}/save-weekly").status_code, 409)
        self.assertEqual(self.client.get("/api/v2/business-reports/weekly-settings").json()["current_report"]["analysis_job_id"], second)

    def test_decision_evidence_is_immutable_and_survives_replacement_and_job_expiry(self):
        identity, _ = self.save_preview(name="Original evidence")
        # Preview jobs expire after a week; the current report must not depend on them.
        with self.Session() as db:
            db.query(ReportAnalysisJob).filter_by(id=identity).delete()
            db.commit()
        self.assertTrue(self.client.get("/api/v2/business-reports/weekly-settings").json()["current_report"]["weekly_current"])
        evidence = self.client.post(f"/api/v2/business-reports/weekly-current/evidence?preview_job_id={identity}")
        self.assertEqual(evidence.status_code, 201, evidence.text)
        evidence_id = evidence.json()["report_id"]
        self.assertEqual(self.client.post(f"/api/v2/business-reports/weekly-current/evidence?preview_job_id={identity}").json()["report_id"], evidence_id)
        self.save_preview(name="New current report")
        self.assertEqual(self.client.post(f"/api/v2/business-reports/weekly-current/evidence?preview_job_id={identity}").status_code, 409)
        self.assertEqual(self.client.get(f"/api/v2/business-reports/{evidence_id}").json()["name"], "Original evidence")
        self.assertEqual(self.client.get("/api/v2/business-reports?workflow=weekly").json(), [])
        self.client.delete("/api/v2/business-reports/weekly-settings")
        with self.Session() as db:
            self.assertEqual(db.query(CurrentWeeklyReport).count(), 0)
            self.assertEqual(db.query(BusinessReport).count(), 1)

    def test_current_report_is_workspace_scoped_and_source_cleanup_removes_it(self):
        identity, _ = self.save_preview()
        other = self.client.get("/api/v2/business-reports/weekly-settings", headers={"X-Workspace-Id": "someone-else"})
        self.assertIsNone(other.json()["current_report"])
        self.assertEqual(self.client.post(f"/api/v2/business-reports/weekly-current/evidence?preview_job_id={identity}", headers={"X-Workspace-Id": "someone-else"}).status_code, 409)
        with patch("app.modules.correlation.service.authorize_datasets", side_effect=HTTPException(403, "Access revoked")):
            self.assertEqual(self.client.get("/api/v2/business-reports/weekly-settings").status_code, 403)
        with self.Session() as db:
            cleanup_source(db, 1)
            db.commit()
            self.assertEqual(db.query(CurrentWeeklyReport).count(), 0)

    def test_current_report_and_settings_rollback_together(self):
        first, report = self.save_preview()
        identity, _ = self.draft_preview(name="Must not replace")
        with patch("app.modules.reports.weekly.apply_weekly_settings", side_effect=RuntimeError("Write failed")):
            with self.assertRaisesRegex(RuntimeError, "Write failed"):
                self.client.post(f"/api/v2/business-reports/jobs/{identity}/save-weekly")
        settings = self.client.get("/api/v2/business-reports/weekly-settings").json()
        self.assertEqual(settings["current_report"]["analysis_job_id"], first)
        self.assertEqual(settings["definition"]["name"], report["name"])

    def test_another_authorized_workspace_manager_can_use_the_current_report(self):
        identity, _ = self.save_preview()
        with patch.object(fixtures.router, "get_user_id", return_value="member"), \
                patch.object(jobs, "weekly_owner_recipient", return_value="owner@example.test"):
            self.assertEqual(self.client.get(f"/api/v2/business-reports/jobs/{identity}").status_code, 404)
            settings = self.client.get("/api/v2/business-reports/weekly-settings")
            self.assertEqual(settings.status_code, 200, settings.text)
            self.assertEqual(settings.json()["current_report"]["analysis_job_id"], identity)
            self.assertEqual(self.client.post(f"/api/v2/business-reports/weekly-current/evidence?preview_job_id={identity}").status_code, 201)
            send = self.client.post(f"/api/v2/business-reports/weekly-owner-jobs?preview_job_id={identity}")
            self.assertEqual(send.status_code, 202, send.text)

    def test_a_preview_already_frozen_as_decision_evidence_is_reused(self):
        identity, _ = self.draft_preview()
        evidence = self.client.post(f"/api/v2/business-reports/jobs/{identity}/save").json()
        saved = self.client.post(f"/api/v2/business-reports/jobs/{identity}/save-weekly")
        self.assertEqual(saved.status_code, 201, saved.text)
        self.assertEqual(saved.json()["report"]["report_id"], evidence["report_id"])
        frozen = self.client.post(f"/api/v2/business-reports/weekly-current/evidence?preview_job_id={identity}")
        self.assertEqual(frozen.json()["report_id"], evidence["report_id"])
        with self.Session() as db:
            self.assertEqual(db.query(BusinessReport).count(), 1)
            self.assertEqual(db.query(CurrentWeeklyReport).count(), 1)

    def test_weekly_save_requires_completed_preview_and_current_settings(self):
        response = self.client.post("/api/v2/business-reports/weekly-preview-jobs", json=self.settings())
        identity = response.json()["job_id"]
        self.assertEqual(self.client.post(f"/api/v2/business-reports/jobs/{identity}/save-weekly").status_code, 409)
        with self.Session() as db:
            db.get(ReportAnalysisJob, identity).status = "failed"
            db.commit()
        self.assertEqual(self.client.post(f"/api/v2/business-reports/jobs/{identity}/save-weekly").status_code, 409)
        identity, _ = self.draft_preview()
        self.put(name="Updated elsewhere")
        response = self.client.post(f"/api/v2/business-reports/jobs/{identity}/save-weekly")
        self.assertEqual(response.status_code, 409, response.text)
        self.assertIn("settings changed", response.text)
        with self.Session() as db:
            self.assertEqual(db.query(BusinessReport).count(), 0)

    def test_weekly_save_rolls_back_snapshot_when_settings_cannot_be_saved(self):
        identity, _ = self.draft_preview()
        with patch("app.modules.reports.weekly.apply_weekly_settings", side_effect=RuntimeError("Write failed")):
            with self.assertRaisesRegex(RuntimeError, "Write failed"):
                self.client.post(f"/api/v2/business-reports/jobs/{identity}/save-weekly")
        with self.Session() as db:
            self.assertEqual(db.query(BusinessReport).count(), 0)
            self.assertEqual(db.query(WeeklyReportPreference).count(), 0)
            self.assertIsNone(db.get(ReportAnalysisJob, identity).saved_report_id)

    def test_draft_preview_and_save_recheck_permissions_and_source_changes(self):
        with patch.object(fixtures.router, "require_workspace_data_manager", side_effect=HTTPException(403, "Read only")):
            self.assertEqual(self.client.post("/api/v2/business-reports/weekly-preview-jobs", json=self.settings()).status_code, 403)
        identity, _ = self.draft_preview()
        with patch.object(fixtures.router, "require_workspace_data_manager", side_effect=HTTPException(403, "Read only")):
            self.assertEqual(self.client.post(f"/api/v2/business-reports/jobs/{identity}/save-weekly").status_code, 403)
        self.assertEqual(self.client.post(f"/api/v2/business-reports/jobs/{identity}/save-weekly", headers={"X-Workspace-Id": "someone-else"}).status_code, 404)
        with self.Session() as db:
            from app.db.models import Dataset
            db.get(Dataset, 1).row_count += 1
            db.commit()
        response = self.client.post(f"/api/v2/business-reports/jobs/{identity}/save-weekly")
        self.assertEqual(response.status_code, 409, response.text)
        self.assertIn("dataset changed", response.text)

    def test_weekly_save_rejects_a_preview_from_a_previous_reporting_week(self):
        identity, result = self.draft_preview()
        from app.modules.reports.weekly import weekly_context
        future = weekly_context(date.fromisoformat(result["result"]["window"]["end"]) + timedelta(days=9))
        with patch("app.modules.reports.weekly.weekly_context", return_value=future):
            response = self.client.post(f"/api/v2/business-reports/jobs/{identity}/save-weekly")
        self.assertEqual(response.status_code, 409, response.text)
        self.assertIn("week or timezone changed", response.text)

    def test_settings_have_automatic_dates_and_enable_owner_delivery_without_sending(self):
        value = self.put()
        self.assertEqual(value["definition"]["grain"], "weekly")
        self.assertTrue(value["enabled"])
        start, end = (date.fromisoformat(value["window"][key]) for key in ("start", "end"))
        self.assertEqual((end - start).days, 6)
        self.assertEqual(start.weekday(), 0)
        self.assertEqual(end.weekday(), 6)
        self.assertEqual(date.fromisoformat(value["history_window"]["end"]), start - timedelta(days=1))
        bad = {**self.settings(), "grain": "daily"}
        self.assertEqual(self.client.put("/api/v2/business-reports/weekly-settings", json=bad).status_code, 422)
        with self.Session() as db:
            preference = db.query(WeeklyReportPreference).one()
            self.assertIsNone(preference.business_report_id)
            self.assertIsNone(preference.recipient_emails)
            self.assertEqual(db.query(BusinessReport).count(), 0)

    def test_weekly_timezone_catalog_offers_valid_regional_and_fixed_zones(self):
        settings = self.client.get("/api/v2/business-reports/weekly-settings").json()
        zones = settings["available_timezones"]
        self.assertEqual(len(zones), len(set(zones)))
        for zone in zones:
            ZoneInfo(zone)
        for zone in ("UTC", "America/St_Johns", "America/Halifax", "America/Toronto", "America/Winnipeg",
                     "America/Edmonton", "America/Vancouver", "Asia/Kolkata", "Asia/Kathmandu", "Europe/Kyiv",
                     "Africa/Lagos", "Australia/Adelaide", "Pacific/Chatham", "Etc/GMT+4", "Etc/GMT-14"):
            self.assertIn(zone, zones)
        self.assertNotIn("Factory", zones)
        self.assertNotIn("localtime", zones)
        self.assertEqual(len([zone for zone in zones if zone.startswith("Etc/GMT")]), 26)
        for zone in ("Asia/Kolkata", "Etc/GMT+4"):
            response = self.client.put("/api/v2/business-reports/weekly-settings",
                                       json={**self.settings(), "reporting_timezone": zone})
            self.assertEqual(response.status_code, 200, response.text)
            updated = response.json()
            self.assertEqual(updated["reporting_timezone"], zone)
            self.assertEqual(updated["definition"]["reporting_timezone"], zone)

    def test_weekly_timezone_dates_use_the_servers_rules_at_one_instant(self):
        now = datetime(2026, 12, 21, 5, 30, tzinfo=timezone.utc)
        context = weekly_settings_context("UTC", now=now)
        self.assertEqual(context["window"]["end"], "2026-12-20")
        for zone in context["available_timezones"]:
            expected = weekly_context(anchor=now.astimezone(ZoneInfo(zone)).date(), zone=zone)["window"]["end"]
            self.assertEqual(context["timezone_week_ends"].get(zone, context["window"]["end"]), expected)
        self.assertNotIn("America/Halifax", context["timezone_week_ends"])
        self.assertEqual(context["timezone_week_ends"]["America/Regina"], "2026-12-13")

    def test_saved_settings_ignore_manual_dates_and_preserve_recipients(self):
        with self.Session() as db:
            db.add(WeeklyReportPreference(workspace_id="owner", enabled=1, recipient_emails='["owner@example.test"]', delivery_day="friday"))
            db.commit()
        payload = {**self.settings(), "date_range": {"start": "2000-01-01", "end": "2000-01-02"}}
        response = self.client.put("/api/v2/business-reports/weekly-settings", json=payload)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertNotEqual(response.json()["definition"]["date_range"], payload["date_range"])
        with self.Session() as db:
            preference = db.query(WeeklyReportPreference).one()
            self.assertEqual(preference.enabled, 1)
            self.assertEqual(preference.delivery_day, "friday")
            self.assertEqual(json.loads(preference.recipient_emails), ["owner@example.test"])

    def test_weekly_settings_and_instant_snapshot_are_independent(self):
        saved = fixtures.BusinessReportWorkflowTests.save(self)
        self.client.post(f"/api/v2/business-reports/{saved['report_id']}/weekly")
        self.put(name="Independent weekly report", method="spearman", seasonal_business=True)
        self.assertEqual(self.client.get(f"/api/v2/business-reports/{saved['report_id']}").json()["definition"], saved["definition"])
        self.client.post("/api/v2/business-reports", json=fixtures.definition(grain="monthly"))
        self.client.delete(f"/api/v2/business-reports/{saved['report_id']}")
        value = self.client.get("/api/v2/business-reports/weekly-settings").json()
        self.assertEqual(value["definition"]["name"], "Independent weekly report")
        self.assertEqual(value["definition"]["grain"], "weekly")

    def test_legacy_daily_template_resets_timing_without_mutating_the_snapshot(self):
        payload = fixtures.definition(lag={"enabled": True, "minimum": 1, "maximum": 3, "direction": "a_leads_b"})
        saved = self.client.post("/api/v2/business-reports", json=payload).json()
        self.client.post(f"/api/v2/business-reports/{saved['report_id']}/weekly")
        value = self.client.get("/api/v2/business-reports/weekly-settings").json()["definition"]
        self.assertEqual(value["grain"], "weekly")
        self.assertEqual(value["lag"]["minimum"], 0)
        self.assertEqual(value["lag"]["maximum"], 12)
        self.assertFalse(value["pair_directions"])
        self.assertEqual(self.client.get(f"/api/v2/business-reports/{saved['report_id']}").json()["definition"], saved["definition"])

    def test_permission_and_source_checks_apply_to_weekly_settings(self):
        with patch.object(fixtures.router, "require_workspace_data_manager", side_effect=HTTPException(403, "Read only")):
            self.assertEqual(self.client.put("/api/v2/business-reports/weekly-settings", json=self.settings()).status_code, 403)
            self.assertEqual(self.client.delete("/api/v2/business-reports/weekly-settings").status_code, 403)
        payload = self.settings()
        payload["metrics"][1]["dataset_id"] = 3
        self.assertIn(self.client.put("/api/v2/business-reports/weekly-settings", json=payload).status_code, (403, 404))
        self.put()
        with patch.object(fixtures.router, "authorize_datasets", side_effect=HTTPException(403, "Access revoked")):
            self.assertEqual(self.client.get("/api/v2/business-reports/weekly-settings").status_code, 403)

    def test_deleting_settings_pauses_delivery_but_keeps_snapshots(self):
        fixtures.BusinessReportWorkflowTests.save(self)
        self.put()
        with self.Session() as db:
            db.query(WeeklyReportPreference).one().enabled = 1
            db.commit()
        response = self.client.delete("/api/v2/business-reports/weekly-settings")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertIsNone(response.json()["definition"])
        self.assertFalse(response.json()["enabled"])
        with self.Session() as db:
            self.assertEqual(db.query(BusinessReport).count(), 1)

    def test_source_removal_clears_its_weekly_settings_and_pauses_delivery(self):
        self.put()
        with self.Session() as db:
            preference = db.query(WeeklyReportPreference).one()
            preference.enabled = 1
            cleanup_source(db, 1)
            db.commit()
            self.assertIsNone(preference.weekly_report_definition)
            self.assertEqual(preference.enabled, 0)

    def test_workspace_retention_cleanup_removes_weekly_configuration_only_in_that_workspace(self):
        self.save_preview()
        with self.Session() as db:
            db.add(WeeklyReportPreference(workspace_id="other", enabled=1, weekly_report_definition='{"private":"other workspace"}'))
            db.add(CurrentWeeklyReport(workspace_id="other", user_id="other", job_id="other-preview", definition="{}", snapshot="{}"))
            db.commit()
            cleanup_workspace(db, "owner")
            db.commit()
            db.expire_all()
            self.assertIsNone(db.query(WeeklyReportPreference).filter_by(workspace_id="owner").one().weekly_report_definition)
            other = db.query(WeeklyReportPreference).filter_by(workspace_id="other").one()
            self.assertEqual(other.enabled, 1)
            self.assertEqual(json.loads(other.weekly_report_definition), {"private": "other workspace"})
            self.assertIsNone(db.get(CurrentWeeklyReport, "owner"))
            self.assertIsNotNone(db.get(CurrentWeeklyReport, "other"))

    def test_worker_uses_weekly_settings_and_lists_snapshots_separately(self):
        self.put(filters={"minimum_observations": 52})
        with self.Session() as db:
            preference = db.query(WeeklyReportPreference).one()
            job = jobs.enqueue_weekly(db, "owner", "owner", preference, include_ai=False, report_only=True)
            identity = job.id
            frozen = json.loads(job.definition)
            frozen["anchor"] = "2026-04-01"
            job.definition = json.dumps(frozen)
            db.commit()
        with patch.object(alerts, "load_dataframe_from_dataset", side_effect=lambda dataset: self.frames[dataset.id][1].copy()):
            analysis_worker.execute_job(identity)
        response = self.client.get(f"/api/v2/business-reports/jobs/{identity}").json()
        self.assertEqual(response["status"], "succeeded", response)
        report = response["result"]
        self.assertTrue(report["weekly_report"])
        self.assertEqual(report["grain"], "daily")
        self.assertEqual(report["analysis_grain"], "weekly")
        self.assertEqual(report["definition"]["filters"]["minimum_observations"], 52)
        self.assertTrue(all(metric["grain"] == "daily" for metric in report["anomaly_analysis"]["metrics"]))
        saved = self.client.post(f"/api/v2/business-reports/jobs/{identity}/save")
        self.assertEqual(saved.status_code, 201, saved.text)
        self.assertEqual(self.client.get("/api/v2/business-reports?workflow=weekly").json(), [])
        self.assertEqual(self.client.get("/api/v2/business-reports?workflow=instant").json(), [])
        # Older weekly snapshots have job provenance but no workflow marker.
        with self.Session() as db:
            snapshot = db.get(BusinessReport, saved.json()["report_id"])
            legacy = json.loads(snapshot.snapshot)
            legacy.pop("weekly_report")
            legacy.pop("weekly_history_kind")
            legacy["grain"] = "daily"
            snapshot.snapshot = json.dumps(legacy)
            db.commit()
        reopened = self.client.get(f"/api/v2/business-reports/{saved.json()['report_id']}").json()
        self.assertTrue(reopened["weekly_report"])
        self.assertEqual(reopened["grain"], "daily")
        self.assertEqual(len(self.client.get("/api/v2/business-reports?workflow=weekly").json()), 1)

    def test_changing_weekly_analysis_settings_invalidates_queued_work(self):
        self.put()
        with self.Session() as db:
            identity = jobs.enqueue_weekly(db, "owner", "owner", db.query(WeeklyReportPreference).one(), include_ai=False).id
        self.put(seasonal_business=True)
        with patch.object(alerts, "build_weekly_report_digest_for_workspace", side_effect=AssertionError("Changed settings")):
            analysis_worker.execute_job(identity)
        response = self.client.get(f"/api/v2/business-reports/jobs/{identity}").json()
        self.assertEqual(response["status"], "failed")
        self.assertIn("settings changed", response["error"])

    def test_weekly_relationship_history_excludes_the_partial_week_at_the_three_year_cutoff(self):
        frames = fixtures.fixture()
        dates = pd.date_range("2023-04-01", "2026-03-29")
        for identity, (dataset, _) in list(frames.items()):
            metric = "spend" if identity == 1 else "net_sales"
            frames[identity] = dataset, pd.DataFrame({"date": dates, metric: range(1, len(dates) + 1), "currency": "CAD"})
        preference = alerts.build_weekly_report_preference_response(None)
        report = alerts.build_weekly_cross_dataset_report(frames, preference, self.settings(), analysis_date=date(2026, 4, 1))
        expected = len(pd.date_range("2023-04-03", "2026-03-16", freq="W-MON"))
        self.assertEqual(report["findings"][0]["observations"], expected)

    def test_startup_migration_copies_only_same_workspace_legacy_settings_once(self):
        engine = create_engine("sqlite://")
        self.addCleanup(engine.dispose)
        self.enterContext(patch.object(legacy_schema, "engine", engine))
        with engine.begin() as connection:
            connection.execute(text("CREATE TABLE weekly_report_preferences (id INTEGER PRIMARY KEY, workspace_id TEXT, enabled INTEGER, delivery_day TEXT, business_report_id TEXT)"))
            connection.execute(text("CREATE TABLE business_reports (id TEXT PRIMARY KEY, workspace_id TEXT, definition TEXT)"))
            connection.execute(text("INSERT INTO business_reports VALUES ('saved', 'owner', :definition)"), {"definition": json.dumps(fixtures.definition())})
            connection.execute(text("INSERT INTO weekly_report_preferences VALUES (1, 'owner', 1, 'friday', 'saved'), (2, 'other', 1, 'monday', 'saved')"))
        legacy_schema.ensure_weekly_report_delivery_columns()
        with engine.begin() as connection:
            records = connection.execute(text("SELECT weekly_report_definition, enabled, delivery_day FROM weekly_report_preferences ORDER BY id")).all()
            self.assertEqual(json.loads(records[0][0]), fixtures.definition())
            self.assertEqual(records[0][1:], (1, "friday"))
            self.assertIsNone(records[1][0])
            connection.execute(text("UPDATE business_reports SET definition = '{}'"))
        legacy_schema.ensure_weekly_report_delivery_columns()
        with engine.begin() as connection:
            self.assertEqual(json.loads(connection.execute(text("SELECT weekly_report_definition FROM weekly_report_preferences WHERE id=1")).scalar()), fixtures.definition())

    def test_startup_migration_enables_untouched_reports_but_preserves_explicit_pauses(self):
        engine = create_engine("sqlite://")
        self.addCleanup(engine.dispose)
        self.enterContext(patch.object(legacy_schema, "engine", engine))
        with engine.begin() as connection:
            connection.execute(text("""CREATE TABLE weekly_report_preferences (
                id INTEGER PRIMARY KEY, workspace_id TEXT, enabled INTEGER, delivery_day TEXT,
                weekly_report_definition TEXT, recipient_emails TEXT, last_send_status TEXT)"""))
            connection.execute(text("CREATE TABLE business_reports (id TEXT PRIMARY KEY, workspace_id TEXT, definition TEXT)"))
            connection.execute(text("""INSERT INTO weekly_report_preferences VALUES
                (1, 'untouched', 0, 'monday', '{}', NULL, NULL),
                (2, 'paused', 0, 'friday', '{}', NULL, 'disabled'),
                (3, 'paused_tested', 0, 'monday', '{}', '["team@example.test"]', 'test_sent'),
                (4, 'enabled', 1, 'friday', '{}', '["team@example.test"]', 'sent'),
                (5, 'no_report', 0, 'monday', NULL, NULL, NULL)"""))
        legacy_schema.ensure_weekly_report_delivery_columns()
        with engine.begin() as connection:
            rows = connection.execute(text("SELECT enabled, delivery_settings_configured, delivery_day FROM weekly_report_preferences ORDER BY id")).all()
            self.assertEqual(rows, [(1, 0, "monday"), (0, 1, "friday"), (0, 1, "monday"), (1, 1, "friday"), (0, 0, "monday")])
            connection.execute(text("UPDATE weekly_report_preferences SET enabled=0, delivery_settings_configured=1 WHERE id=1"))
        legacy_schema.ensure_weekly_report_delivery_columns()
        with engine.begin() as connection:
            self.assertEqual(connection.execute(text("SELECT enabled FROM weekly_report_preferences WHERE id=1")).scalar(), 0)
