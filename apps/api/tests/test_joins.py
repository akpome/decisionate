import unittest
import json
from types import SimpleNamespace
from unittest.mock import patch

import pandas as pd
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.db.models import Dataset, DatasetAnalysis, DatasetJoinCache
from app.modules.datasets import router as datasets
from app.modules.datasets.services.joins import (
    build_join_dataset_metadata,
    build_joined_dataset,
)
from app.modules.datasets.schemas import DatasetJoinRequest
from app.modules.datasets.services.join_cache import build_join_definition
from pydantic import ValidationError
from app.modules.datasets.services.numeric import (
    coerce_numeric_series,
    get_numeric_columns,
)


class ColumnJoinTests(unittest.TestCase):
    def join(self, tables, join_type="inner", *, aggregation="columns", extra_keys=(), **options):
        frames, selections = [], []
        # Deliberately select the higher ID first.
        for i, table in enumerate(tables):
            dataset = SimpleNamespace(id=10-i, file_name=f"Store {i}", row_count=len(table["sales"]))
            frame = pd.DataFrame(table)
            frames.append((dataset, frame, build_join_dataset_metadata(dataset, frame)))
            selections.append(dict(dataset_id=dataset.id, date_column="date" if aggregation != "columns" else None,
                                   key_columns=[next(iter(table)), *extra_keys], metric_columns=["sales"]))
        request = DatasetJoinRequest(selections=selections, aggregation=aggregation, join_type=join_type)
        return build_joined_dataset(frames, request.model_dump()["selections"], aggregation=aggregation, join_type=join_type, **options)

    def test_duplicate_keys_are_aggregated_once_per_source_before_matching(self):
        a = {"sku": ["A", "A", "A", "B"], "sales": [2, 3, 5, 18]}
        b = {"item_code": ["A", "A", "A", "A", "C"], "sales": [1, 2, 3, 4, 22]}
        result = self.join([a, b])
        self.assertEqual(result["rows"], [{"Key · sku": "A", "Store 0 · sales": 10, "Store 1 · sales": 10}])
        self.assertEqual(result["matched_period_count"], 1)
        self.assertEqual(result["available_period_count"], 3)
        self.assertEqual(result["join_key"], "columns")
        self.assertIsNone(result["datasets"][0]["date_column"])
        self.assertEqual(self.join([a, b], aggregation_type="count")["rows"][0]["Store 1 · sales"], 4)
        self.assertEqual(self.join([a, b], aggregation_type="avg")["rows"][0]["Store 1 · sales"], 2.5)

    def test_left_and_outer_keep_unmatched_keys_without_false_zeros(self):
        tables = [{"sku": ["A", "B"], "sales": [4, 5]}, {"product": ["B", "C"], "sales": [0, 6]},
                  {"code": ["C", "B"], "sales": [3, 9]}]
        for mode, expected in (("inner", ["B"]), ("left", ["A", "B"]), ("outer", ["A", "B", "C"])):
            result = self.join(tables, mode)
            self.assertEqual([row["Key · sku"] for row in result["rows"]], expected)
            self.assertEqual(result["primary_dataset_id"], 10)
            self.assertEqual(result["matched_period_count"], 1)
            self.assertEqual(result["coverage_percent"], 33.3)
            if mode != "inner":
                self.assertIsNone(result["rows"][0]["Store 1 · sales"])
                self.assertEqual(result["rows"][1]["Store 1 · sales"], 0)
            if mode == "outer":
                self.assertEqual(result["rows"][2], {"Key · sku": "C", "Store 0 · sales": None,
                                                      "Store 1 · sales": 6, "Store 2 · sales": 3})

    def test_blanks_do_not_match_or_turn_into_a_single_customer(self):
        left = {"id": [" 001 ", "1", "a", None, " "], "sales": [2, 4, 3, 7, 8]}
        right = {"code": ["001", "A", None], "sales": [6, 5, 3]}
        rows = self.join([left, right])["rows"]
        self.assertEqual(rows, [{"Key · id": "001", "Store 0 · sales": 2, "Store 1 · sales": 6}])
        result = self.join([left, right], "outer")
        missing = [row for row in result["rows"] if row["Key · id"] is None]
        self.assertEqual(len(missing), 3)
        self.assertTrue(all(row["Store 0 · sales"] is None or row["Store 1 · sales"] is None for row in missing))
        self.assertEqual(len(self.join([left, right], "left")["rows"]), 5)

    def test_composite_matching_uses_the_complete_tuple_and_calendar_date(self):
        left = {"sku": ["A", "A", "A"], "date": ["2026-01-02", "2026-01-03", "2026-01-04"],
                "site": ["east", "west", "east"], "sales": [3, 4, 5]}
        right = {"code": ["A", "A", "A"], "date": ["2026-01-02", "2026-01-03", "2026-01-05"],
                 "site": ["east", "east", "east"], "sales": [7, 8, 9]}
        result = self.join([left, right], aggregation="auto", extra_keys=["site"])
        self.assertEqual(result["rows"], [{"period": "2026-01-02", "Key · sku": "A", "Key · site": "east",
                                           "Store 0 · sales": 3, "Store 1 · sales": 7}])
        monthly = self.join([left, right], aggregation="monthly", extra_keys=["site"])
        self.assertEqual(monthly["rows"][0]["Store 0 · sales"], 8)
        self.assertEqual(monthly["rows"][0]["Store 1 · sales"], 24)
        full = self.join([left, right], "outer", aggregation="daily", start_date="2026-01-02")
        self.assertEqual(len(full["rows"]), 4)
        self.assertEqual(full["rows"][-1]["period"], "2026-01-05")

    def test_reject_incomplete_and_ambiguous_definitions(self):
        selections = [{"dataset_id": i, "key_columns": ["sku"], "metric_columns": ["sales"]} for i in (1, 2)]
        for changes in ({"join_type": "unknown"}, {"start_date": "2026-01-01"}, {"dashboard_key": "general"},
                        {"selections": [selections[0], {"dataset_id": 2}]},
                        {"selections": [dict(item, key_columns=["sku", "sku"]) for item in selections]}):
            with self.assertRaises(ValidationError):
                DatasetJoinRequest.model_validate({"selections": selections, "aggregation": "columns", **changes})


class DatasetJoinDateRangeTests(unittest.TestCase):
    def setUp(self):
        dates = ["2026-05-17T23:59:00Z", "2026-05-18T00:00:00Z", "2026-05-18T23:59:00Z", "2026-05-19T00:00:00Z", "2026-05-20T00:00:00Z"]
        self.frames = []
        self.selections = []
        for identity in [1, 2]:
            frame = pd.DataFrame({"date": dates, "revenue": [999, 10, 20, 30, 999]})
            dataset = SimpleNamespace(id=identity, file_name=f"sales-{identity}.csv", row_count=len(frame))
            self.frames.append((dataset, frame, build_join_dataset_metadata(dataset, frame)))
            self.selections.append({"dataset_id": identity, "date_column": "date", "metric_columns": ["revenue"]})

    def test_duplicate_join_labels_keep_the_actual_editable_name(self):
        summaries = [{"id": identity, "source_type": "joined", "file_name": "Sales.parquet"} for identity in (3, 4)]
        with patch.object(datasets, "build_dataset_summary_response", side_effect=lambda summary: dict(summary)):
            result = datasets.build_dataset_list_response(summaries)
        self.assertEqual([item["file_name"] for item in result], ["Sales-3.parquet", "Sales-4.parquet"])
        self.assertEqual([item["original_file_name"] for item in result], ["Sales.parquet", "Sales.parquet"])

    def test_full_history_matches_every_shared_date_across_years_and_gaps(self):
        periods = (["2017-01-01", "2019-03-04", "2020-06-01", "2025-12-31", "2026-01-10"],
                   ["2019-03-04", "2019-05-04", "2023-06-01", "2025-12-31", "2027-01-10"])
        for (_, frame, _), dates in zip(self.frames, periods):
            frame["date"] = dates
        result = build_joined_dataset(self.frames, self.selections)
        self.assertEqual([row["period"] for row in result["rows"]], ["2019-03-04", "2025-12-31"])
        self.assertIsNone(result["start_date"])
        self.assertNotIn("end_date", result)
        for mode, size in (("left", 5), ("outer", 8)):
            preserved = build_joined_dataset(self.frames, self.selections, join_type=mode)
            self.assertEqual(len(preserved["rows"]), size)
        with self.assertRaisesRegex(ValueError, "No shared dates"):
            build_joined_dataset(self.frames, self.selections, "2019-03-05", end_date="2025-12-30")

    def test_custom_window_filters_before_monthly_grouping_without_losing_earlier_sales(self):
        self.frames[1][1]["date"] = ["2026-05-19"] * 5
        result = build_joined_dataset(self.frames, self.selections, "2026-05-18", aggregation="monthly", end_date="2026-05-19")
        self.assertEqual(result["rows"][0][result["datasets"][0]["label"]], 60)
        self.assertEqual(result["start_date"], "2026-05-18")

    def test_date_range_can_filter_before_matching_only_on_id(self):
        for i, (dataset, frame, _) in enumerate(self.frames):
            frame["other_date"] = ["2020-01-01", "2020-02-01", "2020-03-01", "2020-04-01", "2020-05-01"]
            frame["sku"] = ["A"] * 5
            frame["date"] = ["2026-05-17", "2026-05-18", "2026-05-18", "2026-05-18" if i else "2026-05-19", "2026-05-20"]
            metadata = build_join_dataset_metadata(dataset, frame)
            self.assertEqual(metadata["date_ranges"]["other_date"], {"start": "2020-01-01", "end": "2020-05-01"})
        request = DatasetJoinRequest(aggregation="columns", start_date="2026-05-18", end_date="2026-05-19",
                                     selections=[{**s, "key_columns": ["sku"]} for s in self.selections])
        result = build_joined_dataset(self.frames, request.model_dump()["selections"], aggregation="columns",
                                      start_date=str(request.start_date), end_date=str(request.end_date))
        self.assertEqual(len(result["rows"]), 1)
        self.assertNotIn("period", result["rows"][0])
        self.assertEqual([result["rows"][0][metric["label"]] for metric in result["datasets"]], [60, 60])

    def test_explicit_dates_exclude_both_outside_boundaries_before_joining(self):
        result = build_joined_dataset(self.frames, self.selections, "2026-05-18", end_date="2026-05-19")
        self.assertEqual(result["period"], "daily")
        self.assertEqual(result["matched_period_count"], 2)
        self.assertEqual([row["period"] for row in result["rows"]], ["2026-05-18", "2026-05-19"])
        for metric in result["datasets"]:
            self.assertEqual([row[metric["label"]] for row in result["rows"]], [30, 30])
        self.assertEqual(result["end_date"], "2026-05-19")

    def test_monthly_override_keeps_all_in_range_records(self):
        result = build_joined_dataset(self.frames, self.selections, "2026-05-18", end_date="2026-05-19", aggregation="monthly")
        self.assertEqual(result["period"], "monthly")
        self.assertEqual([row["period"] for row in result["rows"]], ["2026-05-01"])
        for metric in result["datasets"]:
            self.assertEqual(result["rows"][0][metric["label"]], 60)

    def test_daily_join_never_substitutes_another_day_or_year(self):
        self.frames[1][1]["date"] = ["2025-05-18", "2026-05-18", "2026-05-18", "2026-05-21", "2026-05-22"]
        result = build_joined_dataset(self.frames, self.selections)
        self.assertEqual([row["period"] for row in result["rows"]], ["2026-05-18"])
        self.assertEqual(result["available_period_count"], 7)
        self.assertEqual(result["coverage_percent"], 14.3)
        with self.assertRaisesRegex(ValueError, "No shared dates"):
            build_joined_dataset(self.frames, self.selections, "2026-05-19")

    def test_month_only_records_do_not_masquerade_as_daily(self):
        for values in [["2026-05"], ["May"], ["2026-05-01", "2026-06-01"], ["2026-05-31", "2026-06-30"]]:
            data = pd.DataFrame({"date": values, "revenue": [50] * len(values)})
            source = self.frames[1][0]
            metadata = build_join_dataset_metadata(source, data)
            frames = [self.frames[0], (source, data, metadata)]
            self.assertEqual(metadata["date_periods"]["date"], "monthly")
            result = build_joined_dataset(frames, self.selections)
            self.assertEqual(result["period"], "monthly")
            self.assertEqual(result["rows"][0]["period"], "2026-05-01")
            with self.assertRaisesRegex(ValueError, "daily records"):
                build_joined_dataset(frames, self.selections, aggregation="daily")

    def test_one_day_and_end_only_ranges_include_the_entire_end_day(self):
        for start, expected in [("2026-05-18", [30]), (None, [999, 30])]:
            result = build_joined_dataset(self.frames, self.selections, start, end_date="2026-05-18")
            self.assertEqual(result["matched_period_count"], len(expected))
            for metric in result["datasets"]:
                self.assertEqual([row[metric["label"]] for row in result["rows"]], expected)

    def test_cached_definition_preserves_the_end_date_for_recalculation(self):
        definition = build_join_definition(self.selections, "2026-05-18", "all", "monthly", "sum", end_date="2026-05-19")
        self.assertEqual(definition["end_date"], "2026-05-19")
        self.assertNotIn("end_date", build_join_definition(self.selections, None, "all", "monthly", "sum"))

    def test_request_rejects_invalid_or_reversed_dates(self):
        for end in ["2026-05-17", "not-a-date", "2026-02-30"]:
            with self.assertRaises(ValidationError):
                DatasetJoinRequest(selections=self.selections, start_date="2026-05-18", end_date=end)
        payload = DatasetJoinRequest(selections=self.selections, start_date="2026-05-18", end_date="2026-05-18")
        self.assertEqual(str(payload.end_date), "2026-05-18")


class DatasetJoinMetadataTests(unittest.TestCase):
    def test_metadata_skips_date_inference_assertion(self):
        dataframe = pd.DataFrame({
            "event_date": ["2026-01-01", "2026-01-02"],
            "revenue": [100, 125],
        })
        dataset = SimpleNamespace(
            id=1708,
            file_name="dataset.csv",
            row_count=2,
        )

        with patch(
            "app.modules.datasets.services.joins._parse_dates",
            side_effect=AssertionError(
                "Something has gone wrong, please report a bug"
            ),
        ):
            metadata = build_join_dataset_metadata(
                dataset,
                dataframe,
            )

        self.assertEqual(metadata["date_columns"], [])
        self.assertEqual(metadata["numeric_columns"], ["revenue"])
        self.assertEqual(
            metadata["date_range"],
            {"start": None, "end": None},
        )

    def test_numeric_inference_skips_only_failing_column(self):
        dataframe = pd.DataFrame({
            "bad_metric": [1, 2],
            "revenue": [100, 125],
        })
        original_coerce = coerce_numeric_series

        def coerce_with_one_failure(series):
            if series.name == "bad_metric":
                raise AssertionError(
                    "Something has gone wrong, please report a bug"
                )
            return original_coerce(series)

        with patch(
            "app.modules.datasets.services.numeric.coerce_numeric_series",
            side_effect=coerce_with_one_failure,
        ):
            numeric_columns = get_numeric_columns(dataframe)

        self.assertEqual(
            [column for column, _series in numeric_columns],
            ["revenue"],
        )


class FilteredJoinCopyTests(unittest.TestCase):
    def test_metrics_only_join_can_be_filtered_by_an_original_dimension_without_replacing_it(self):
        engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
        self.addCleanup(engine.dispose)
        for model in (Dataset, DatasetAnalysis, DatasetJoinCache):
            model.__table__.create(engine)
        sessions = sessionmaker(bind=engine)
        with sessions() as db:
            for identity, name in [(1, "Sales"), (2, "Ads")]:
                db.add(Dataset(id=identity, user_id="owner", workspace_id="workspace", file_name=name,
                               file_path=f"{name}.csv", row_count=2, column_count=3))
            db.commit()

        frames = {
            1: pd.DataFrame({"date": ["2026-01-01", "2026-01-02"], "region": ["East", "West"], "revenue": [5, 100]}),
            2: pd.DataFrame({"date": ["2026-01-01", "2026-01-02"], "spend": [10, 10]}),
        }
        stored = {}

        def persist(frame, *_):
            key = f"join-{len(stored) + 1}.parquet"
            stored[key] = frame.copy()
            return key, "local", key

        app = FastAPI()
        app.include_router(datasets.router, prefix="/datasets")
        with patch.object(datasets, "SessionLocal", sessions), patch.object(
            datasets, "get_user_id", return_value="owner",
        ), patch.object(datasets, "get_workspace_id", return_value="workspace"), patch.object(
            datasets, "require_workspace_data_manager",
        ) as require_manager, patch.object(
            datasets, "load_dataframe", side_effect=lambda db, identity, **_: (db.get(Dataset, identity), frames[identity]),
        ), patch.object(
            datasets, "load_dataframe_from_dataset", side_effect=lambda dataset, **_: stored[dataset.file_path],
        ), patch.object(datasets, "persist_joined_dataset_dataframe", side_effect=persist), patch.object(
            datasets, "remove_dataset_file",
        ) as remove:
            client = TestClient(app)
            payload = {"dashboard_key": "general-business", "start_date": "2026-01-01", "end_date": "2026-01-31", "selections": [
                {"dataset_id": 1, "date_column": "date", "metric_columns": ["revenue"]},
                {"dataset_id": 2, "date_column": "date", "metric_columns": ["spend"]},
            ]}
            original = client.post("/datasets/join", json=payload)
            self.assertEqual(original.status_code, 200, original.text)
            original_id = original.json()["derived_dataset_id"]
            catalog = client.get(f"/datasets/{original_id}/dimensions")
            self.assertEqual(catalog.status_code, 200, catalog.text)
            self.assertEqual(catalog.json()["columns"], [])
            change = {"dashboard_key": payload["dashboard_key"], "source_dataset_id": 1,
                      "dimension_filter": {"column": "region", "values": ["East"]}}
            path = f"/datasets/{original_id}/join/filtered-copy"
            require_manager.side_effect = HTTPException(403, "Workspace data manager required.")
            self.assertEqual(client.post(path, json=change).status_code, 403)
            self.assertEqual(len(stored), 1)
            require_manager.side_effect = None
            self.assertEqual(client.post(path, json={**change, "source_dataset_id": 999}).status_code, 422)
            filtered = client.post(path, json=change)
            self.assertEqual(filtered.status_code, 200, filtered.text)
            filtered_id = filtered.json()["derived_dataset_id"]
            self.assertNotEqual(filtered_id, original_id)
            self.assertEqual(filtered.json()["rows"], [{"period": "2026-01-01", "Sales · revenue": 5, "Ads · spend": 20}])
            self.assertEqual(filtered.json()["end_date"], "2026-01-31")
            remove.assert_not_called()
            standalone_payload = {**payload, "dashboard_key": None, "dataset_name": "Sales and advertising"}
            require_manager.side_effect = HTTPException(403, "Workspace data manager required.")
            self.assertEqual(client.post("/datasets/join/save", json=standalone_payload).status_code, 403)
            require_manager.side_effect = None
            standalone = client.post("/datasets/join/save", json=standalone_payload)
            self.assertEqual(standalone.status_code, 200, standalone.text)
            standalone_id = standalone.json()["derived_dataset_id"]
            self.assertNotIn(standalone_id, [original_id, filtered_id])
            self.assertEqual(standalone.json()["period"], "daily")
            self.assertEqual(len(standalone.json()["rows"]), 2)
            with sessions() as db:
                self.assertEqual(json.loads(db.get(Dataset, standalone_id).source_config)["join_definition"]["join_period"], "daily")
            self.assertEqual(standalone.json()["derived_dataset"]["file_name"], "Sales and advertising.parquet")
            new_filter = [{**payload["selections"][0], "dimension_filter": change["dimension_filter"]}, payload["selections"][1]]
            new_join = client.post("/datasets/join/save", json={**standalone_payload, "selections": new_filter})
            self.assertEqual(new_join.status_code, 200, new_join.text)
            another_id = new_join.json()["derived_dataset_id"]
            self.assertNotIn(another_id, [original_id, filtered_id, standalone_id])
            self.assertEqual(new_join.json()["rows"], [{"period": "2026-01-01", "Sales · revenue": 5, "Ads · spend": 10}])
            with sessions() as db:
                self.assertEqual(db.query(DatasetJoinCache).count(), 1)
                self.assertEqual(json.loads(db.query(DatasetJoinCache).one().result)["derived_dataset_id"], filtered_id)
                self.assertEqual(db.get(Dataset, standalone_id).file_path, "join-3.parquet")
                config = json.loads(db.get(Dataset, another_id).source_config)
                self.assertTrue(config["standalone_join"])
                self.assertEqual(config["join_definition"]["selections"][0]["dimension_filter"], change["dimension_filter"])
            remove.assert_not_called()

            # Editing changes only the selected join, even if its settings
            # become identical to those of another saved dataset.
            edit_path = f"/datasets/{standalone_id}/join"
            edit_payload = {**standalone_payload, "dataset_name": "Revised sales", "selections": new_filter}
            require_manager.side_effect = HTTPException(403, "Workspace data manager required.")
            self.assertEqual(client.put(edit_path, json=edit_payload).status_code, 403)
            require_manager.side_effect = None
            self.assertEqual(client.put(f"/datasets/1/join", json=edit_payload).status_code, 422)
            with sessions() as db:
                before = db.get(Dataset, standalone_id)
                config = json.loads(before.source_config)
                config["selected_metric_columns"] = ["Ads · spend"]
                before.source_config = json.dumps(config)
                db.commit()
            bad = client.put(edit_path, json={**edit_payload, "start_date": "2030-01-01", "end_date": None})
            self.assertEqual(bad.status_code, 400, bad.text)
            remove.assert_not_called()
            edited = client.put(edit_path, json={**edit_payload, "aggregation": "monthly"})
            self.assertEqual(edited.status_code, 200, edited.text)
            self.assertEqual(edited.json()["derived_dataset_id"], standalone_id)
            self.assertEqual(edited.json()["derived_dataset"]["file_name"], "Revised sales.parquet")
            self.assertEqual(edited.json()["rows"], filtered.json()["rows"])
            self.assertEqual(edited.json()["period"], "monthly")
            remove.assert_called_once_with("join-3.parquet")
            with sessions() as db:
                self.assertEqual(db.query(Dataset).count(), 6)
                self.assertEqual(json.loads(db.get(Dataset, standalone_id).source_config)["selected_metric_columns"], ["Ads · spend"])
                self.assertEqual(db.get(Dataset, another_id).file_path, "join-4.parquet")

            # An editable legacy dashboard join must lose its cache reference,
            # otherwise an ordinary dashboard reload could undo the edit.
            legacy = client.put(f"/datasets/{filtered_id}/join", json={**standalone_payload, "dataset_name": "Edited legacy join"})
            self.assertEqual(legacy.status_code, 200, legacy.text)
            self.assertEqual(legacy.json()["derived_dataset_id"], filtered_id)
            self.assertIsNone(client.get(f"/datasets/join/cache?dataset_id={filtered_id}&dashboard=general-business").json())
            with sessions() as db:
                self.assertEqual(db.query(DatasetJoinCache).count(), 0)
                self.assertTrue(json.loads(db.get(Dataset, filtered_id).source_config)["standalone_join"])

            ordered = [{"dataset_id": 2, "key_columns": ["spend"], "metric_columns": ["date"]},
                       {"dataset_id": 1, "key_columns": ["revenue"], "metric_columns": ["region"]}]
            request = {"selections": ordered, "aggregation": "columns", "join_type": "left", "dataset_name": "By field"}
            saved = client.post("/datasets/join/save", json=request)
            self.assertEqual(saved.status_code, 200, saved.text)
            self.assertEqual(saved.json()["rows"][0]["Key · spend"], "10")
            self.assertIsNone(saved.json()["rows"][0]["Sales · region"])
            identity = saved.json()["derived_dataset_id"]
            with sessions() as db:
                definition = json.loads(db.get(Dataset, identity).source_config)["join_definition"]
            self.assertEqual(definition["join_type"], "left")
            self.assertEqual([item["dataset_id"] for item in definition["selections"]], [2, 1])
            self.assertEqual(definition["selections"][1]["key_columns"], ["revenue"])
            updated = client.put(f"/datasets/{identity}/join", json={**request, "join_type": "outer"})
            self.assertEqual(updated.status_code, 200, updated.text)
            self.assertEqual(updated.json()["derived_dataset_id"], identity)
            self.assertEqual(len(updated.json()["rows"]), 3)

        with sessions() as db:
            self.assertEqual(db.get(Dataset, original_id).file_path, "join-1.parquet")
            self.assertEqual(stored["join-1.parquet"]["Sales · revenue"].tolist(), [105])
            self.assertEqual(db.get(Dataset, filtered_id).file_path, "join-6.parquet")


if __name__ == "__main__":
    unittest.main()
