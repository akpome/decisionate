import copy
import json
import random
from datetime import date
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import pandas as pd
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.db.database import Base
from app.db.models import Dataset, IngestionWorkerHeartbeat, WeeklyReportPreference, utc_now
from app.modules.reports import router
from app.modules.reports.schemas import ReportDefinition, WeeklyReportSettings
from app.modules.reports.models import BusinessReport
from app.modules.reports.cleanup import cleanup_source, cleanup_workspace
from app.modules.reports.service import build_report, complete_week, previous_window, metric_value, prepare_report_series, decisions_for_report
from app.modules.datasets.services.metric_policy import FRAME_POLICY_KEY
from app.modules.decisions.models import Decision
from app.modules.alerts.router import build_weekly_cross_dataset_report, build_weekly_report_digest, validate_weekly_report_digest_for_delivery
from app.modules.alerts.schemas import WeeklyReportPreferenceResponse
from app.modules.alerts.email_delivery import build_weekly_report_email_html, build_weekly_report_email_text


FLAGS = {"CURATED_METRIC_DEFAULTS_BACKEND": "false", "CORRELATION_REPORTING_TIMEZONE": "UTC",
         "AI_PROVIDER": "", "AI_API_KEY": "", "OPENAI_API_KEY": ""}


def fixture():
    frames = {}
    for identity, key in ((1, "spend"), (2, "net_sales")):
        dataset = SimpleNamespace(id=identity, source_type="csv", file_name=f"Source {identity}.csv",
                                  source_config=json.dumps({"selected_metric_columns": [key]}))
        values = [float(i + 1) if identity == 1 else float(100 - i) for i in range(90)]
        frames[identity] = dataset, pd.DataFrame({"date": pd.date_range("2026-01-01", periods=90), key: values, "currency": "CAD"})
    return frames


def definition(**updates):
    return ReportDefinition(**{
        "name": "Marketing and sales review", "business_question": "How do advertising spending and store sales change together?",
        "metrics": [{"dataset_id": 1, "metric_key": "spend", "date_column": "date", "aggregation": "sum"},
                    {"dataset_id": 2, "metric_key": "net_sales", "date_column": "date", "aggregation": "sum"}],
        "date_range": {"start": "2026-03-23", "end": "2026-03-29"}, "grain": "daily", "method": "pearson",
        "filters": {"minimum_observations": 24},
        **updates,
    }).model_dump(mode="json")


class BusinessReportEngineTests(unittest.TestCase):
    def setUp(self):
        patcher = patch.dict("os.environ", FLAGS)
        patcher.start(); self.addCleanup(patcher.stop)
        self.frames = fixture()

    def test_metric_roles_test_only_selected_inputs_against_later_outcomes(self):
        from app.modules.reports.relationships import report_test_count
        rng = random.Random(247)
        a, b = [[rng.randint(100, 1000) for _ in range(90)] for _ in range(2)]
        outcome = [3 * a[i - 2] + 2 * b[i - 3] if i >= 3 else 900 for i in range(90)]
        frames = {}
        metrics = []
        for identity, name, values in ((1, "spend", a), (2, "net_sales", outcome), (3, "expense", b), (4, "orders", a)):
            dataset = SimpleNamespace(id=identity, source_type="csv", file_name=f"Source {identity}.csv",
                                      source_config=json.dumps({"selected_metric_columns": [name]}))
            frames[identity] = dataset, pd.DataFrame({"date": pd.date_range("2026-01-01", periods=90), name: values, "currency": "CAD"})
            metrics.append(dict(dataset_id=identity, metric_key=name, date_column="date", aggregation="sum"))
        roles = {"outcome": {"dataset_id": 2, "metric_key": "net_sales"}, "inputs": [
            {"dataset_id": 1, "metric_key": "spend"}, {"dataset_id": 3, "metric_key": "expense"}]}
        args = definition(metrics=metrics, relationship_roles=roles, lag={"enabled": True, "maximum": 4, "direction": "b_leads_a"})
        self.assertEqual(report_test_count(args), 8)
        report = build_report(frames, args)
        self.assertEqual(report["definition"]["relationship_roles"], roles)
        self.assertEqual({metric["dataset_id"] for metric in report["metrics"]}, {1, 2, 3, 4})
        self.assertEqual({(item["metric_a"]["dataset_id"], item["metric_b"]["dataset_id"], item["lag"], item["lead_metric"])
                          for item in report["findings"]}, {(1, 2, 2, "1:spend"), (3, 2, 3, "3:expense")})
        forecast = report["input_analysis"]
        self.assertEqual(forecast["metric"]["id"], "2:net_sales")
        self.assertNotIn("outcome_forecast", report)
        self.assertNotIn("points", forecast)
        regression = forecast["regression"]
        from app.modules.reports.service import report_analysis_facts
        brief = report_analysis_facts(report)["input_analysis"]
        self.assertNotIn("forecast_average", brief)
        self.assertNotIn("points", brief)
        self.assertNotIn("history", brief)
        self.assertEqual([row["predictive_share_percent"] for row in brief["input_model"]["inputs"]],
                         [row["share"] for row in regression["inputs"]])
        self.assertEqual(brief["input_model"]["inputs"][0]["candidate_test"], regression["inputs"][0]["scenario"])
        shift = regression["spending_shift"]
        self.assertEqual(shift["status"], "ready")
        self.assertEqual((shift["decrease"]["id"], shift["increase"]["id"]), ("3:expense", "1:spend"))
        self.assertEqual(brief["input_model"]["spending_shift"], shift)
        self.assertAlmostEqual(shift["outcome_change"], shift["amount"] * (3 - 2))
        for side, direction in (("decrease", -1), ("increase", 1)):
            before, after = (shift[side][key] for key in ("before", "after"))
            self.assertAlmostEqual(after - before, direction * shift["amount"])
            self.assertAlmostEqual(100 * shift["amount"] / before, shift[side]["percent"])
            self.assertLessEqual(shift[side]["percent"], 5.)
        self.assertEqual(regression["status"], "ready")
        self.assertEqual(regression["revenue_breakdown"]["status"], "ready")
        self.assertEqual(regression["revenue_breakdown"]["basis"], "modeled_components")
        self.assertEqual(regression["revenue_breakdown"]["observed"], next(item["value"] for item in report["metrics"] if item["id"] == "2:net_sales"))
        self.assertEqual(brief["input_model"]["revenue_breakdown"], regression["revenue_breakdown"])
        self.assertGreater(regression["error_reduction_percent"], 95)
        self.assertEqual([(item["metric"]["id"], item["lag"]) for item in regression["inputs"]], [("1:spend", 2), ("3:expense", 3)])
        self.assertAlmostEqual(sum(item["share"] for item in regression["inputs"]), 100.)
        for item, expected_coefficient in zip(regression["inputs"], (3, 2)):
            self.assertAlmostEqual(item["scenario"]["outcome_change"] / item["scenario"]["input_change"], expected_coefficient)
        from app.modules.reports.public import public_report
        self.assertEqual(public_report(report)["input_analysis"], forecast)

    def test_metric_roles_validate_assignments_in_both_report_modes(self):
        outcome = {"dataset_id": 2, "metric_key": "net_sales"}
        valid = {"outcome": outcome, "inputs": [{"dataset_id": 1, "metric_key": "spend"}]}
        for roles in ({**valid, "inputs": []}, {**valid, "inputs": [outcome]},
                      {**valid, "inputs": valid["inputs"] * 2}, {**valid, "outcome": {"dataset_id": 99, "metric_key": "sales"}}):
            with self.subTest(roles=roles), self.assertRaises(ValidationError):
                definition(relationship_roles=roles)
            with self.subTest(weekly_roles=roles), self.assertRaises(ValidationError):
                WeeklyReportSettings.model_validate({**definition(grain="weekly"), "relationship_roles": roles})
        with self.assertRaises(ValidationError):
            definition(relationship_roles=valid, lag={"maximum": 0})
        weekly = WeeklyReportSettings.model_validate({**definition(grain="weekly"), "relationship_roles": valid})
        self.assertEqual(weekly.relationship_roles.model_dump(), valid)
        self.assertEqual(weekly.lag.minimum, 1)
        outlook = WeeklyReportSettings.model_validate({**definition(grain="weekly"), "forecast_outcome": outcome})
        self.assertEqual(outlook.forecast_outcome.model_dump(), outcome)
        self.assertFalse(outlook.include_relationships)
        with self.assertRaises(ValidationError):
            definition(relationship_roles=valid, forecast_outcome=valid["inputs"][0])
        with self.assertRaises(ValidationError):
            definition(forecast_outcome={"dataset_id": 99, "metric_key": "net_sales"})
        self.assertNotIn("relationship_roles", definition())
        self.assertNotIn("outcome_forecast", build_report(self.frames, definition()))
        self.assertEqual(build_report(self.frames, definition())["findings"][0]["lag"], 0)

    def test_legacy_single_metric_selection_no_longer_projects_values(self):
        from app.modules.reports.service import report_analysis_facts
        dataset, _ = self.frames[2]
        dates = pd.date_range("2025-01-06", "2025-07-10")
        frame = pd.DataFrame({"date": dates, "net_sales": [4.] * len(dates), "currency": "CAD"})
        args = definition(scope="single", metrics=definition()["metrics"][1:], include_relationships=False, include_anomalies=False,
                          grain="weekly", forecast_outcome={"dataset_id": 2, "metric_key": "net_sales"},
                          date_range={"start": "2025-06-30", "end": "2025-07-09"})
        result = build_report({2: (dataset, frame)}, args)
        self.assertEqual(result["findings"], [])
        self.assertNotIn("outcome_forecast", result)
        self.assertNotIn("input_analysis", result)
        self.assertNotIn("outcome_forecast", report_analysis_facts(result))

    def test_combined_report_keeps_metric_and_anomaly_results_without_running_correlation(self):
        from app.modules.reports.relationships import report_test_count
        from app.modules.reports.service import report_analysis_facts

        original = definition(seasonal_business=True)
        relationship_report = build_report(self.frames, original)
        combined = {**original, "include_relationships": False, "included_findings": ["stale-finding"]}
        with patch("app.modules.reports.service.compute_report_pair", side_effect=AssertionError("No correlation")), \
             patch("app.modules.reports.service.adjust_bh", side_effect=AssertionError("No significance test")):
            result = build_report(self.frames, combined)
        self.assertEqual(result["metrics"], relationship_report["metrics"])
        self.assertEqual(result["anomaly_analysis"], relationship_report["anomaly_analysis"])
        self.assertEqual(result["observations"], relationship_report["observations"])
        self.assertEqual(result["findings"], [])
        self.assertEqual(result["included_findings"], [])
        self.assertEqual(result["status"], "ready")
        self.assertEqual(report_test_count(combined), 0)
        self.assertFalse(any("lag" in text or "significance" in text for text in result["limitations"]))
        self.assertEqual(report_analysis_facts(result)["relationship_analysis"], "not_requested")
        self.assertEqual(report_analysis_facts(result)["findings"], [])

    def test_combined_report_clears_stale_relationship_configuration_and_keeps_multi_source_contract(self):
        value = definition(include_relationships=False, source_run_id="old-run", included_findings=["old-finding"],
                           lag={"enabled": True, "maximum": 60}, pair_directions=[{
                               "metric_a": {"dataset_id": 1, "metric_key": "spend"},
                               "metric_b": {"dataset_id": 2, "metric_key": "net_sales"}, "direction": "a_leads_b"}])
        self.assertFalse(value["include_relationships"])
        self.assertFalse(value["lag"]["enabled"])
        self.assertEqual(value["pair_directions"], [])
        self.assertEqual(value["excluded_pairs"], [])
        self.assertIsNone(value["included_findings"])
        self.assertIsNone(value["source_run_id"])
        self.assertEqual(ReportDefinition(**value).model_dump(mode="json"), value)
        with self.assertRaises(ValidationError):
            definition(include_relationships=False, metrics=definition()["metrics"][:1])
        legacy = definition()
        legacy.pop("include_relationships")
        self.assertTrue(ReportDefinition(**legacy).include_relationships)
        self.assertGreater(len(build_report(self.frames, legacy)["findings"]), 0)

    def test_single_and_multi_reports_share_metric_and_anomaly_calculations(self):
        multi = build_report(self.frames, definition(seasonal_business=True))
        single = build_report({1: self.frames[1]}, definition(scope="single", metrics=definition()["metrics"][:1], seasonal_business=True))
        self.assertEqual(single["metrics"], multi["metrics"][:1])
        self.assertEqual(single["anomaly_analysis"]["metrics"], multi["anomaly_analysis"]["metrics"][:1])
        self.assertEqual(single["status"], "ready")
        self.assertEqual(single["findings"], [])
        self.assertFalse(any("cross-dataset" in item.lower() for item in single["warnings"]))

    def test_single_scope_cannot_weaken_multi_report_or_advanced_correlation_contracts(self):
        from app.modules.correlation.schemas import AnalysisCreate

        reference = definition()["metrics"][0]
        self.assertEqual(definition(scope="single", metrics=[reference])["scope"], "single")
        for updates in ({"metrics": [reference]}, {"scope": "single"}, {"scope": "single", "metrics": [reference, reference]},
                        {"scope": "single", "metrics": [reference], "lag": {"enabled": True}}):
            with self.assertRaises(ValidationError):
                definition(**updates)
        with self.assertRaises(ValidationError):
            AnalysisCreate(name="Single source", metrics=[reference], date_range=definition()["date_range"])

    def test_single_report_missing_source_is_limited_not_successful(self):
        result = build_report({}, definition(scope="single", metrics=definition()["metrics"][:1]))
        self.assertEqual(result["status"], "limited_coverage")
        self.assertEqual(result["metrics"], [])
        self.assertIn("no usable observations", result["warnings"][0])

    def test_weekly_report_can_send_one_source_but_keeps_multi_source_coverage_requirements(self):
        preference = WeeklyReportPreferenceResponse(enabled=True, cadence="weekly", delivery_day="monday", recipient_emails=["owner@example.test"], metric_focus=["1:spend"], include_recommendations=False)
        template = definition(scope="single", metrics=definition()["metrics"][:1])
        with patch("app.modules.alerts.router.complete_week", return_value=definition()["date_range"]):
            result = build_weekly_cross_dataset_report({1: self.frames[1]}, preference, template)
        self.assertEqual(result["definition"]["scope"], "single")
        self.assertEqual(result["status"], "ready")
        self.assertFalse(result["findings"])
        digest = SimpleNamespace(enabled=True, cross_dataset_report=result, recipient_emails=["owner@example.test"],
                                 metric_focus=["1:spend"], relationship_focus=[], metrics=result["metrics"], relationships=[])
        validate_weekly_report_digest_for_delivery(digest)
        digest.cross_dataset_report = {**result, "dataset_count": 0}
        with self.assertRaises(HTTPException):
            validate_weekly_report_digest_for_delivery(digest)
        with patch("app.modules.alerts.router.complete_week", return_value=definition()["date_range"]):
            partial = build_weekly_cross_dataset_report({1: self.frames[1]}, preference, definition())
        self.assertEqual(partial["definition"]["scope"], "multi")
        self.assertEqual(partial["status"], "limited_coverage")
        digest.cross_dataset_report = partial
        with self.assertRaises(HTTPException):
            validate_weekly_report_digest_for_delivery(digest)

    def test_observation_defaults_are_shared_while_report_validation_preserves_its_floor(self):
        from app.modules.correlation.schemas import ResultFilters

        self.assertEqual(definition()["filters"]["minimum_observations"], 24)
        self.assertEqual(definition(filters={"minimum_abs_coefficient": .5})["filters"]["minimum_observations"], 30)
        self.assertEqual(ResultFilters().minimum_observations, 30)
        self.assertEqual(ResultFilters(minimum_observations=2).minimum_observations, 2)
        for minimum in (24, 30, 48, 52, 3653):
            self.assertEqual(definition(filters={"minimum_observations": minimum})["filters"]["minimum_observations"], minimum)
        for minimum in (23, 3654):
            with self.assertRaises(ValidationError):
                definition(filters={"minimum_observations": minimum})

    def test_report_schema_defaults_to_daily_and_preserves_explicit_groupings(self):
        payload = definition()
        payload.pop("grain")
        self.assertEqual(ReportDefinition(**payload).grain, "daily")
        for grain in ("daily", "weekly", "monthly", "quarterly"):
            self.assertEqual(ReportDefinition(**{**payload, "grain": grain}).grain, grain)
        self.assertEqual(ReportDefinition(**{**payload, "grain": "week"}).grain, "weekly")

    def test_relationship_eligibility_uses_24_observations_without_a_hidden_30_floor(self):
        window = {"start": "2026-01-01", "end": "2026-01-24"}
        for observations in (23, 24):
            sources = {identity: (dataset, frame.iloc[:observations].copy()) for identity, (dataset, frame) in self.frames.items()}
            finding = build_report(sources, definition(date_range=window))["findings"][0]
            self.assertEqual(finding["observations"], observations)
            self.assertEqual(finding["eligible"], observations == 24)
            self.assertEqual("insufficient_overlap" in finding["warnings"], observations < 24)
        higher = build_report(sources, definition(date_range=window, filters={"minimum_observations": 30}))["findings"][0]
        self.assertFalse(higher["eligible"])

    def test_weekly_reports_share_the_30_default_and_preserve_explicit_template_thresholds(self):
        preference = WeeklyReportPreferenceResponse(enabled=False, cadence="weekly", delivery_day="monday", recipient_emails=[], metric_focus=["1:spend", "2:net_sales"], include_recommendations=True)
        for template, expected in ((None, 30), (definition(), 24), (definition(filters={"minimum_observations": 48}), 48), (definition(filters={"minimum_observations": 52}), 52), (definition(filters={"minimum_observations": 60}), 60)):
            with patch("app.modules.alerts.router.complete_week", return_value=definition()["date_range"]):
                report = build_weekly_cross_dataset_report(self.frames, preference, template)
            self.assertEqual(report["definition"]["filters"]["minimum_observations"], expected)

    def test_complete_week_and_equal_previous_window_exclude_partial_week(self):
        self.assertEqual(complete_week(date(2026, 4, 1)), {"start": "2026-03-23", "end": "2026-03-29"})
        self.assertEqual(complete_week(date(2026, 3, 29)), {"start": "2026-03-16", "end": "2026-03-22"})
        self.assertEqual(previous_window(complete_week(date(2026, 4, 1))), {"start": "2026-03-16", "end": "2026-03-22"})

    def test_weekly_values_are_not_lifetime_totals_and_relationships_use_longer_history(self):
        report = build_report(self.frames, definition())
        spend = report["metrics"][0]
        self.assertEqual(spend["value"], sum(range(82, 89)))
        self.assertEqual(spend["previous_value"], sum(range(75, 82)))
        self.assertEqual(spend["observations"], 7)
        self.assertGreater(report["findings"][0]["observations"], 30)
        self.assertEqual(report["status"], "ready")
        self.assertEqual(len(report["contrasts"]), 1)
        self.assertIn("not attribution", report["findings"][0]["interpretation"])

    def test_missing_days_and_zero_baselines_are_not_fabricated(self):
        dataset, frame = self.frames[1]
        frame.loc[frame.date.between("2026-03-16", "2026-03-22"), "spend"] = 0
        self.frames[1] = dataset, frame.loc[frame.date != "2026-03-24"].copy()
        metric = build_report(self.frames, definition())["metrics"][0]
        self.assertIsNone(metric["change_percent"])
        self.assertEqual(metric["observations"], 6)
        self.assertTrue(any("not treated as zero" in value for value in metric["warnings"]))

    def test_unavailable_dataset_is_limited_coverage_not_success(self):
        report = build_report({1: self.frames[1]}, definition(), unavailable=["Dataset unavailable: sales"])
        self.assertEqual(report["status"], "limited_coverage")
        self.assertEqual(report["findings"], [])
        self.assertTrue(report["warnings"])

    def test_all_null_buckets_and_entire_missing_baseline_remain_unavailable(self):
        dataset, frame = self.frames[1]
        frame.loc[frame.date.between("2026-03-16", "2026-03-22"), "spend"] = float("nan")
        frame.loc[frame.date == "2026-03-24", "spend"] = float("nan")
        report = build_report(self.frames, definition())
        metric = report["metrics"][0]
        self.assertIsNone(metric["previous_value"])
        self.assertIsNone(metric["change_percent"])
        self.assertEqual(metric["observations"], 6)
        self.assertIsNone(next(point["value"] for point in metric["trend"] if point["period"] == "2026-03-24"))

    def test_last_value_policy_follows_time_not_connector_row_order(self):
        frame = pd.DataFrame({"date": pd.to_datetime(["2026-03-24 18:00", "2026-03-24 09:00"]), "balance": [80., 100.]})
        frame.attrs[FRAME_POLICY_KEY] = {"selected": ["balance"], "descriptors": {
            "balance": {"columnKey": "balance", "aggregation": "LAST", "unit": "currency", "components": []}}}
        reference = {"dataset_id": 1, "date_column": "date", "metric_key": "balance", "aggregation": "policy"}
        self.assertEqual(metric_value(frame, frame.date, reference), 80.)
        result = prepare_report_series({1: (self.frames[1][0], frame)}, [reference], {
            "grain": "daily", "date_range": {"start": "2026-03-24", "end": "2026-03-24"}, "reporting_timezone": "UTC"})
        self.assertEqual(result["1:balance"].value.iloc[0], 80.)

    def test_partial_baseline_withholds_comparison_instead_of_inventing_growth(self):
        dataset, frame = self.frames[2]
        self.frames[2] = dataset, frame.loc[frame.date != "2026-03-17"].copy()
        metric = build_report(self.frames, definition())["metrics"][1]
        self.assertIsNone(metric["change_percent"])
        self.assertIsNone(metric["change"])
        self.assertEqual(metric["previous_observations"], 6)

    def test_missing_dates_are_explicit_gaps_in_trend_charts(self):
        dataset, frame = self.frames[1]
        self.frames[1] = dataset, frame.loc[frame.date != "2026-03-24"].copy()
        metric = build_report(self.frames, definition())["metrics"][0]
        self.assertEqual(len(metric["trend"]), 7)
        self.assertIsNone(next(point["value"] for point in metric["trend"] if point["period"] == "2026-03-24"))

    def test_curated_ratios_use_component_totals_not_sums_of_daily_ratios(self):
        frame = pd.DataFrame({"date": pd.to_datetime(["2026-03-23", "2026-03-24"]), "sales": [100, 100], "orders": [1, 9], "aov": [100, 100 / 9]})
        frame.attrs[FRAME_POLICY_KEY] = {"descriptors": {"aov": {"columnKey": "aov", "operation": "ratio", "components": ["sales", "orders"], "aggregation": "AVG"}}}
        value = metric_value(frame, frame.date, {"metric_key": "aov", "aggregation": "policy"})
        self.assertEqual(value, 20)

    def test_different_currencies_are_flagged_without_inventing_conversion(self):
        self.frames[2][1]["currency"] = "USD"
        report = build_report(self.frames, definition())
        self.assertEqual([metric["currency"] for metric in report["metrics"]], ["CAD", "USD"])
        self.assertIn("different_currencies_no_conversion", report["findings"][0]["warnings"])

    def test_report_lag_is_calendar_aligned_even_when_one_source_has_missing_dates(self):
        rng = random.Random(5)
        values = [rng.uniform(10, 100) for _ in range(90)]
        self.frames[1][1]["spend"] = values
        self.frames[2][1]["net_sales"] = [7., 8., *values[:-2]]
        dataset, frame = self.frames[1]
        self.frames[1] = dataset, frame.loc[frame.date != "2026-02-14"].copy()
        report = build_report(self.frames, definition(lag={"enabled": True, "maximum": 3}))
        finding = report["findings"][0]
        self.assertEqual(finding["lag"], 2)
        self.assertAlmostEqual(finding["coefficient"], 1, places=10)
        self.assertIn("calendar", finding["lag_unit"])
        self.assertIn("incomplete_shared_history", finding["warnings"])

    def test_unapproved_metrics_and_aggregation_are_rejected(self):
        for key, value in (("metric_key", "currency"), ("aggregation", "avg"), ("date_column", "unknown")):
            payload = definition()
            payload["metrics"][0][key] = value
            with self.assertRaises(ValueError):
                build_report(self.frames, payload)

    def test_report_preserves_selected_findings_and_does_not_require_correlation(self):
        report = build_report(self.frames, definition(included_findings=[]))
        self.assertEqual(report["included_findings"], [])
        self.assertTrue(report["observations"])
        self.assertTrue(report["metrics"])
        self.assertTrue(report["findings"])
        with self.assertRaises(ValueError):
            build_report(self.frames, definition(included_findings=["not-a-finding"]))

    def test_weekly_digest_uses_cross_dataset_review_and_escaped_email_content(self):
        preference = WeeklyReportPreferenceResponse(enabled=True, cadence="weekly", delivery_day="monday",
            recipient_emails=["owner@example.test"], metric_focus=["1:spend", "2:net_sales"], include_recommendations=True)
        frames = {item.id: frame for item, frame in self.frames.values()}
        with patch("app.modules.alerts.router.complete_week", return_value=definition()["date_range"]), \
             patch("app.modules.alerts.router.load_dataframe_from_dataset", side_effect=lambda dataset: frames[dataset.id]):
            digest = build_weekly_report_digest(preference, [item for item, _ in self.frames.values()], include_ai_analysis=False)
        self.assertEqual(digest.metrics[0].total, sum(range(82, 89)))
        self.assertEqual(digest.cross_dataset_report["dataset_count"], 2)
        self.assertEqual(digest.cross_dataset_report["name"], "Weekly Business Report")
        validate_weekly_report_digest_for_delivery(digest)
        digest.cross_dataset_report["intelligence"]["summary"] = "<script>unsafe</script>"
        markup = build_weekly_report_email_html(digest)
        self.assertIn("&lt;script&gt;unsafe", markup)
        self.assertNotIn("<script>", markup)
        self.assertIn("Priority findings", build_weekly_report_email_text(digest))
        self.assertIn("Recommended investigations", build_weekly_report_email_text(digest))
        self.assertNotIn("Average:", build_weekly_report_email_text(digest))
        digest.cross_dataset_report["status"] = "limited_coverage"
        with self.assertRaises(HTTPException):
            validate_weekly_report_digest_for_delivery(digest)

    def test_weekly_template_does_not_reinterpret_monthly_lag_as_weeks(self):
        preference = WeeklyReportPreferenceResponse(enabled=False, cadence="weekly", delivery_day="monday", recipient_emails=[], metric_focus=[], include_recommendations=True)
        template = definition(grain="monthly", lag={"enabled": True, "minimum": 0, "maximum": 3, "direction": "a_leads_b"})
        with patch("app.modules.alerts.router.complete_week", return_value=definition()["date_range"]):
            report = build_weekly_cross_dataset_report(self.frames, preference, template)
        self.assertTrue(report["definition"]["lag"]["enabled"])
        self.assertEqual(report["definition"]["grain"], "weekly")
        self.assertEqual(report["analysis_grain"], "weekly")
        self.assertEqual(report["grain"], "daily")
        self.assertEqual(report["definition"]["lag"]["maximum"], 12)
        self.assertTrue(all(item["lag"] == 0 and item["lag_unit"] == "calendar weekly periods" for item in report["findings"]))
        self.assertFalse(any("not reused" in warning for warning in report["warnings"]))

    def test_weekly_targets_do_not_assume_missing_days_are_zero(self):
        preference = WeeklyReportPreferenceResponse(enabled=True, cadence="weekly", delivery_day="monday",
            recipient_emails=["owner@example.test"], metric_focus=[], include_recommendations=False)
        dataset, frame = self.frames[1]
        self.frames[1] = dataset, frame.loc[frame.date != pd.Timestamp("2026-03-28")].copy()
        frames = {item.id: rows for item, rows in self.frames.values()}
        template = {**definition(grain="weekly", include_relationships=False), "weekly_targets": [
            {"dataset_id": 1, "metric_key": "spend", "direction": "at_most", "value": 1000},
        ]}
        with patch("app.modules.alerts.router.load_dataframe_from_dataset", side_effect=lambda dataset: frames[dataset.id]):
            digest = build_weekly_report_digest(preference, [item for item, _ in self.frames.values()], report_definition=template,
                                                include_ai_analysis=False, analysis_date=date(2026, 4, 1))
        result, = digest.cross_dataset_report["weekly_target_assessments"]
        self.assertEqual((result["status"], result["reason"], result["observed_days"], result["actual"]), ("not_assessed", "incomplete_week", 6, None))
        for render in (build_weekly_report_email_text, build_weekly_report_email_html):
            self.assertIn("Not enough data to assess (6 of 7 days have usable results)", render(digest))

    def test_weekly_targets_require_matching_units_and_treat_zero_as_observed(self):
        from app.modules.reports.metric_targets import assess_weekly_targets

        target = {"dataset_id": 1, "metric_key": "spend", "direction": "at_most", "value": 0}
        available = {"id": "1:spend", "value": 0, "observations": 7, "expected_periods": 7}
        confirmed, = assess_weekly_targets([target], [available], {1: "Source 1"})
        self.assertEqual((confirmed["status"], confirmed["actual"], confirmed["gap"]), ("met", 0, 0))
        unresolved, = assess_weekly_targets([target], [{**available, "currency_unresolved": True}], {1: "Source 1"})
        self.assertEqual((unresolved["status"], unresolved["reason"]), ("not_assessed", "currency_unavailable"))
        unavailable, = assess_weekly_targets([target], [], {1: "Source 1"})
        self.assertEqual((unavailable["status"], unavailable["reason"]), ("not_assessed", "metric_unavailable"))

    def test_report_targets_compare_the_full_filtered_window_in_the_metric_units(self):
        dataset, north = self.frames[1]
        north = north.assign(branch="North")
        self.frames[1] = dataset, pd.concat([north, north.assign(branch="South", spend=999)], ignore_index=True)
        targets = [
            {"dataset_id": 1, "metric_key": "spend", "direction": "at_least", "value": 595},
            {"dataset_id": 2, "metric_key": "net_sales", "direction": "at_most", "value": 100},
        ]
        for grain in ("daily", "weekly"):
            with self.subTest(grain=grain):
                setup = definition(grain=grain, include_relationships=False, include_anomalies=False, metric_targets=targets,
                                   dimension_filters=[{"dataset_id": 1, "column": "branch", "values": ["North"]}])
                report = build_report(self.frames, setup)
                spend, sales = report["metric_target_assessments"]
                self.assertEqual((spend["status"], spend["actual"], spend["gap"], spend["currency"]), ("met", 595, 0, "CAD"))
                self.assertEqual((sales["status"], sales["actual"], sales["gap"]), ("missed", 112, 12))

    def test_report_targets_withhold_incomplete_data_and_unknown_currency(self):
        from app.modules.reports.metric_targets import assess_metric_targets
        target = {"dataset_id": 1, "metric_key": "spend", "direction": "at_most", "value": 0}
        dataset, frame = self.frames[1]
        self.frames[1] = dataset, frame[frame.date != pd.Timestamp("2026-03-28")]
        setup = definition(scope="single", metrics=definition()["metrics"][:1], metric_targets=[target], include_anomalies=False)
        assessment, = build_report(self.frames, setup)["metric_target_assessments"]
        self.assertEqual((assessment["status"], assessment["reason"], assessment["actual"], assessment["gap"]), ("not_assessed", "incomplete_period", None, None))
        self.assertEqual((assessment["observed_periods"], assessment["expected_periods"]), (6, 7))
        row = {"id": "1:spend", "value": 0, "observations": 1, "expected_periods": 1}
        self.assertEqual(assess_metric_targets([target], [row], {})[0]["status"], "met")
        self.assertEqual(assess_metric_targets([target], [{**row, "currency_unresolved": True}], {})[0]["reason"], "currency_unavailable")

    def test_instant_grouping_does_not_change_weekly_values_coverage_or_anomalies(self):
        preference = WeeklyReportPreferenceResponse(enabled=False, cadence="weekly", delivery_day="monday", recipient_emails=[], metric_focus=[], include_recommendations=True)
        original = None
        for grain in ("daily", "weekly", "monthly", "quarterly"):
            with self.subTest(grain=grain):
                template = definition(grain=grain, pair_directions=[{"metric_a": {"dataset_id": 1, "metric_key": "spend"},
                    "metric_b": {"dataset_id": 2, "metric_key": "net_sales"}, "direction": "a_leads_b"}])
                before = copy.deepcopy(template)
                report = build_weekly_cross_dataset_report(self.frames, preference, template, analysis_date=date(2026, 4, 1))
                self.assertEqual(template, before)
                self.assertEqual(report["window"], complete_week(date(2026, 4, 1)))
                self.assertEqual(report["definition"]["grain"], "weekly")
                self.assertEqual(report["definition"]["pair_directions"][0]["direction"], "a_leads_b" if grain == "weekly" else "same_period")
                self.assertEqual(report["metrics"][0]["expected_periods"], 7)
                self.assertEqual(len(report["metrics"][0]["trend"]), 7)
                self.assertTrue(all(item["grain"] == "daily" for item in report["anomaly_analysis"]["metrics"]))
                self.assertEqual(report["history_window"]["end"], "2026-03-22")
                self.assertTrue(all(point["period"] < "2026-03-23" for finding in report["findings"] for point in finding["evidence"]))
                summary = {key: report[key] for key in ("metrics", "anomaly_analysis", "window", "previous_window")}
                if original is None:
                    original = summary
                self.assertEqual(summary, original)

    def test_weekly_summary_preserves_a_known_two_week_relationship_lag(self):
        rng = random.Random(47)
        lead = [rng.uniform(10, 100) for _ in range(140)]
        follow = [rng.uniform(10, 100) for _ in range(2)] + lead[:-2]
        dates = pd.date_range(end="2026-03-29", periods=7 * len(lead))
        frames = {identity: (dataset, pd.DataFrame({"date": dates,
            key: [values[index // 7] for index in range(len(dates))], "currency": "CAD"}))
            for (identity, key, values), (dataset, _) in zip(((1, "spend", lead), (2, "net_sales", follow)), self.frames.values())}
        preference = WeeklyReportPreferenceResponse(enabled=False, cadence="weekly", delivery_day="monday", recipient_emails=[], metric_focus=[], include_recommendations=True)
        template = definition(grain="weekly", filters={"minimum_observations": 52},
            lag={"enabled": True, "minimum": 0, "maximum": 3, "direction": "a_leads_b"})
        report = build_weekly_cross_dataset_report(frames, preference, template, analysis_date=date(2026, 4, 1))
        finding = report["findings"][0]
        self.assertTrue(finding["eligible"])
        self.assertEqual(finding["lag"], 2)
        self.assertEqual(finding["lag_unit"], "calendar weekly periods")
        self.assertGreater(finding["observations"], 52)
        self.assertIn("2 weeks ahead", finding["business_summary"])
        self.assertAlmostEqual(report["metrics"][0]["value"], 7 * lead[-1])

    def test_report_week_changes_do_not_leak_into_earlier_weekly_relationships(self):
        preference = WeeklyReportPreferenceResponse(enabled=False, cadence="weekly", delivery_day="monday",
            recipient_emails=[], metric_focus=[], include_recommendations=True)
        template = definition(grain="weekly")
        original = build_weekly_cross_dataset_report(self.frames, preference, template, analysis_date=date(2026, 4, 1))
        changed_frames = {identity: (dataset, frame.copy()) for identity, (dataset, frame) in self.frames.items()}
        changed_frames[1][1].loc[changed_frames[1][1].date >= "2026-03-23", "spend"] = 1e9
        changed = build_weekly_cross_dataset_report(changed_frames, preference, template, analysis_date=date(2026, 4, 1))
        self.assertEqual(changed["findings"], original["findings"])
        self.assertNotEqual(changed["metrics"][0]["value"], original["metrics"][0]["value"])
        self.assertEqual([point["period"] for point in changed["metrics"][0]["trend"]],
                         [str(day.date()) for day in pd.date_range("2026-03-23", "2026-03-29")])
        changed_frames[1] = changed_frames[1][0], changed_frames[1][1].loc[changed_frames[1][1].date != "2026-03-25"].copy()
        missing = build_weekly_cross_dataset_report(changed_frames, preference, template, analysis_date=date(2026, 4, 1))
        self.assertEqual(missing["metrics"][0]["observations"], 6)
        self.assertIsNone(missing["metrics"][0]["change_percent"])
        self.assertIsNone(missing["metrics"][0]["trend"][2]["value"])

    def test_weekly_default_analysis_uses_weekly_without_changing_its_completed_week_window(self):
        preference = WeeklyReportPreferenceResponse(enabled=False, cadence="weekly", delivery_day="monday", recipient_emails=["owner@example.test"], metric_focus=["1:spend", "2:net_sales"], include_recommendations=True)
        report = build_weekly_cross_dataset_report(self.frames, preference, analysis_date=date(2026, 4, 1))
        self.assertEqual(report["analysis_grain"], "weekly")
        self.assertEqual(report["grain"], "daily")
        self.assertEqual(report["window"], {"start": "2026-03-23", "end": "2026-03-29"})
        self.assertEqual(report["definition"]["filters"]["minimum_observations"], 30)
        self.assertTrue(all(item["lag_unit"] == "calendar weekly periods" for item in report["findings"]))

    def test_weekly_ai_receives_bounded_summaries_not_raw_trends_or_evidence(self):
        preference = WeeklyReportPreferenceResponse(enabled=False, cadence="weekly", delivery_day="monday", recipient_emails=[], metric_focus=["1:spend", "2:net_sales"], include_recommendations=True)
        with patch("app.modules.alerts.router.complete_week", return_value=definition()["date_range"]), \
             patch("app.modules.alerts.router.load_dataframe_from_dataset", side_effect=lambda dataset: self.frames[dataset.id][1].copy()), \
             patch("app.modules.alerts.router.generate_structured_analysis", return_value=None) as ai:
            build_weekly_report_digest(preference, [pair[0] for pair in self.frames.values()])
        ai.assert_called_once()
        facts = ai.call_args.kwargs["facts"]
        statements = ai.call_args.kwargs["approved_statements"]
        self.assertEqual(facts["window"], definition()["date_range"])
        self.assertIn("Source 1.csv", json.dumps(statements))
        self.assertIn("Source 2.csv", json.dumps(statements))
        self.assertLessEqual(len(statements["recommendations"]), 5)
        self.assertLess(len(json.dumps(statements)), 12000)
        self.assertFalse({"trends", "baselines", "evidence"}.intersection(facts))


class BusinessReportWorkflowTests(unittest.TestCase):
    def setUp(self):
        patcher = patch.dict("os.environ", FLAGS)
        patcher.start(); self.addCleanup(patcher.stop)
        self.frames = fixture()
        self.engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
        Base.metadata.create_all(self.engine)
        self.Session = sessionmaker(bind=self.engine)
        self.addCleanup(self.engine.dispose)
        with self.Session() as db:
            db.add(IngestionWorkerHeartbeat(name="reports-analysis", last_seen_at=utc_now()))
            for identity, (dataset, frame) in self.frames.items():
                db.add(Dataset(id=identity, user_id="owner", workspace_id="owner", file_name=dataset.file_name,
                               file_path="unused.csv", source_type="csv", source_config=dataset.source_config,
                               row_count=len(frame), column_count=len(frame.columns)))
            db.add(Dataset(id=3, user_id="someone-else", workspace_id="someone-else", file_name="private.csv", file_path="private.csv", source_type="csv", row_count=0, column_count=0))
            db.commit()
        for name, replacement in (("SessionLocal", self.Session), ("get_user_id", lambda request: "owner"),
                                  ("get_workspace_id", lambda request, user: request.headers.get("X-Workspace-Id", "owner")),
                                  ("get_workspace_role", lambda request: "owner"),
                                  ("require_workspace_data_manager", lambda request: None),
                                  ("load_dataframe_from_dataset", lambda dataset: self.frames[dataset.id][1].copy())):
            p = patch.object(router, name, replacement); p.start(); self.addCleanup(p.stop)
        from app.modules.reports import jobs
        from app.infrastructure import analysis_worker
        for module in (jobs, analysis_worker):
            p = patch.object(module, "SessionLocal", self.Session); p.start(); self.addCleanup(p.stop)
        # Legacy HTTP clients wait for the queue; this test harness explicitly
        # drains it instead of starting a service for every API test.
        async def drain_job(identity, user, workspace):
            analysis_worker.execute_job(identity)
            return await jobs.wait_for_job(identity, user, workspace, timeout=.1)
        p = patch.object(router, "wait_for_job", drain_job); p.start(); self.addCleanup(p.stop)
        app = FastAPI(); app.include_router(router.router)
        self.client = TestClient(app); self.addCleanup(self.client.close)

    def save(self):
        response = self.client.post("/api/v2/business-reports", json=definition())
        self.assertEqual(response.status_code, 201, response.text)
        return response.json()

    def test_rename_report_preserves_saved_evidence_and_scope(self):
        preview = self.client.post("/api/v2/business-reports/preview", json=definition()).json()
        saved = self.client.post(f"/api/v2/business-reports/jobs/{preview['analysis_job_id']}/save",
                                 json={"name": "Preview title"})
        self.assertEqual(saved.status_code, 201, saved.text)
        before = saved.json()
        self.assertEqual(before["name"], "Preview title")
        identity = before["report_id"]
        path = f"/api/v2/business-reports/{identity}"
        with self.Session() as db:
            snapshot = db.get(BusinessReport, identity).snapshot
        renamed = self.client.patch(f"{path}/name", json={"name": "  Sales review  "})
        self.assertEqual(renamed.status_code, 200, renamed.text)
        result = self.client.get(path).json()
        self.assertEqual(result["name"], "Sales review")
        self.assertEqual(result["definition"]["name"], "Sales review")
        self.assertEqual(result["metrics"], before["metrics"])
        self.assertEqual(result["report_id"], identity)
        with self.Session() as db:
            self.assertEqual(db.get(BusinessReport, identity).snapshot, snapshot)
            self.assertEqual(db.query(BusinessReport).count(), 1)
        self.assertEqual(self.client.patch(f"{path}/name", json={"name": "  "}).status_code, 422)
        self.assertEqual(self.client.patch(f"{path}/name", json={"name": "Other"}, headers={"X-Workspace-Id": "someone-else"}).status_code, 404)
        with patch.object(router, "get_workspace_role", return_value="viewer"):
            self.assertEqual(self.client.patch(f"{path}/name", json={"name": "Viewer"}).status_code, 403)

    def test_report_target_snapshot_is_preserved_on_save_and_share_but_not_weekly_copy(self):
        from app.modules.reports.public import public_report
        target = {"dataset_id": 1, "metric_key": "spend", "direction": "at_most", "value": 600}
        payload = definition(scope="single", metrics=definition()["metrics"][:1], metric_targets=[target],
                             include_anomalies=False, include_ai_analysis=False)
        preview = self.client.post("/api/v2/business-reports/preview", json=payload)
        self.assertEqual(preview.status_code, 200, preview.text)
        report = preview.json()
        self.assertEqual(report["definition"]["metric_targets"], [target])
        assessments = report["metric_target_assessments"]
        self.assertEqual((assessments[0]["status"], assessments[0]["actual"]), ("met", 595))
        self.frames[1][1]["spend"] = 1e9  # Saving the preview must not rescore it.
        saved = self.client.post(f"/api/v2/business-reports/jobs/{report['analysis_job_id']}/save")
        self.assertEqual(saved.status_code, 201, saved.text)
        report_id = saved.json()["report_id"]
        reopened = self.client.get(f"/api/v2/business-reports/{report_id}").json()
        self.assertEqual(reopened["metric_target_assessments"], assessments)
        self.assertEqual(public_report(reopened)["metric_target_assessments"], assessments)
        self.assertEqual(self.client.post(f"/api/v2/business-reports/{report_id}/weekly").status_code, 200)
        with self.Session() as db:
            settings = json.loads(db.query(WeeklyReportPreference).one().weekly_report_definition)
            self.assertNotIn("metric_targets", settings)
            self.assertFalse(settings.get("weekly_targets"))

    def test_performance_insights_stores_weekly_targets_without_scoring_them_over_the_report_dates(self):
        target = {"dataset_id": 1, "metric_key": "spend", "direction": "at_most", "value": 100}
        payload = definition(scope="single", metrics=definition()["metrics"][:1], weekly_targets=[target],
                             include_anomalies=False, include_ai_analysis=False)
        saved = self.client.post("/api/v2/business-reports", json=payload)
        self.assertEqual(saved.status_code, 201, saved.text)
        self.assertEqual(saved.json()["definition"]["weekly_targets"], [target])
        self.assertFalse(saved.json().get("weekly_target_assessments"))
        identity = saved.json()["report_id"]
        self.assertEqual(self.client.post(f"/api/v2/business-reports/{identity}/weekly").status_code, 200)
        with self.Session() as db:
            settings = json.loads(db.query(WeeklyReportPreference).one().weekly_report_definition)
            self.assertEqual(settings["weekly_targets"], [target])

    def test_report_targets_reject_unselected_metrics_duplicates_and_wrong_units_of_time(self):
        target = {"dataset_id": 1, "metric_key": "spend", "direction": "at_most", "value": 0}
        payload = definition()
        for targets in ([target, target], [{**target, "dataset_id": 3}], [{**target, "value": "600"}], [{**target, "direction": "exactly"}]):
            with self.subTest(targets=targets):
                with patch.object(router, "load_dataframe_from_dataset") as load:
                    response = self.client.post("/api/v2/business-reports/preview", json={**payload, "metric_targets": targets})
                    self.assertEqual(response.status_code, 422, response.text)
                    load.assert_not_called()
        with self.assertRaisesRegex(ValidationError, "Use weekly targets"):
            WeeklyReportSettings.model_validate({**payload, "grain": "weekly", "metric_targets": [target]})

    def test_single_report_preview_save_reopen_and_decision_evidence_use_selected_metrics_only(self):
        payload = definition(scope="single", metrics=definition()["metrics"][:1], seasonal_business=True)
        preview = self.client.post("/api/v2/business-reports/preview", json=payload)
        self.assertEqual(preview.status_code, 200, preview.text)
        saved_response = self.client.post("/api/v2/business-reports", json=payload)
        self.assertEqual(saved_response.status_code, 201, saved_response.text)
        saved = saved_response.json()
        self.assertEqual(saved["definition"]["scope"], "single")
        self.assertEqual(saved["metrics"], preview.json()["metrics"])
        self.frames[1][1]["spend"] = 1e9
        reopened = self.client.get(f"/api/v2/business-reports/{saved['report_id']}").json()
        self.assertEqual(reopened["metrics"], saved["metrics"])
        self.assertEqual(reopened["anomaly_analysis"], saved["anomaly_analysis"])
        with self.Session() as db:
            _, metrics, evidence, descriptors = router.report_decision_evidence(db.get(BusinessReport, saved["report_id"]))
            self.assertEqual([metric["id"] for metric in metrics], ["1:spend"])
            self.assertEqual(len(evidence["metrics"]), 1)
            self.assertEqual(len(descriptors), 1)
            self.assertEqual(db.query(Decision).count(), 0)

    def test_single_report_can_replace_a_multi_source_weekly_template(self):
        original = self.save()
        self.assertEqual(self.client.post(f"/api/v2/business-reports/{original['report_id']}/weekly").status_code, 200)
        payload = definition(scope="single", metrics=definition()["metrics"][:1])
        saved = self.client.post("/api/v2/business-reports", json=payload).json()
        response = self.client.post(f"/api/v2/business-reports/{saved['report_id']}/weekly")
        self.assertEqual(response.status_code, 200, response.text)
        with self.Session() as db:
            preference = db.query(WeeklyReportPreference).one()
            self.assertEqual(preference.business_report_id, saved["report_id"])
            settings = json.loads(preference.weekly_report_definition)
            self.assertEqual(settings["scope"], "single")
            self.assertFalse(settings["include_relationships"])
            self.assertTrue(preference.enabled)

    def test_single_scope_still_authorizes_sources_before_loading_them(self):
        payload = definition(scope="single", metrics=[{**definition()["metrics"][0], "dataset_id": 3}])
        with patch.object(router, "load_dataframe_from_dataset") as load:
            self.assertEqual(self.client.post("/api/v2/business-reports/preview", json=payload).status_code, 403)
            load.assert_not_called()

    def test_report_interpretation_defaults_on_is_selected_scoped_and_not_recomputed_on_read(self):
        analysis = {"source": "rules", "summary": "Selected metric interpretation", "confidence": "low", "recommendations": [], "risks": []}
        payload = definition(scope="single", metrics=definition()["metrics"][:1])
        del payload["include_ai_analysis"]
        with patch.object(router, "generate_structured_analysis", return_value=analysis) as ai:
            preview = self.client.post("/api/v2/business-reports/preview", json=payload)
            self.assertEqual(preview.status_code, 200, preview.text)
            self.assertEqual(preview.json()["ai_analysis"], analysis)
            ai.assert_called_once()
            ai.reset_mock()
            response = self.client.post("/api/v2/business-reports", json=payload)
            self.assertEqual(response.status_code, 201, response.text)
            saved = response.json()
            facts = ai.call_args.kwargs["facts"]
            self.assertEqual([metric["id"] for metric in facts["metrics"]], ["1:spend"])
            self.assertNotIn("trend", facts["metrics"][0])
            self.assertNotIn("baselines", facts["anomaly_analysis"]["metrics"][0])
            self.assertEqual(ai.call_args.kwargs["workspace_id"], "owner")
            self.assertEqual(ai.call_args.kwargs["actor_user_id"], "owner")
            reopened = self.client.get(f"/api/v2/business-reports/{saved['report_id']}").json()
            self.assertEqual(reopened["ai_analysis"], analysis)
            self.assertTrue(reopened["definition"]["include_ai_analysis"])
            self.assertEqual(ai.call_count, 1)

    def test_explicit_api_opt_out_is_preserved_for_legacy_and_operator_clients(self):
        payload = definition(include_ai_analysis=False)
        with patch.object(router, "generate_structured_analysis") as ai:
            response = self.client.post("/api/v2/business-reports/preview", json=payload)
        self.assertEqual(response.status_code, 200, response.text)
        ai.assert_not_called()

    def test_default_interpretation_falls_back_without_blocking_metric_or_anomaly_results(self):
        from app.modules.ai.credits import AICreditLimitExceeded

        payload = definition(scope="single", metrics=definition()["metrics"][:1])
        for reason in ("not_configured", "provider_unavailable", "credits_exhausted"):
            runtime = SimpleNamespace(ai_provider="" if reason == "not_configured" else "openai",
                                      ai_api_key="test-only-key", ai_model="fixture-model", ai_api_url="https://example.test/chat/completions")
            with (self.subTest(reason=reason),
                  patch("app.modules.ai.service.get_runtime_configuration", return_value=runtime),
                  patch("app.modules.ai.service._get_cached_analysis", return_value=None),
                  patch("app.modules.ai.service.reserve_ai_credits", return_value={"id": "reservation"}) as reserve,
                  patch("app.modules.ai.service.release_ai_credits") as release,
                  patch("app.modules.ai.service.urlopen", side_effect=TimeoutError("Provider unavailable")) as remote):
                if reason == "credits_exhausted":
                    reserve.side_effect = AICreditLimitExceeded("No credits")
                response = self.client.post("/api/v2/business-reports/preview", json=payload)
                self.assertEqual(response.status_code, 200, response.text)
                report = response.json()
                self.assertEqual(report["ai_analysis"]["source"], "rules")
                self.assertEqual(report["ai_analysis"]["fallback_reason"], reason)
                self.assertEqual(len(report["metrics"]), 1)
                self.assertEqual(len(report["anomaly_analysis"]["metrics"]), 1)
                if reason == "provider_unavailable":
                    remote.assert_called_once()
                    release.assert_called_once_with("reservation")
                else:
                    remote.assert_not_called()

    def test_denied_report_never_reaches_ai_or_source_loading(self):
        payload = definition(scope="single", metrics=[{**definition()["metrics"][0], "dataset_id": 3}], include_ai_analysis=True)
        with patch.object(router, "generate_structured_analysis") as ai, patch.object(router, "load_dataframe_from_dataset") as load:
            self.assertEqual(self.client.post("/api/v2/business-reports/preview", json=payload).status_code, 403)
            ai.assert_not_called(); load.assert_not_called()

    def test_legacy_saved_report_without_scope_retains_snapshot_and_weekly_template(self):
        saved = self.save()
        with self.Session() as db:
            record = db.get(BusinessReport, saved["report_id"])
            value, snapshot = json.loads(record.definition), json.loads(record.snapshot)
            value.pop("scope", None); snapshot["definition"].pop("scope", None)
            record.definition, record.snapshot = json.dumps(value), json.dumps(snapshot)
            db.commit()
        reopened = self.client.get(f"/api/v2/business-reports/{saved['report_id']}").json()
        self.assertEqual(reopened["metrics"], saved["metrics"])
        self.assertNotIn("scope", reopened["definition"])
        self.assertEqual(self.client.post(f"/api/v2/business-reports/{saved['report_id']}/weekly").status_code, 200)

    def test_core_reports_are_not_hidden_behind_correlation_rollout_flags(self):
        response = self.client.get("/api/v2/business-reports/catalog")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(len(response.json()["datasets"]), 2)
        self.assertEqual(self.client.post("/api/v2/business-reports/preview", json=definition()).status_code, 200)
        self.assertEqual(self.client.get("/api/v2/business-reports/catalog?dataset_id=3").json()["datasets"], [])

    def test_preview_save_and_reopen_preserve_24_observations(self):
        payload = definition()
        preview = self.client.post("/api/v2/business-reports/preview", json=payload)
        self.assertEqual(preview.status_code, 200, preview.text)
        self.assertEqual(preview.json()["definition"]["filters"]["minimum_observations"], 24)
        saved = self.save()
        reopened = self.client.get(f"/api/v2/business-reports/{saved['report_id']}")
        self.assertEqual(reopened.status_code, 200, reopened.text)
        self.assertEqual(reopened.json()["definition"]["filters"]["minimum_observations"], 24)

    def test_seasonality_setting_and_anomaly_snapshot_survive_save_and_reopen(self):
        payload = definition(seasonal_business=True)
        response = self.client.post("/api/v2/business-reports", json=payload)
        self.assertEqual(response.status_code, 201, response.text)
        saved = response.json()
        self.assertTrue(saved["definition"]["seasonal_business"])
        self.assertTrue(saved["anomaly_analysis"]["seasonal_business"])
        self.frames[1][1]["spend"] = 1e9
        reopened = self.client.get(f"/api/v2/business-reports/{saved['report_id']}").json()
        self.assertEqual(reopened["anomaly_analysis"], saved["anomaly_analysis"])
        response = self.client.post(f"/api/v2/business-reports/{saved['report_id']}/weekly")
        self.assertEqual(response.status_code, 200, response.text)
        with self.Session() as db:
            from app.modules.alerts.router import weekly_business_template
            preference = db.query(WeeklyReportPreference).filter_by(workspace_id="owner").one()
            self.assertTrue(weekly_business_template(db, preference, "owner")["seasonal_business"])

    def test_single_dataset_anomaly_endpoint_respects_scope_selection_and_window(self):
        response = self.client.get("/api/v2/business-reports/dataset-anomalies/1?metric=spend&aggregation=daily&start_date=2026-03-01&period_filter=1m&seasonal_business=true")
        self.assertEqual(response.status_code, 200, response.text)
        result = response.json()
        self.assertEqual(result["window"], {"start": "2026-03-01", "end": "2026-03-31"})
        self.assertTrue(result["seasonal_business"])
        self.assertEqual([item["metric_id"] for item in result["metrics"]], ["1:spend"])
        counted = self.client.get("/api/v2/business-reports/dataset-anomalies/1?metric=spend&aggregation=daily&aggregation_type=count").json()
        self.assertEqual(counted["metrics"][0]["unit"], "count")
        self.assertIsNone(counted["metrics"][0]["currency"])
        self.assertEqual(self.client.get("/api/v2/business-reports/dataset-anomalies/1?metric=private_metric").status_code, 400)
        with patch.object(router, "load_dataframe_from_dataset") as load:
            self.assertEqual(self.client.get("/api/v2/business-reports/dataset-anomalies/3").status_code, 403)
            self.assertEqual(self.client.get("/api/v2/business-reports/dataset-anomalies/1?aggregation=invalid").status_code, 422)
            load.assert_not_called()

    def test_single_dataset_anomaly_endpoint_handles_unavailable_data_without_exposing_storage(self):
        with patch.object(router, "load_dataframe_from_dataset", side_effect=OSError("private-storage-key")):
            response = self.client.get("/api/v2/business-reports/dataset-anomalies/1")
        self.assertEqual(response.status_code, 503, response.text)
        self.assertNotIn("private-storage-key", response.text)

    def test_minimum_below_24_is_rejected_before_reading_source_files(self):
        payload = definition()
        payload["filters"]["minimum_observations"] = 23
        with patch.object(router, "load_dataframe_from_dataset") as load:
            response = self.client.post("/api/v2/business-reports/preview", json=payload)
        self.assertEqual(response.status_code, 422, response.text)
        load.assert_not_called()

    def test_catalog_exposes_defaults_without_changing_saved_selection(self):
        with self.Session() as db:
            dataset = db.get(Dataset, 1)
            dataset.source_config = "{}"
            db.commit()
        response = self.client.get("/api/v2/business-reports/catalog?dataset_id=1")
        self.assertEqual(response.status_code, 200)
        entry = response.json()["datasets"][0]
        self.assertEqual([metric["metric_key"] for metric in entry["metrics"]], ["spend"])
        self.assertEqual(entry["metric_issues"], [])
        with self.Session() as db:
            self.assertEqual(db.get(Dataset, 1).source_config, "{}")

    def test_unsaved_csv_defaults_work_through_preview_snapshot_and_weekly_template(self):
        with self.Session() as db:
            for identity in (1, 2):
                db.get(Dataset, identity).source_config = "{}"
            db.commit()
        response = self.client.post("/api/v2/business-reports/preview", json=definition())
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["status"], "ready")
        saved = self.save()
        response = self.client.post(f"/api/v2/business-reports/{saved['report_id']}/weekly")
        self.assertEqual(response.status_code, 200, response.text)
        with self.Session() as db:
            for identity in (1, 2):
                self.assertEqual(db.get(Dataset, identity).source_config, "{}")

    def test_legacy_connector_defaults_are_selectable_and_previewable_from_the_same_catalog(self):
        frame = pd.DataFrame({"date": pd.date_range("2026-01-01", periods=90), "quantity": [2.] * 90,
                              "unit_price": [10.] * 90, "line_total": [20.] * 90, "currency": ["CAD"] * 90})
        self.frames[1] = self.frames[1][0], frame
        with self.Session() as db:
            dataset = db.get(Dataset, 1)
            dataset.source_type = "xero"
            dataset.source_config = '{"resource":"invoices"}'
            db.commit()
        response = self.client.get("/api/v2/business-reports/catalog?dataset_id=1")
        self.assertEqual(response.status_code, 200, response.text)
        metric = next(item for item in response.json()["datasets"][0]["metrics"] if item["metric_key"] == "line_total")
        payload = definition(); payload["metrics"][0].update(metric_key=metric["metric_key"], aggregation=metric["aggregation"])
        response = self.client.post("/api/v2/business-reports/preview", json=payload)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["metrics"][0]["value"], 140.)
        with self.Session() as db:
            self.assertEqual(db.get(Dataset, 1).source_config, '{"resource":"invoices"}')

    def test_catalog_keeps_unavailable_datasets_distinct_from_empty_metric_selection(self):
        with patch.object(router, "load_dataframe_from_dataset", side_effect=OSError("Private storage detail")):
            response = self.client.get("/api/v2/business-reports/catalog?dataset_id=1")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["datasets"][0]["error_code"], "dataset_unavailable")
        self.assertNotIn("Private storage detail", response.text)

    def test_catalog_index_reads_no_dataset_files_and_keeps_tenant_scope(self):
        with patch.object(router, "load_dataframe_from_dataset", side_effect=AssertionError("Index must not read files")) as loader:
            response = self.client.get("/api/v2/business-reports/catalog?metadata_only=true")
            self.assertEqual(response.status_code, 200, response.text)
            page = response.json()
            self.assertEqual([item["dataset_id"] for item in page["datasets"]], [1, 2])
            self.assertTrue(all(item["catalog_status"] == "pending" and item["metrics"] == [] for item in page["datasets"]))
            self.assertIsNone(page["next_offset"])
            private = self.client.get("/api/v2/business-reports/catalog?metadata_only=true&dataset_id=3")
            self.assertEqual(private.json()["datasets"], [])
            loader.assert_not_called()

    def test_catalog_index_paginates_without_scanning_any_rows_or_leaking_paths(self):
        with self.Session() as db:
            for identity in range(4, 29):
                db.add(Dataset(id=identity, user_id="owner", workspace_id="owner", file_name=f"Source {identity}.csv",
                               file_path="private-storage-path", source_type="csv", source_config="{}", row_count=0, column_count=0))
            db.commit()
        with patch.object(router, "load_dataframe_from_dataset", side_effect=AssertionError("No scans")):
            first = self.client.get("/api/v2/business-reports/catalog?metadata_only=true").json()
            self.assertEqual(len(first["datasets"]), 25)
            self.assertEqual(first["next_offset"], 25)
            last = self.client.get("/api/v2/business-reports/catalog?metadata_only=true&offset=25").json()
            self.assertEqual(len(last["datasets"]), 2)
            self.assertIsNone(last["next_offset"])
            ids = [item["dataset_id"] for page in (first, last) for item in page["datasets"]]
            self.assertEqual(len(ids), len(set(ids)))
            self.assertNotIn(3, ids)
            self.assertNotIn("private-storage-path", json.dumps(first))

    def test_individual_catalog_request_only_loads_the_authorized_selected_dataset(self):
        with patch.object(router, "load_dataframe_from_dataset", side_effect=lambda dataset: self.frames[dataset.id][1].copy()) as loader:
            result = self.client.get("/api/v2/business-reports/catalog?dataset_id=2").json()
            self.assertEqual([item["dataset_id"] for item in result["datasets"]], [2])
            self.assertIsNone(result["next_offset"])
            self.assertEqual(loader.call_count, 1)
            self.assertEqual(loader.call_args.args[0].id, 2)

    def test_catalog_name_search_finds_later_pages_without_file_reads_or_workspace_leaks(self):
        with self.Session() as db:
            for identity in range(4, 35):
                db.add(Dataset(id=identity, user_id="owner", workspace_id="owner", file_name=f"Sales {identity}.csv",
                               file_path="private-storage-path", source_type="shopify", source_config="{}", row_count=0, column_count=0))
            db.commit()
        with patch.object(router, "load_dataframe_from_dataset", side_effect=AssertionError("No scans")) as loader:
            result = self.client.get("/api/v2/business-reports/catalog", params={"metadata_only": True, "search": "sAlEs 34"}).json()
            self.assertEqual([item["dataset_id"] for item in result["datasets"]], [34])
            first = self.client.get("/api/v2/business-reports/catalog", params={"metadata_only": True, "search": "shopify"}).json()
            second = self.client.get("/api/v2/business-reports/catalog", params={"metadata_only": True, "search": "shopify", "offset": first["next_offset"]}).json()
            self.assertEqual(len(first["datasets"]), 25)
            self.assertEqual(len(second["datasets"]), 6)
            self.assertIsNone(second["next_offset"])
            private = self.client.get("/api/v2/business-reports/catalog", params={"metadata_only": True, "search": "private"}).json()
            self.assertEqual(private["datasets"], [])
            loader.assert_not_called()
            self.assertNotIn("private-storage-path", json.dumps(result))

    def test_catalog_search_treats_wildcards_as_literal_text_and_rejects_oversized_queries(self):
        with self.Session() as db:
            db.get(Dataset, 1).file_name = "Sales_100%.csv"
            db.commit()
        for search in ("_", "%", "100%"):
            response = self.client.get("/api/v2/business-reports/catalog", params={"metadata_only": True, "search": search})
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual([item["dataset_id"] for item in response.json()["datasets"]], [1])
        response = self.client.get("/api/v2/business-reports/catalog", params={"metadata_only": True, "search": "x" * 201})
        self.assertEqual(response.status_code, 422)

    def test_cross_dataset_validation_and_scope_are_enforced(self):
        payload = definition(); payload["metrics"][1]["dataset_id"] = 3
        self.assertEqual(self.client.post("/api/v2/business-reports/preview", json=payload).status_code, 403)
        payload = definition(); payload["metrics"][1]["dataset_id"] = 1
        self.assertEqual(self.client.post("/api/v2/business-reports/preview", json=payload).status_code, 422)

    def test_snapshot_persistence_does_not_rewrite_evidence_after_source_changes(self):
        saved = self.save()
        self.frames[1][1]["spend"] = 999
        response = self.client.get(f"/api/v2/business-reports/{saved['report_id']}")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["metrics"], saved["metrics"])
        self.assertEqual(self.client.get(f"/api/v2/business-reports/{saved['report_id']}", headers={"X-Workspace-Id": "other"}).status_code, 404)

    def test_decision_evidence_retains_question_multiple_sources_and_review_requirements(self):
        saved = self.save()
        response = self.client.post(f"/api/v2/business-reports/{saved['report_id']}/decision-evidence", json={
            "title": "Investigate sales changes", "action": "Run a controlled experiment", "reasoning": "Check seasonality and inventory first",
            "expected_outcome": "Measure additional sales without reducing margin", "outcome_metric": "2:net_sales", "review_date": "2026-05-01"})
        self.assertEqual(response.status_code, 200, response.text)
        payload = response.json()["decision_payload"]
        self.assertEqual(payload["evidence_dataset_ids"], [1, 2])
        self.assertEqual(payload["metric_column"], "net_sales")
        evidence = json.loads(payload["recommendation_context"])
        self.assertEqual(evidence["report_id"], saved["report_id"])
        self.assertEqual(evidence["window"], saved["window"])
        self.assertTrue(evidence["limitations"])

    def test_decision_handoff_does_not_expand_selected_metrics_from_a_wide_saved_snapshot(self):
        saved = self.save()
        with self.Session() as db:
            report = db.get(BusinessReport, saved["report_id"])
            snapshot = json.loads(report.snapshot)
            snapshot["metrics"].append({**snapshot["metrics"][0], "id": "1:clicks", "metric_key": "clicks", "label": "Clicks"})
            report.snapshot = json.dumps(snapshot)
            db.commit()
        fields = {"title": "Shift campaign budget", "action": "Move 10% of budget to a controlled test", "reasoning": "Compare advertising and sales",
                  "expected_outcome": "Increase orders without increasing spend", "outcome_metric": "2:net_sales", "review_date": "2026-05-01"}
        response = self.client.post(f"/api/v2/business-reports/{saved['report_id']}/decision-evidence", json=fields)
        self.assertEqual(response.status_code, 200, response.text)
        payload = response.json()["decision_payload"]
        self.assertEqual([item["metric_column"] for item in payload["evidence_metrics"]], ["spend", "net_sales"])
        self.assertEqual([item["metric_key"] for item in json.loads(payload["recommendation_context"])["metrics"]], ["spend", "net_sales"])
        fields["outcome_metric"] = "1:clicks"
        response = self.client.post(f"/api/v2/business-reports/{saved['report_id']}/decision-evidence", json=fields)
        self.assertEqual(response.status_code, 400, response.text)

    def test_weekly_template_preserves_disabled_sending_and_existing_recipients(self):
        saved = self.save()
        with self.Session() as db:
            db.add(WeeklyReportPreference(workspace_id="owner", enabled=0, delivery_settings_configured=1, recipient_emails='["owner@example.test"]'))
            db.commit()
        response = self.client.post(f"/api/v2/business-reports/{saved['report_id']}/weekly")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertFalse(response.json()["enabled"])
        with self.Session() as db:
            preference = db.query(WeeklyReportPreference).one()
            self.assertEqual(preference.business_report_id, saved["report_id"])
            self.assertEqual(json.loads(preference.recipient_emails), ["owner@example.test"])
            self.assertEqual(json.loads(preference.metric_focus), ["1:spend", "2:net_sales"])

    def test_weekly_template_cannot_be_changed_by_read_only_users(self):
        saved = self.save()
        with patch.object(router, "require_workspace_data_manager", side_effect=HTTPException(403, "Read only")):
            self.assertEqual(self.client.post(f"/api/v2/business-reports/{saved['report_id']}/weekly").status_code, 403)

    def test_weekly_preview_uses_the_saved_template_without_sending_email(self):
        saved = self.save()
        self.client.post(f"/api/v2/business-reports/{saved['report_id']}/weekly")
        with patch("app.modules.alerts.router.complete_week", return_value=definition()["date_range"]), \
             patch("app.modules.alerts.router.load_dataframe_from_dataset", side_effect=lambda dataset: self.frames[dataset.id][1].copy()), \
             patch("app.modules.alerts.router.get_weekly_report_branding", return_value={"brand_name": "Decisionate"}):
            response = self.client.get("/api/v2/business-reports/weekly-preview")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["window"], definition()["date_range"])
        self.assertEqual(response.json()["business_question"], definition()["business_question"])
        self.assertEqual(response.json()["dataset_count"], 2)
        self.assertEqual(response.json()["included_findings"], response.json()["definition"]["included_findings"])
        self.assertEqual(response.json()["decision_report_id"], saved["report_id"])
        self.assertNotIn("report_id", response.json())
        with self.Session() as db:
            self.assertTrue(db.query(WeeklyReportPreference).one().enabled)

    def test_saved_analysis_grouping_is_immutable_across_weekly_preview_and_new_analysis(self):
        template = definition(grain="monthly")
        saved = self.client.post("/api/v2/business-reports", json=template).json()
        self.assertEqual(self.client.post(f"/api/v2/business-reports/{saved['report_id']}/weekly").status_code, 200)
        self.assertEqual(self.client.post("/api/v2/business-reports/preview", json=definition(grain="weekly")).status_code, 200)
        with patch("app.modules.alerts.router.complete_week", return_value=definition()["date_range"]), \
             patch("app.modules.alerts.router.load_dataframe_from_dataset", side_effect=lambda dataset: self.frames[dataset.id][1].copy()), \
             patch("app.modules.alerts.router.get_weekly_report_branding", return_value={"brand_name": "Decisionate"}):
            response = self.client.get("/api/v2/business-reports/weekly-preview")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["grain"], "daily")
        self.assertEqual(response.json()["analysis_grain"], "weekly")
        self.assertEqual(response.json()["definition"]["grain"], "weekly")
        reopened = self.client.get(f"/api/v2/business-reports/{saved['report_id']}").json()
        self.assertEqual(reopened["definition"], saved["definition"])
        self.assertEqual(reopened["metrics"], saved["metrics"])

    def test_new_report_defaults_do_not_overwrite_a_saved_weekly_grouping(self):
        saved = self.client.post("/api/v2/business-reports", json=definition(grain="weekly")).json()
        fresh = definition()
        fresh.pop("grain")
        response = self.client.post("/api/v2/business-reports/preview", json=fresh)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["definition"]["grain"], "daily")
        reopened = self.client.get(f"/api/v2/business-reports/{saved['report_id']}")
        self.assertEqual(reopened.status_code, 200, reopened.text)
        self.assertEqual(reopened.json()["definition"]["grain"], "weekly")
        self.assertEqual(reopened.json()["metrics"], saved["metrics"])

    def test_read_only_users_can_explore_but_not_save_shared_reports(self):
        with patch.object(router, "get_workspace_role", return_value="viewer"):
            self.assertEqual(self.client.post("/api/v2/business-reports/preview", json=definition()).status_code, 200)
            self.assertEqual(self.client.post("/api/v2/business-reports", json=definition()).status_code, 403)
        with patch.object(router, "get_workspace_role", return_value="member"):
            self.assertEqual(self.client.post("/api/v2/business-reports", json=definition()).status_code, 201)

    def test_recorded_outcomes_are_scoped_to_the_workspace_and_evidence_datasets(self):
        saved = self.save()
        with self.Session() as db:
            for workspace, sources in (("owner", [1, 2]), ("other", [1, 2]), ("owner", [1, 3])):
                decision = Decision(clerk_user_id="owner", workspace_id=workspace, dataset_id=1, title=f"Decision {workspace} {sources}",
                                    actual_outcome="Recorded result", recommendation_context=json.dumps({"report_id": saved["report_id"]}))
                decision.evidence_dataset_ids = sources
                db.add(decision)
            db.commit()
            outcomes = decisions_for_report(db, "owner", {1, 2}, saved["report_id"])
            self.assertEqual(len(outcomes), 1)
        response = self.client.get(f"/api/v2/business-reports/{saved['report_id']}")
        self.assertEqual(response.json()["decisions"][0]["actual_outcome"], "Recorded result")

    def test_preview_and_new_snapshot_keep_one_older_draft_separate_from_decision_outcomes(self):
        with self.Session() as db:
            for title, status in (("Review joined evidence: Source 1.csv + Source 2.csv", "planned"),
                                  ("Review joined dataset evidence", "planned"),
                                  ("Review joined dataset evidence", "archived")):
                decision = Decision(clerk_user_id="owner", workspace_id="owner", dataset_id=1,
                                    title=title, status=status, recommendation_context="Joined dataset evidence")
                decision.evidence_dataset_ids = [1, 2]
                db.add(decision)
            db.commit()
        response = self.client.post("/api/v2/business-reports/preview", json=definition())
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["decisions"], [])
        self.assertEqual(len(response.json()["decision_drafts"]), 1)
        self.assertEqual(response.json()["decision_drafts"][0]["status"], "planned")
        saved = self.save()
        self.assertEqual(saved["decisions"], [])
        self.assertEqual(saved["decision_drafts"][0]["id"], response.json()["decision_drafts"][0]["id"])
        detail = self.client.get(f"/api/v2/business-reports/{saved['report_id']}").json()
        self.assertEqual(detail["decisions"], [])
        self.assertEqual(detail["decision_drafts"][0]["id"], saved["decision_drafts"][0]["id"])
        with self.Session() as db:
            self.assertEqual(db.query(Decision).count(), 3)
            self.assertEqual(db.query(Decision).filter_by(status="archived").count(), 1)

    def test_saved_report_only_shows_explicit_links_and_keeps_real_archived_decisions(self):
        saved, other = self.save(), self.save()
        with self.Session() as db:
            for title, status, report_id in (("Move 10% of budget to search", "planned", saved["report_id"]),
                                             ("Pause an ineffective campaign", "archived", saved["report_id"]),
                                             ("Reduce supplier lead times", "planned", other["report_id"])):
                decision = Decision(clerk_user_id="owner", workspace_id="owner", dataset_id=1,
                                    title=title, status=status, recommendation_context=json.dumps({"report_id": report_id}))
                decision.evidence_dataset_ids = [1, 2]
                db.add(decision)
            db.commit()
        decisions = self.client.get(f"/api/v2/business-reports/{saved['report_id']}").json()["decisions"]
        self.assertEqual({item["title"] for item in decisions}, {"Move 10% of budget to search", "Pause an ineffective campaign"})
        self.assertEqual(len(decisions), 2)
        self.assertTrue(any(item["status"] == "archived" for item in decisions))

    def test_older_report_link_is_not_lost_behind_a_hundred_unrelated_decisions(self):
        saved = self.save()
        with self.Session() as db:
            decision = Decision(clerk_user_id="owner", workspace_id="owner", dataset_id=1, title="Reallocate campaign budget",
                                recommendation_context=json.dumps({"report_id": saved["report_id"]}))
            decision.evidence_dataset_ids = [1, 2]
            db.add(decision)
            db.flush()
            for _ in range(101):
                db.add(Decision(clerk_user_id="owner", workspace_id="owner", dataset_id=1, title="Unrelated decision"))
            db.commit()
        decisions = self.client.get(f"/api/v2/business-reports/{saved['report_id']}").json()["decisions"]
        self.assertEqual([item["title"] for item in decisions], ["Reallocate campaign budget"])

    def test_weekly_report_uses_only_decisions_linked_to_its_selected_template(self):
        saved = self.save()
        self.client.post(f"/api/v2/business-reports/{saved['report_id']}/weekly")
        with self.Session() as db:
            for title, context in (("Shift campaign budget", {"report_id": saved["report_id"]}),
                                   ("Review joined dataset evidence", {})):
                decision = Decision(clerk_user_id="owner", workspace_id="owner", dataset_id=1, title=title,
                                    recommendation_context=json.dumps(context))
                decision.evidence_dataset_ids = [1, 2]
                db.add(decision)
            db.commit()
        with patch("app.modules.alerts.router.complete_week", return_value=definition()["date_range"]), \
             patch("app.modules.alerts.router.load_dataframe_from_dataset", side_effect=lambda dataset: self.frames[dataset.id][1].copy()), \
             patch("app.modules.alerts.router.get_weekly_report_branding", return_value={"brand_name": "Decisionate"}):
            response = self.client.get("/api/v2/business-reports/weekly-preview")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual([item["title"] for item in response.json()["decisions"]], ["Shift campaign budget"])

    def test_changed_saved_metric_policy_is_rejected_and_sources_are_reauthorized(self):
        with self.Session() as db:
            dataset = db.get(Dataset, 1)
            dataset.source_config = json.dumps({"selected_metric_columns": []})
            db.commit()
        response = self.client.post("/api/v2/business-reports/preview", json=definition())
        self.assertEqual(response.status_code, 400)

    def test_arbitrary_analysis_provenance_cannot_reference_another_run(self):
        response = self.client.post("/api/v2/business-reports/preview", json=definition(source_run_id="not-accessible"))
        self.assertEqual(response.status_code, 404)

    def test_decision_drafts_require_valid_dates_and_nonblank_actions(self):
        saved = self.save()
        response = self.client.post(f"/api/v2/business-reports/{saved['report_id']}/decision-evidence", json={
            "title": "Investigate sales changes", "action": "   ", "reasoning": "Record competing hypotheses",
            "expected_outcome": "Measure incremental orders", "outcome_metric": "2:net_sales", "review_date": "2026-99-99"})
        self.assertEqual(response.status_code, 422)

    def test_source_deletion_removes_snapshots_and_clears_weekly_template(self):
        saved = self.save()
        self.client.post(f"/api/v2/business-reports/{saved['report_id']}/weekly")
        with self.Session() as db:
            cleanup_source(db, 1)
            db.commit()
            self.assertIsNone(db.get(BusinessReport, saved["report_id"]))
            self.assertIsNone(db.query(WeeklyReportPreference).one().business_report_id)
        self.assertEqual(self.client.get(f"/api/v2/business-reports/{saved['report_id']}").status_code, 404)

    def test_workspace_cleanup_does_not_remove_another_workspaces_reports(self):
        saved = self.save()
        with self.Session() as db:
            other = BusinessReport(workspace_id="other", user_id="other", name="Other report", definition="{}", snapshot="{}")
            db.add(other); db.commit(); identity = other.id
            cleanup_workspace(db, "owner"); db.commit()
            self.assertIsNone(db.get(BusinessReport, saved["report_id"]))
            self.assertIsNotNone(db.get(BusinessReport, identity))


if __name__ == "__main__":
    unittest.main()
