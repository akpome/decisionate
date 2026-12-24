import json
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import pandas as pd
import numpy as np
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.db.database import Base
from app.db.models import Dataset, IngestionWorkerHeartbeat, utc_now
from app.modules.correlation.service import encode
from app.modules.performance import router
from app.modules.performance.models import PerformanceAnalysis
from app.modules.performance.schemas import PerformanceDefinition
from app.modules.performance.service import calculate
from app.modules.reports.models import ReportAnalysisJob


def selection(identity=1, metric="revenue", **changes):
    return dict(dataset_id=identity, metric_key=metric, date_column="date", **changes)


def definition(**changes):
    return PerformanceDefinition(**(dict(kind="return", date_range={"start": "2025-01-01", "end": "2025-01-03"},
        currency="CAD", amounts_confirmed=True,
        items=[dict(name=name, revenue=selection(identity), costs=[selection(identity, "ad_spend")])
               for identity, name in [(1, "Channel A"), (2, "Channel B")]]) | changes))


def frames():
    result = {}
    for identity, revenue, cost in [(1, [100, 300, 500], [50, 50, 50]), (2, [100, 100, 100], [50, 50, 50])]:
        dataset = SimpleNamespace(id=identity, file_name=f"source{identity}.csv", source_type="csv",
            source_config=json.dumps({"selected_metric_columns": ["revenue", "ad_spend"]}))
        result[identity] = dataset, pd.DataFrame({"date": pd.date_range("2025-01-01", periods=3),
            "revenue": revenue, "ad_spend": cost, "currency": "CAD"})
    return result


def pooled_definition(**changes):
    return definition(items=[dict(name="All sales channels", revenue=selection(1),
        additional_revenue=[selection(2)], costs=[selection(3, "ad_spend"), selection(4, "ad_spend")])], **changes)


def pooled_frames():
    source = frames()
    for identity, index, spend in ((3, 1, [10, 20, 30]), (4, 2, [40, 45, 55])):
        dataset, frame = source[index]
        source[identity] = SimpleNamespace(**(vars(dataset) | {"id": identity})), frame.assign(ad_spend=spend)
    return source


class PerformanceCalculationTests(unittest.TestCase):
    def test_recorded_channel_reconciliation_requires_an_independent_total(self):
        data = frames()
        source, frame = data[1]
        data[3] = SimpleNamespace(**(vars(source) | {"id": 3, "file_name": "All sales.csv"})), frame.assign(revenue=500)
        setup = definition(return_view="by_channel", business_revenue=selection(3))
        result = calculate(data, setup)
        breakdown = result["revenue_breakdown"]
        self.assertEqual((breakdown["status"], breakdown["kind"], breakdown["observed"]), ("ready", "recorded", 1500))
        self.assertEqual(breakdown["unallocated"], {"amount": 300, "percent": 20})
        self.assertEqual([row["percent"] for row in breakdown["channels"]], [60, 20])
        data[3][1]["revenue"] = 300
        rejected = calculate(data, setup)
        self.assertEqual(rejected["status"], "ready")
        self.assertEqual(rejected["revenue_breakdown"]["status"], "unavailable")
        self.assertIsNone(rejected["winner"])
        self.assertIn("exceed", rejected["next_action"])
        self.assertIn("exceed", rejected["revenue_breakdown"]["reason"])
        self.assertEqual(calculate(data, definition(return_view="by_channel"))["revenue_breakdown"]["status"], "unavailable")
        with self.assertRaises(ValidationError):
            definition(return_view="by_channel", revenue_basis="platform_reported", business_revenue=selection(3))

        # A complete revenue source may intentionally overlap the selected
        # channel revenue; it is a reconciliation denominator, never added to it.
        grouped = frames()
        dataset, a = grouped[1]
        grouped[1] = dataset, pd.concat([a.assign(channel="Paid social"), grouped[2][1].assign(channel="Search")], ignore_index=True)
        setup = definition(return_view="by_channel", group_column="channel",
                           group_filter={"column": "channel", "values": ["Paid social"]},
                           items=[dict(name="Channels", revenue=selection(1), costs=[selection(1, "ad_spend")])],
                           business_revenue=selection(1))
        breakdown = calculate(grouped, setup)["revenue_breakdown"]
        self.assertEqual(breakdown["observed"], 1200)
        self.assertEqual(breakdown["unallocated"]["amount"], 300)

    def test_channel_sales_cannot_be_their_own_business_total_or_be_negative(self):
        data = frames()
        setup = definition(return_view="by_channel", business_revenue=selection(1),
                           items=[dict(name="One channel", revenue=selection(1), costs=[selection(1, "ad_spend")])])
        result = calculate(data, setup)
        self.assertEqual(result["revenue_breakdown"]["status"], "unavailable")
        self.assertIn("also a channel", result["revenue_breakdown"]["reason"])
        self.assertEqual(result["rows"][0]["return_per_dollar"], 6)
        data[1][1]["revenue"] = -1
        result = calculate(data, definition(return_view="by_channel", business_revenue=selection(2), items=setup.items))
        self.assertEqual(result["revenue_breakdown"]["status"], "unavailable")
        self.assertIn("negative", result["revenue_breakdown"]["reason"])

    def test_combined_return_keeps_its_recorded_ratio_and_adds_modeled_breakdown(self):
        rng = np.random.default_rng(413)
        dates = pd.date_range("2024-01-01", periods=300)
        spend = pd.DataFrame({"a": rng.integers(20, 100, len(dates)), "b": rng.integers(10, 80, len(dates))})
        spend.iloc[::11, :] = 0
        sales = (600 + 2 * spend.a.shift(1) + 3 * spend.b.shift(1)).fillna(600)
        data = {}
        for identity, key, values in [(1, "revenue", sales), (2, "ad_spend", spend.a), (3, "ad_spend", spend.b)]:
            source = SimpleNamespace(id=identity, file_name=f"Source {identity}.csv", source_type="csv",
                                     source_config=json.dumps({"selected_metric_columns": [key]}))
            data[identity] = source, pd.DataFrame({"date": dates, key: values, "currency": "CAD"})
        setup = definition(return_view="combined", date_range={"start": str(dates[-28].date()), "end": str(dates[-1].date())},
                           items=[dict(name="Combined", revenue=selection(1), costs=[selection(2, "ad_spend"), selection(3, "ad_spend")])])
        result = calculate(data, setup)
        breakdown = result["revenue_breakdown"]
        self.assertEqual(breakdown["status"], "ready", breakdown)
        self.assertEqual(breakdown["basis"], "modeled_components")
        self.assertAlmostEqual(breakdown["baseline"]["amount"], 600 * 28)
        self.assertAlmostEqual(breakdown["observed"], sales.iloc[-28:].sum())
        self.assertAlmostEqual(sum(row["percent"] for row in breakdown["expenses"]) + breakdown["unallocated"]["percent"], 100)
        self.assertAlmostEqual(result["rows"][0]["return_per_dollar"], sales.iloc[-28:].sum() / spend.iloc[-28:].sum().sum(), places=4)

    def test_combined_return_shows_one_ratio_without_assigning_sales(self):
        item = dict(name="Combined return", revenue=selection(1), costs=[selection(3, "ad_spend"), selection(4, "ad_spend")])
        result = calculate(pooled_frames(), definition(items=[item], return_view="combined"))
        self.assertEqual(result["headline"], "Combined sales per dollar spent")
        self.assertIn("does not attribute sales to any channel", result["basis"])
        self.assertEqual([(row["revenue"], row["costs"], row["return_per_dollar"]) for row in result["rows"]], [(900, 200, 4.5)])
        self.assertIsNone(result["winner"])
        self.assertEqual(result["definition"]["return_view"], "combined")

    def test_return_view_enforces_combining_and_preserves_platform_separation(self):
        with self.assertRaisesRegex(ValidationError, "one comparison with no channel grouping"):
            definition(return_view="combined")
        with self.assertRaisesRegex(ValidationError, "one comparison with no channel grouping"):
            pooled_definition(return_view="combined", group_column="channel")
        with self.assertRaisesRegex(ValidationError, "Use Return by channel"):
            pooled_definition(return_view="combined", revenue_basis="platform_reported")
        separate = calculate(frames(), definition(return_view="by_channel", revenue_basis="platform_reported"))
        self.assertEqual([(row["name"], row["return_per_dollar"]) for row in separate["rows"]], [("Channel A", 6), ("Channel B", 2)])
        self.assertIsNone(separate["winner"])
        self.assertIn("without a leading channel", separate["headline"])
        credited = calculate(frames(), definition(return_view="by_channel"))
        self.assertEqual(credited["winner"], "Channel A")
        self.assertNotIn("return_view", definition().model_dump())

    def test_combined_revenue_and_costs_use_totals_in_both_tools(self):
        for kind in ("return", "profit"):
            result = calculate(pooled_frames(), pooled_definition(kind=kind))
            self.assertEqual(result["status"], "ready")
            row = result["rows"][0]
            self.assertEqual((row["revenue"], row["costs"], row["money_left"]), (1200, 200, 1000))
            self.assertEqual((row["return_per_dollar"], row["margin_percent"]), (6, 83.33))
            self.assertIsNone(result["winner"])
            self.assertIn("does not attribute", result["basis"])

    def test_no_partial_combined_total_for_missing_source_coverage_or_currency(self):
        for identity, reason in ((2, "daily"), (4, "USD")):
            data = pooled_frames()
            if identity == 2:
                data[2] = data[2][0], data[2][1].iloc[1:]
            else:
                data[4][1]["currency"] = "USD"
            result = calculate(data, pooled_definition())
            self.assertEqual(result["status"], "needs_data")
            self.assertIsNone(result["rows"][0]["return_per_dollar"])
            self.assertTrue(any(reason in issue for issue in result["rows"][0]["issues"]))

    def test_pooling_rejects_duplicates_platform_claims_and_grouping(self):
        with self.assertRaisesRegex(ValidationError, "Platform-reported sales"):
            pooled_definition(revenue_basis="platform_reported")
        with self.assertRaisesRegex(ValidationError, "same amount"):
            definition(items=[dict(name="Combined", revenue=selection(1),
                additional_revenue=[selection(1, dimension_filter={"column": "store", "values": ["East"]})],
                costs=[selection(2, "ad_spend")])])
        with self.assertRaisesRegex(ValidationError, "one dataset"):
            pooled_definition(group_column="store")

    def test_refunded_sales_and_separate_daily_cost_ledger(self):
        sources = frames()
        sales, costs = sources[1][1], sources[2][1]
        sales["revenue"] = [240, -40, 100]
        costs["ad_spend"] = [30, 20, 25]
        item = dict(name="Store", revenue=selection(1), costs=[selection(2, "ad_spend")])
        for kind in ("return", "profit"):
            report = calculate(sources, definition(kind=kind, items=[item]))
            self.assertEqual(report["status"], "ready", report)
            row = report["rows"][0]
            self.assertEqual((row["revenue"], row["costs"], row["money_left"]), (300, 75, 225))
            self.assertEqual((row["return_per_dollar"], row["margin_percent"]), (4, 75))
        for bad_currency in ("USD", None):
            costs.loc[1, "currency"] = bad_currency
            report = calculate(sources, definition(kind="profit", items=[item]))
            self.assertFalse(report["rows"][0]["ready"])
            self.assertIsNone(report["rows"][0]["money_left"])

    def test_return_uses_ratio_of_totals_not_mean_of_row_ratios(self):
        source = frames()
        source[1][1]["ad_spend"] = [1, 49, 100]
        result = calculate(source, definition())
        self.assertEqual(result["status"], "ready", result)
        self.assertEqual(result["winner"], "Channel A")
        self.assertEqual(result["rows"][0]["return_per_dollar"], 6)
        self.assertEqual(result["rows"][0]["revenue"], 900)
        self.assertIn("Channel A: 6.00 in recorded revenue", result["next_action"])

    def test_loss_review_quantifies_break_even_not_an_invented_cut(self):
        source = frames()
        source[2][1]["ad_spend"] = [120, 105, 150]
        result = calculate(source, definition(kind="profit"))
        self.assertIn("Channel B", result["next_action"])
        self.assertIn("CAD 75.00", result["next_action"])
        self.assertIn("unchanged revenue", result["next_action"])

    def test_profit_is_explicitly_after_selected_costs(self):
        result = calculate(frames(), definition(kind="profit"))
        self.assertEqual(result["rows"][0]["money_left"], 750)
        self.assertAlmostEqual(result["rows"][0]["margin_percent"], 83.33)
        self.assertIn("selected costs", result["headline"])
        self.assertIn("not net profit", result["limitations"][-1])

    def test_partial_missing_values_or_dates_never_produces_a_winner(self):
        for fault in ("amount", "gap", "date", "currency", "zero"):
            with self.subTest(fault=fault):
                source = frames()
                if fault == "amount": source[1][1].loc[1, "ad_spend"] = float("nan")
                if fault == "gap": source[1] = source[1][0], source[1][1].drop(index=1)
                if fault == "date": source[1][1].loc[1, "date"] = pd.NaT
                if fault == "currency": source[1][1]["currency"] = "USD"
                if fault == "zero": source[1][1]["ad_spend"] = 0
                result = calculate(source, definition())
                self.assertEqual(result["status"], "partial", result)
                self.assertIsNone(result["winner"])
                self.assertTrue(next(row for row in result["rows"] if row["name"] == "Channel A")["issues"])

    def test_no_confirmation_or_no_dates_does_not_invent_results(self):
        for payload in (definition(amounts_confirmed=False), definition(date_range={"start": "2024-01-01", "end": "2024-01-03"})):
            result = calculate(frames(), payload)
            self.assertEqual(result["status"], "needs_data")
            self.assertIsNone(result["winner"])

    def test_extreme_amounts_produce_notes_not_nonfinite_json_or_a_winner(self):
        for revenue, cost in [(1e308, 50), (100, 1e-309)]:
            source = frames()
            source[1][1]["revenue"] = revenue
            source[1][1]["ad_spend"] = cost
            result = calculate(source, definition())
            self.assertIsNone(result["winner"])
            self.assertEqual(result["status"], "partial")
            json.dumps(result, allow_nan=False)

    def test_platform_reported_sales_do_not_claim_a_fair_ranking(self):
        result = calculate(frames(), definition(revenue_basis="platform_reported"))
        self.assertEqual(result["status"], "ready")
        self.assertIsNone(result["winner"])
        self.assertIn("without an overall winner", result["headline"])
        empty = calculate(frames(), definition(revenue_basis="platform_reported",
            date_range={"start": "2024-01-01", "end": "2024-01-03"}))
        self.assertEqual(empty["status"], "needs_data")
        self.assertIn("Complete the records", empty["headline"])
        source = frames()
        source[1][1].loc[1, "revenue"] = float("nan")
        partial = calculate(source, definition(revenue_basis="platform_reported"))
        self.assertEqual(partial["status"], "partial")
        self.assertIn("incomplete", partial["headline"])

    def test_one_dataset_groups_and_transaction_filters_are_supported(self):
        source = frames()
        source[1][1]["channel"] = "A"
        source[2][1]["channel"] = "B"
        source[1] = source[1][0], pd.concat([source[1][1], source[2][1]], ignore_index=True)
        payload = definition(items=[dict(name="Channels", revenue=selection(), costs=[selection(metric="ad_spend")])], group_column="channel")
        result = calculate(source, payload)
        self.assertEqual(result["winner"], "A", result)
        self.assertEqual({row["name"]: row["revenue"] for row in result["rows"]}, {"A": 900, "B": 300})
        self.assertEqual(len(source[1][1]), 6)

    def test_transaction_records_can_be_sparse_but_not_missing_amounts(self):
        source = frames()
        source[1] = source[1][0], source[1][1].drop(index=1)
        payload = definition()
        for item in payload.items:
            for item_selection in [item.revenue, *item.costs]: item_selection.records = "transactions"
        self.assertEqual(calculate(source, payload)["status"], "ready")
        source[1][1].loc[0, "revenue"] = float("nan")
        self.assertNotEqual(calculate(source, payload)["status"], "ready")

    def test_monthly_totals_require_full_months(self):
        source = frames()
        for _, frame in source.values(): frame["date"] = pd.date_range("2025-01-01", periods=3, freq="MS")
        payload = definition(date_range={"start": "2025-01-01", "end": "2025-03-31"})
        for item in payload.items:
            for item_selection in [item.revenue, *item.costs]: item_selection.records = "monthly"
        self.assertEqual(calculate(source, payload)["status"], "ready")
        payload.date_range.end = pd.Timestamp("2025-03-15").date()
        self.assertEqual(calculate(source, payload)["status"], "needs_data")

    def test_ties_refunds_and_losses_are_not_hidden(self):
        source = frames()
        source[2][1]["revenue"] = source[1][1]["revenue"]
        result = calculate(source, definition())
        self.assertIsNone(result["winner"])
        self.assertIn("tied", result["headline"])
        source[1][1]["revenue"] = [-100, 50, 25]
        source[2][1]["revenue"] = [1, 1, 1]
        result = calculate(source, definition(kind="profit"))
        self.assertIn("All groups lost money", result["headline"])
        self.assertTrue(all(row["money_left"] < 0 for row in result["rows"]))

    def test_duplicate_revenue_and_costs_are_rejected(self):
        with self.assertRaises(ValidationError):
            definition(items=[dict(name=name, revenue=selection(), costs=[selection(i, "ad_spend")]) for i, name in [(1, "A"), (2, "B")]])
        with self.assertRaises(ValidationError):
            definition(kind="profit", items=[dict(name="A", revenue=selection(), costs=[selection(metric="ad_spend")] * 2)])
        payload = definition(items=[dict(name=name, revenue=selection(dimension_filter={"column": "channel", "values": [name]}),
            costs=[selection(metric="ad_spend", dimension_filter={"column": "channel", "values": [name]})]) for name in ("A", "B")])
        self.assertEqual(len(payload.items), 2)
        with self.assertRaises(ValidationError): definition(group_column="channel")

    def test_unapproved_metrics_and_nonadditive_policies_are_blocked(self):
        from app.modules.datasets.services.metric_policy import FRAME_POLICY_KEY
        source = frames()
        source[1][1].attrs[FRAME_POLICY_KEY] = {"selected": ["revenue", "ad_spend"], "descriptors": {
            "revenue": {"columnKey": "revenue", "label": "Revenue", "aggregation": "SUM", "unit": "currency", "currency": "CAD", "reason": "Approved revenue"},
            "ad_spend": {"columnKey": "ad_spend", "label": "Average spend", "aggregation": "AVG", "unit": "currency", "currency": "CAD", "reason": "Average, not additive"}}}
        result = calculate(source, definition())
        self.assertEqual(result["status"], "partial")
        self.assertIsNone(result["winner"])
        self.assertTrue(any("total" in issue for row in result["rows"] for issue in row["issues"]))

    def test_group_values_exclude_records_outside_selected_dates(self):
        source = frames()
        source[1][1]["channel"] = ["A", "A", "A"]
        extra = source[1][1].iloc[[0]].copy()
        extra["date"], extra["channel"] = pd.Timestamp("2024-01-01"), "Old channel"
        source[1] = source[1][0], pd.concat([source[1][1], extra], ignore_index=True)
        payload = definition(group_column="channel", items=[dict(name="Channels", revenue=selection(), costs=[selection(metric="ad_spend")])])
        self.assertEqual([row["name"] for row in calculate(source, payload)["rows"]], ["A"])

    def test_group_filter_limits_both_amounts_and_respects_the_existing_dimension_filter(self):
        source = frames()
        east = source[1][1].assign(channel="Search", region="East")
        west = source[1][1].assign(channel="Search", region="West")
        other = source[2][1].assign(channel="Display", region="East")
        source[1] = source[1][0], pd.concat([east, west, other], ignore_index=True)
        region = {"column": "region", "values": ["East"]}
        payload = definition(group_column="channel", group_filter={"column": "channel", "values": ["Search"]},
            items=[dict(name="Channels", revenue=selection(dimension_filter=region),
                        costs=[selection(metric="ad_spend", dimension_filter=region)])])
        result = calculate(source, payload)
        self.assertEqual(result["status"], "ready")
        self.assertEqual(result["definition"]["group_filter"], {"column": "channel", "values": ["Search"]})
        self.assertEqual([(row["name"], row["revenue"], row["costs"]) for row in result["rows"]], [("Search", 900, 150)])

        payload.group_filter.values.append("Not in these dates")
        partial = calculate(source, payload)
        self.assertEqual(partial["status"], "partial")
        self.assertIsNone(partial["winner"])
        self.assertFalse(next(row for row in partial["rows"] if row["name"] == "Not in these dates")["ready"])

    def test_group_filter_must_match_the_column_and_contain_at_least_one_value(self):
        base = {"items": [dict(name="Channels", revenue=selection(), costs=[selection(metric="ad_spend")])]}
        for changes in [
            {"group_filter": {"column": "channel", "values": ["Search"]}},
            {"group_column": "channel", "group_filter": {"column": "region", "values": ["East"]}},
            {"group_column": "channel", "group_filter": {"column": "channel", "values": []}},
            {"group_column": "channel", "group_filter": {"column": "channel", "values": ["Search"]}, "kind": "profit"},
        ]:
            with self.subTest(changes=changes), self.assertRaises(ValidationError):
                definition(**(base | changes))


class PerformanceRoutesTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
        Base.metadata.create_all(self.engine)
        self.sessions = sessionmaker(bind=self.engine)
        app = FastAPI()
        app.include_router(router.router)
        def database():
            with self.sessions() as db: yield db
        app.dependency_overrides[router.database] = database
        self.client = TestClient(app)
        self.addCleanup(self.client.close)
        self.addCleanup(self.engine.dispose)
        for name, value in (("identity", ("owner", "owner")), ("require_report_writer", None)):
            mocked = patch.object(router, name, return_value=value)
            mocked.start(); self.addCleanup(mocked.stop)
        with self.sessions() as db:
            for identity in (1, 2):
                db.add(Dataset(id=identity, user_id="owner", workspace_id="owner", file_name=f"{identity}.csv", file_path="missing.csv", source_type="csv", row_count=3, column_count=3))
            db.add(IngestionWorkerHeartbeat(name="reports-analysis", last_seen_at=utc_now()))
            db.commit()

    def preview(self, payload=None, key="test"):
        response = self.client.post("/api/v2/performance-analyses/jobs", json=(payload or definition()).model_dump(mode="json"), headers={"Idempotency-Key": key})
        self.assertEqual(response.status_code, 202, response.text)
        return response.json()["job_id"]

    def test_optional_business_total_is_authorized_and_removed_with_source(self):
        from app.modules.reports.cleanup import cleanup_source
        with self.sessions() as db:
            db.add(Dataset(id=3, user_id="other", workspace_id="other", file_name="Business sales.csv",
                           file_path="missing.csv", source_type="csv", row_count=3, column_count=3))
            db.commit()
        payload = definition(return_view="by_channel", business_revenue=selection(3))
        path = "/api/v2/performance-analyses/jobs"
        denied = self.client.post(path, json=payload.model_dump(mode="json"))
        self.assertIn(denied.status_code, (403, 404), denied.text)
        with self.sessions() as db:
            db.get(Dataset, 3).workspace_id = "owner"
            db.commit()
        job = self.preview(payload)
        data = frames()
        source, frame = data[1]
        data[3] = SimpleNamespace(**(vars(source) | {"id": 3})), frame.assign(revenue=500)
        with self.sessions() as db:
            record = db.get(ReportAnalysisJob, job)
            self.assertEqual(set(json.loads(record.sources)), {"1", "2", "3"})
            record.status, record.result = "succeeded", encode(calculate(data, payload))
            db.commit()
        saved = self.client.post(f"{path}/{job}/save")
        self.assertEqual(saved.status_code, 201, saved.text)
        identity = saved.json()["analysis_id"]
        self.assertEqual(saved.json()["revenue_breakdown"]["unallocated"]["amount"], 300)
        with self.sessions() as db:
            cleanup_source(db, 3)
            db.commit()
        self.assertEqual(self.client.get(f"/api/v2/performance-analyses/{identity}").status_code, 404)

    def complete(self, job_id, result=None):
        with self.sessions() as db:
            job = db.get(ReportAnalysisJob, job_id)
            job.status, job.result = "succeeded", encode(result if result is not None else calculate(frames(), definition()))
            db.commit()

    def test_preview_then_save_once_separate_histories_and_delete(self):
        job = self.preview()
        self.assertEqual(self.preview(), job)
        path = f"/api/v2/performance-analyses/jobs/{job}/save"
        self.assertEqual(self.client.post(path).status_code, 409)
        self.complete(job)
        saved = self.client.post(path, json={"name": "  November advertising report  "})
        self.assertEqual(saved.status_code, 201, saved.text)
        self.assertEqual(saved.json()["name"], "November advertising report")
        identity = saved.json()["analysis_id"]
        self.assertEqual(self.client.post(path).json()["analysis_id"], identity)
        self.assertEqual(len(self.client.get("/api/v2/performance-analyses?kind=return").json()["analyses"]), 1)
        self.assertEqual(self.client.get("/api/v2/performance-analyses?kind=profit").json()["analyses"], [])
        self.assertEqual(self.client.delete(f"/api/v2/performance-analyses/{identity}").status_code, 200)
        self.assertEqual(self.client.post(path).status_code, 410)

    def test_rename_saved_comparison_without_recalculating(self):
        job = self.preview()
        self.complete(job)
        before = self.client.post(f"/api/v2/performance-analyses/jobs/{job}/save").json()
        identity = before["analysis_id"]
        path = f"/api/v2/performance-analyses/{identity}"
        with self.sessions() as db:
            snapshot = db.get(PerformanceAnalysis, identity).snapshot
        renamed = self.client.patch(f"{path}/name", json={"name": "Advertising results"})
        self.assertEqual(renamed.status_code, 200, renamed.text)
        self.assertEqual(self.client.get(path).json()["name"], "Advertising results")
        with self.sessions() as db:
            self.assertEqual(db.get(PerformanceAnalysis, identity).snapshot, snapshot)
            self.assertEqual(db.query(PerformanceAnalysis).count(), 1)

    def test_return_by_channel_rejects_pooled_spend_on_new_previews_but_opens_saved_reports(self):
        base = "/api/v2/performance-analyses"
        item = dict(name="Paid social", revenue=selection(1), costs=[selection(1, "ad_spend"), selection(2, "ad_spend")])
        legacy = definition(items=[item], return_view="by_channel")
        rejected = self.client.post(f"{base}/jobs", json=legacy.model_dump(mode="json"))
        self.assertEqual(rejected.status_code, 422)
        self.assertIn("Choose one spending source per channel", rejected.json()["detail"])

        # Simulate a job already calculated before the split was enforced.
        job = self.preview(definition(items=[item]), "archived")
        self.complete(job, calculate(frames(), legacy))
        saved = self.client.post(f"{base}/jobs/{job}/save")
        self.assertEqual(saved.status_code, 201, saved.text)
        self.assertEqual(self.client.get(f"{base}/{saved.json()['analysis_id']}").json(), saved.json())

        self.preview(definition(items=[item], return_view="combined"), "combined")
        self.preview(definition(return_view="by_channel"), "split")

    def test_polling_does_not_lock_the_worker_job_row(self):
        job = self.preview()
        with patch.object(router, "allowed_job", wraps=router.allowed_job) as lookup:
            self.assertEqual(self.client.get(f"/api/v2/performance-analyses/jobs/{job}").status_code, 200)
            self.assertFalse(lookup.call_args.kwargs["for_update"])
            self.assertEqual(self.client.delete(f"/api/v2/performance-analyses/jobs/{job}").status_code, 200)
            self.assertTrue(lookup.call_args.kwargs["for_update"])

    def test_edited_return_and_profit_replace_saved_results_in_place(self):
        base = "/api/v2/performance-analyses"
        for kind in ("return", "profit"):
            with self.subTest(kind=kind):
                initial = definition(kind=kind)
                job = self.preview(initial, f"first-{kind}")
                self.complete(job, calculate(frames(), initial))
                saved = self.client.post(f"{base}/jobs/{job}/save").json()
                detail = f"{base}/{saved['analysis_id']}"
                with self.sessions() as db:
                    db.get(PerformanceAnalysis, saved["analysis_id"]).decision_id = 7
                    db.commit()

                edited = definition(kind=kind, date_range={"start": "2025-01-02", "end": "2025-01-03"})
                edit_job = self.preview(edited, f"edit-{kind}")
                path = f"{base}/jobs/{edit_job}/save/{saved['analysis_id']}"
                self.assertEqual(self.client.put(path).status_code, 409)
                self.complete(edit_job, calculate(frames(), edited))
                self.assertEqual(self.client.get(detail).json()["definition"], saved["definition"])
                updated = self.client.put(path)
                self.assertEqual(updated.status_code, 200, updated.text)
                self.assertEqual(updated.json()["analysis_id"], saved["analysis_id"])
                self.assertEqual(updated.json()["name"], saved["name"])
                self.assertEqual(updated.json()["decision_id"], 7)
                self.assertEqual(updated.json()["definition"], edited.model_dump(mode="json"))
                self.assertNotEqual(updated.json()["rows"], saved["rows"])
                self.assertEqual(self.client.put(path).json(), updated.json())
                self.assertEqual(self.client.get(detail).json(), updated.json())
                self.assertEqual(len(self.client.get(f"{base}?kind={kind}").json()["analyses"]), 1)

                # A renamed, re-previewed report remains at the original saved ID.
                rename_job = self.preview(edited, f"rename-{kind}")
                self.complete(rename_job, calculate(frames(), edited))
                renamed = self.client.put(f"{base}/jobs/{rename_job}/save/{saved['analysis_id']}", json={"name": "Revised report"})
                self.assertEqual(renamed.status_code, 200, renamed.text)
                self.assertEqual(renamed.json()["name"], "Revised report")
                self.assertEqual(renamed.json()["analysis_id"], saved["analysis_id"])
                self.assertEqual(renamed.json()["decision_id"], 7)
                self.assertEqual(self.client.get(f"{base}?kind={kind}").json()["analyses"][0]["name"], "Revised report")

    def test_update_cannot_change_tool_or_recreate_a_missing_comparison(self):
        base = "/api/v2/performance-analyses"
        job = self.preview(); self.complete(job)
        saved_id = self.client.post(f"{base}/jobs/{job}/save").json()["analysis_id"]
        profit = definition(kind="profit")
        edit_job = self.preview(profit, "profit")
        self.complete(edit_job, calculate(frames(), profit))
        path = f"{base}/jobs/{edit_job}/save/{saved_id}"
        self.assertEqual(self.client.put(path).status_code, 409)
        with patch.object(router, "require_report_writer", side_effect=HTTPException(403, "Read only")):
            self.assertEqual(self.client.put(path).status_code, 403)
        with self.sessions() as db:
            db.get(PerformanceAnalysis, saved_id).workspace_id = "other"
            db.commit()
        self.assertEqual(self.client.put(path).status_code, 404)
        with self.sessions() as db:
            db.delete(db.get(PerformanceAnalysis, saved_id))
            db.commit()
        self.assertEqual(self.client.put(path).status_code, 404)
        self.assertEqual(self.client.get(f"{base}?kind=profit").json()["analyses"], [])

    def test_workspace_and_job_kind_boundaries(self):
        job = self.preview(); self.complete(job)
        identity = self.client.post(f"/api/v2/performance-analyses/jobs/{job}/save").json()["analysis_id"]
        with patch.object(router, "identity", return_value=("other", "other")):
            for path in (f"/{identity}", f"/jobs/{job}"):
                self.assertEqual(self.client.get("/api/v2/performance-analyses" + path).status_code, 404)
            self.assertEqual(self.client.get("/api/v2/performance-analyses?kind=return").json()["analyses"], [])
            self.assertEqual(self.client.post(f"/api/v2/performance-analyses/jobs/{job}/save").status_code, 404)
            self.assertEqual(self.client.delete(f"/api/v2/performance-analyses/{identity}").status_code, 404)
        self.assertEqual(self.client.get(f"/api/v2/performance-analyses/{identity}").status_code, 200)
        with self.sessions() as db:
            db.get(ReportAnalysisJob, job).kind = "report"; db.commit()
        self.assertEqual(self.client.get(f"/api/v2/performance-analyses/jobs/{job}").status_code, 404)

    def test_pooled_sources_authorized_saved_and_removed_with_any_source(self):
        from app.modules.reports.cleanup import cleanup_source
        with self.sessions() as db:
            for identity, workspace in ((3, "owner"), (4, "other")):
                db.add(Dataset(id=identity, user_id=workspace, workspace_id=workspace, file_name=f"{identity}.csv",
                               file_path="missing.csv", source_type="csv", row_count=3, column_count=3))
            db.commit()
        payload = pooled_definition()
        path = "/api/v2/performance-analyses/jobs"
        denied = self.client.post(path, json=payload.model_dump(mode="json"))
        self.assertIn(denied.status_code, (403, 404), denied.text)
        with self.sessions() as db:
            db.get(Dataset, 4).workspace_id = "owner"
            db.commit()
        queued = self.client.post(path, json=payload.model_dump(mode="json"))
        self.assertEqual(queued.status_code, 202, queued.text)
        job_id = queued.json()["job_id"]
        with self.sessions() as db:
            job = db.get(ReportAnalysisJob, job_id)
            self.assertEqual(set(json.loads(job.sources)), {"1", "2", "3", "4"})
            job.status, job.result = "succeeded", encode(calculate(pooled_frames(), payload))
            db.commit()
        saved = self.client.post(f"{path}/{job_id}/save")
        self.assertEqual(saved.status_code, 201, saved.text)
        detail = f"/api/v2/performance-analyses/{saved.json()['analysis_id']}"
        self.assertEqual(self.client.get(detail).json()["definition"], payload.model_dump(mode="json"))
        with self.sessions() as db:
            cleanup_source(db, 2)
            db.commit()
        self.assertEqual(self.client.get(detail).status_code, 404)

    def test_changed_sources_readonly_and_cancellation(self):
        job = self.preview(); self.complete(job)
        path = f"/api/v2/performance-analyses/jobs/{job}/save"
        with patch.object(router, "require_report_writer", side_effect=HTTPException(403, "Read only")):
            self.assertEqual(self.client.post(path).status_code, 403)
        with self.sessions() as db:
            db.get(Dataset, 1).row_count = 10; db.commit()
        self.assertEqual(self.client.post(path).status_code, 409)
        with self.sessions() as db:
            db.get(ReportAnalysisJob, job).status = "queued"; db.commit()
        self.assertEqual(self.client.delete(f"/api/v2/performance-analyses/jobs/{job}").json()["status"], "cancelled")

    def test_worker_dispatch_and_source_cleanup(self):
        from app.infrastructure import analysis_worker
        from app.modules.reports.cleanup import cleanup_source, cleanup_workspace
        job = self.preview()
        with patch.object(analysis_worker, "SessionLocal", self.sessions), patch("app.modules.performance.service.generate", return_value=calculate(frames(), definition())) as generate:
            analysis_worker.execute_job(job)
        generate.assert_called_once()
        saved = self.client.post(f"/api/v2/performance-analyses/jobs/{job}/save")
        self.assertEqual(saved.status_code, 201, saved.text)
        with self.sessions() as db:
            cleanup_source(db, 1); db.commit()
            self.assertEqual(db.query(PerformanceAnalysis).count(), 0)
            db.add(PerformanceAnalysis(workspace_id="owner", user_id="owner", kind="return", job_id="other", name="test", definition=encode(definition().model_dump(mode="json")), snapshot="{}"))
            db.commit()
            cleanup_workspace(db, "owner"); db.commit()
            self.assertEqual(db.query(PerformanceAnalysis).count(), 0)

    def test_linked_product_preview_can_be_saved_reopened_and_listed(self):
        from app.infrastructure import analysis_worker
        from tests.test_linked_business_analysis import product_data, product_setup

        dataset, frame = product_data()[3]
        with self.sessions() as db:
            db.add(Dataset(id=3, user_id="owner", workspace_id="owner", file_name=dataset.file_name,
                file_path="linked.parquet", source_type=dataset.source_type, source_config=dataset.source_config,
                row_count=len(frame), column_count=len(frame.columns)))
            db.commit()
        with patch("app.modules.datasets.services.dataset_loader.load_dataframe_from_dataset", return_value=frame) as load:
            coverage_path = "/api/v2/performance-analyses/linked-products/3/coverage"
            coverage = self.client.get(coverage_path)
            self.assertEqual(coverage.status_code, 200, coverage.text)
            self.assertEqual(coverage.json()["suggested_range"], {"start": "2025-01-01", "end": "2025-01-03"})
            self.assertTrue(load.call_args.kwargs["include_linked_lineage"])
            with self.sessions() as db:
                db.get(Dataset, 3).workspace_id = "other"
                db.commit()
            self.assertIn(self.client.get(coverage_path).status_code, (403, 404))
            load.assert_called_once()
            with self.sessions() as db:
                db.get(Dataset, 3).workspace_id = "owner"
                db.commit()
        job = self.preview(product_setup())
        with patch.object(analysis_worker, "SessionLocal", self.sessions), patch("app.modules.performance.service.load_dataframe_from_dataset", return_value=frame):
            analysis_worker.execute_job(job)
        saved = self.client.post(f"/api/v2/performance-analyses/jobs/{job}/save")
        self.assertEqual(saved.status_code, 201, saved.text)
        record = saved.json()
        self.assertEqual(record["product_sales"]["products"][0]["total"], 8)
        self.assertEqual(record["product_sales"]["totals"], {"combined": 11, "source_values": {"1": 8, "2": 3}})
        self.assertEqual(self.client.get(f"/api/v2/performance-analyses/{record['analysis_id']}").json(), record)
        self.assertEqual(self.client.get("/api/v2/performance-analyses?kind=product_sales").json()["analyses"][0]["analysis_id"], record["analysis_id"])

    def test_saved_evidence_creates_only_one_decision_and_retains_filters(self):
        from unittest.mock import AsyncMock
        from app.modules.decisions.models import Decision
        job = self.preview(); self.complete(job)
        saved = self.client.post(f"/api/v2/performance-analyses/jobs/{job}/save").json()["analysis_id"]
        payload = {"title": "Review the channel mix", "action": "Review the recorded spending and sales with the team.",
                   "expected_outcome": "Agree on a measured test after checking costs.", "review_date": "2026-11-30"}
        with self.sessions() as db:
            db.add(Decision(id=88, clerk_user_id="owner", workspace_id="owner", dataset_id=1,
                            title=payload["title"], action=payload["action"]))
            db.commit()
        create = AsyncMock(return_value=SimpleNamespace(id=88))
        with patch("app.modules.decisions.router.require_decision_manager"), patch("app.modules.decisions.router.create_decision", create):
            path = f"/api/v2/performance-analyses/{saved}/decision"
            response = self.client.post(path, json=payload)
            self.assertEqual(response.status_code, 201, response.text)
            self.assertEqual(self.client.post(path, json=payload).json()["decision_id"], 88)
        create.assert_awaited_once()
        evidence = json.loads(create.call_args.args[0].recommendation_context)
        self.assertEqual(evidence["evidence_kind"], "performance")
        self.assertEqual(evidence["definition"], definition().model_dump(mode="json"))
        self.assertEqual(create.call_args.args[0].evidence_dataset_ids, [1, 2])
