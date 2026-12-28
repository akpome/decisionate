import json
import unittest
from unittest.mock import patch

import pandas as pd
from fastapi import HTTPException

from app.db.models import Dataset, WeeklyReportPreference
from app.infrastructure import analysis_worker
from app.modules.alerts import router as alerts
from app.modules.datasets.services.entity_history import build_linked_entity_history, compact_linked_entity_history
from app.modules.datasets.services.entity_resolution import build_entity_resolution
from app.modules.performance.models import PerformanceAnalysis
from app.modules.reports.jobs import enqueue_weekly
from app.modules.reports.models import ReportAnalysisJob
from app.modules.reports.weekly import weekly_context
from app.modules.reports.weekly_sources import WeeklySources, weekly_dependencies
from tests import test_weekly_tools as tools


class WeeklySourcesTests(unittest.TestCase):
    settings = tools.WeeklyToolWorkflowTests.settings
    draft_preview = tools.WeeklyToolWorkflowTests.draft_preview

    def setUp(self):
        tools.WeeklyToolWorkflowTests.setUp(self)
        self.end = weekly_context()["window"]["end"]
        dates = pd.date_range(end=self.end, periods=56).append(pd.DatetimeIndex([pd.Timestamp(self.end) + pd.Timedelta(days=1)]))
        self.raw = {i: pd.DataFrame({"date": dates, "sku": "p-01", "order_id": [f"ORDER-{i}-{j:03}" for j in range(len(dates))],
                                     "quantity": [i] * 49 + [2 * i] * 7 + [9000]})
                    for i in (1, 2)}
        loader = patch("app.modules.reports.weekly_sources.load_dataframe_from_dataset",
                       side_effect=lambda dataset, **kwargs: self.raw[dataset.id].copy())
        loader.start()
        self.addCleanup(loader.stop)
        self.bounds = {"start_date": str(dates[2].date()), "end_date": str(dates[8].date())}
        with self.Session() as db:
            for key in self.raw:
                db.get(Dataset, key).source_config = json.dumps({"selected_metric_columns": ["quantity"]})
            db.commit()

    def add(self, key, kind, **config):
        with self.Session() as db:
            config.setdefault("derived_from_dataset_ids", [1, 2])
            db.add(Dataset(id=key, workspace_id="owner", user_id="owner", source_type=kind, file_name=f"{kind}.parquet",
                           file_path="never-read-snapshot.parquet", row_count=1, column_count=3, source_config=json.dumps(config)))
            db.commit()

    def merge(self, left=1, right=2):
        self.add(4, "merged", derived_from_dataset_ids=[left, right], selected_metric_columns=["quantity"],
                 merge_definition={**self.bounds, "left": {"dataset_id": left, "date_column": "date"},
                    "right": {"dataset_id": right, "date_column": "date"},
                    "columns": [{"left_column": "quantity", "right_column": "quantity"}]})

    def test_merge_preview_and_scheduled_delivery_rebuild_with_new_history_without_changing_saved_range(self):
        self.merge()
        metric = {"dataset_id": 4, "metric_key": "quantity", "date_column": "date", "aggregation": "sum"}
        job, preview = self.draft_preview(payload={**self.settings(), "metrics": [metric]})
        row, = preview["result"]["metrics"]
        self.assertEqual((row["value"], row["previous_value"]), (42, 21))
        saved = self.client.post(f"{tools.API}/jobs/{job}/save-weekly")
        self.assertEqual(saved.status_code, 201, saved.text)
        self.raw[1].loc[55, "quantity"] += 5
        with self.Session() as db:
            self.assertEqual(set(json.loads(db.get(ReportAnalysisJob, job).sources)), {"1", "2", "4"})
            self.assertEqual(json.loads(db.get(Dataset, 4).source_config)["merge_definition"]["end_date"], self.bounds["end_date"])
            scheduled = enqueue_weekly(db, "owner", "owner", db.query(WeeklyReportPreference).one(),
                                       send=True, scheduled=True, include_ai=False).id
        with patch.object(alerts, "send_weekly_report_email", return_value={"recipients": ["owner@example.test"], "delivered_count": 1}) as send:
            analysis_worker.execute_job(scheduled)
        send.assert_called_once()
        self.assertEqual(send.call_args.args[0].cross_dataset_report["metrics"][0]["value"], 47)

    def test_forecast_only_rebuilds_merge_for_training_through_the_report_sunday(self):
        from app.modules.forecasting.models import SavedForecast
        from tests.test_saved_forecasts import FORECAST, SETUP

        self.merge()
        end = pd.Timestamp(self.end)
        for key in self.raw:
            self.raw[key] = pd.DataFrame({
                "date": pd.date_range(end=end + pd.Timedelta(days=7), periods=28 * 7),
                "quantity": [key] * (27 * 7) + [9000] * 7,
            })
        forecast = {**FORECAST, "dataset_id": 4, "forecast": {**FORECAST["forecast"], "value_column": "quantity"}}
        with self.Session() as db:
            SavedForecast.__table__.create(db.connection(), checkfirst=True)
            db.add(SavedForecast(id="merged", user_id="owner", workspace_id="owner", name="Units",
                                 source_ids="[4]", snapshot=json.dumps({"forecast": forecast, "setup": SETUP})))
            db.commit()
        _, preview = self.draft_preview(payload={**self.payload, "weekly_tools": [{"kind": "forecast", "setup_id": "merged"}]})
        section, = preview["result"]["weekly_results"]
        self.assertTrue(section["ready"], section)
        self.assertGreater(len(section["chart"]["history"]), 1)
        self.assertEqual(section["chart"]["history"][-1], {"period": str((end - pd.Timedelta(days=6)).date()), "value": 21})
        self.assertEqual(section["values"][0]["label"], str((end + pd.Timedelta(days=1)).date()))

    def test_daily_date_and_sku_join_available_in_catalog_and_frozen_against_source_changes(self):
        key = "Source 1.csv · quantity"
        self.add(4, "joined", standalone_join=True, selected_metric_columns=[key], join_definition={
            **self.bounds, "join_type": "inner", "join_period": "daily", "aggregation_type": "sum",
            "selections": [{"dataset_id": i, "date_column": "date", "key_columns": ["sku"], "metric_columns": ["quantity"]}
                           for i in (1, 2)]})
        response = self.client.get(f"{tools.API}/catalog?metadata_only=true&scope=single&dataset_id=4")
        self.assertTrue(response.json()["datasets"][0]["reportable_join"])
        metric = {"dataset_id": 4, "metric_key": key, "date_column": "period", "aggregation": "sum"}
        job, preview = self.draft_preview(payload={**self.settings(), "metrics": [metric]})
        row, = preview["result"]["metrics"]
        self.assertEqual((row["value"], row["previous_value"]), (14, 7))
        with self.Session() as db:
            db.get(Dataset, 1).row_count += 1
            db.commit()
        self.assertEqual(self.client.post(f"{tools.API}/jobs/{job}/save-weekly").status_code, 409)

    def test_product_sales_and_metrics_share_a_refresh_without_exposing_lineage(self):
        keys = {"1": ["sku"], "2": ["sku"]}
        columns = {"1": ["quantity"], "2": ["quantity"]}
        dates = {"1": "date", "2": "date"}
        totals = [{"name": "Units sold", "columns": {"1": "quantity", "2": "quantity"}}]
        with self.Session() as db:
            frames = [(db.get(Dataset, key), data.iloc[:7]) for key, data in self.raw.items()]
            resolved = build_entity_resolution(frames, "product", keys, [])
            history, contract, _ = build_linked_entity_history(frames, resolved,
                {item["canonical_key"]: 1 for item in resolved["entities"]}, columns, dates, metric_totals=totals)
            _, contract = compact_linked_entity_history(history, contract, keys, "product")
        self.add(4, "entity_matching", entity_type="product", entity_history=contract, selected_metric_columns=["Units sold"],
                 entity_matching_definition={**self.bounds, "dataset_ids": [1, 2], "entity_type": "product", "key_columns": keys,
                     "date_columns": dates, "metric_columns": columns, "metric_totals": totals, "confirm_distinct_records": True})
        setup = {"kind": "product_sales", "source": {"dataset_id": 4, "date_column": "record_date"},
                 "total_name": "Units sold", "amounts_confirmed": True,
                 "date_range": {"start": self.bounds["start_date"], "end": self.bounds["end_date"]}}
        with self.Session() as db:
            db.add(PerformanceAnalysis(id="products", kind="product_sales", user_id="owner", workspace_id="owner",
                                       job_id="products", name="Products", definition=json.dumps(setup), snapshot="{}"))
            db.commit()
        metric = {"dataset_id": 4, "metric_key": "Units sold", "date_column": "record_date", "aggregation": "policy"}
        _, preview = self.draft_preview(payload={**self.settings(), "metrics": [metric],
            "weekly_tools": [{"kind": "product_sales", "setup_id": "products"}]})
        row, = preview["result"]["metrics"]
        self.assertEqual((row["value"], row["previous_value"]), (42, 21))
        section, = preview["result"]["weekly_results"]
        self.assertTrue(section["ready"], section)
        self.assertEqual(section["values"][0]["current"], "42")
        self.assertNotIn("canonical_entity_key", json.dumps(preview["result"]))

    def test_nested_merge_keeps_older_rows_but_not_future_rows(self):
        self.merge()
        self.add(5, "merged", derived_from_dataset_ids=[4, 2], merge_definition={
            "left": {"dataset_id": 4, "date_column": "date"}, "right": {"dataset_id": 2, "date_column": "date"},
            "columns": [{"left_column": "quantity", "right_column": "quantity"}]})
        with self.Session() as db:
            root = db.get(Dataset, 5)
            graph = weekly_dependencies(db, "owner", "owner", {5: root})
            self.assertEqual(set(graph), {1, 2, 4, 5})
            frame = WeeklySources(graph, self.end).load(root, apply_metric_selection=False)
            self.assertEqual((len(frame), frame.date.max()), (168, self.end))

    def test_cycles_and_foreign_sources_are_not_read(self):
        for other in (3, 4):
            with self.subTest(other=other), self.Session() as db:
                self.merge(right=other)
                root = db.get(Dataset, 4)
                with self.assertRaises(HTTPException):
                    weekly_dependencies(db, "owner", "owner", {4: root})
                db.delete(root)
                db.commit()
