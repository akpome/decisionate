import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import pandas as pd
from fastapi import HTTPException, Request
from pydantic import ValidationError
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.db.models import Dataset, DatasetAnalysis
from app.infrastructure import ingestion_limits
from app.infrastructure.object_storage import ObjectStorage, ObjectStorageConfig
from app.modules.auth_context import AuthContext
from app.modules.datasets import router
from app.modules.datasets.schemas import DatasetMergeRequest
from app.modules.datasets.services.merges import build_merged_dataset
from app.modules.datasets.services.joins import infer_date_columns


def merge_request(**overrides):
    return DatasetMergeRequest.model_validate({
        "left": {"dataset_id": 1, "date_column": "day"},
        "right": {"dataset_id": 2, "date_column": "purchase_date", "date_order": "day_first"},
        "date_name": "Sold on",
        "columns": [
            {"left_column": "sales", "right_column": "total", "output_name": "Net sales"},
            {"left_column": "sku", "right_column": "code"},
        ],
        **overrides,
    })


def frames():
    return (
        pd.DataFrame({"day": ["2026-03-04T23:30:00-04:00", "03/04/2026", ""], "sales": [10, 10, 20],
                      "sku": ["007", "007", "099"], "channel": ["Web", "Online", None]}),
        pd.DataFrame({"purchase_date": ["04/03/2026", "31/03/2026"], "total": [10, 40],
                      "code": ["007", "010"], "sales_channel": ["Web", "Retail"]}),
    )


class MergeTests(unittest.TestCase):
    def test_dataset_name_accepts_labels_but_rejects_paths(self):
        self.assertEqual(merge_request(dataset_name="  Store and online sales  ").dataset_name, "Store and online sales")
        self.assertIsNone(merge_request(dataset_name=" ").dataset_name)
        for name in ("../sales", "folder\\sales", "sales\x00", "sales\n2026", "..", "x" * 121):
            with self.subTest(name=name), self.assertRaises(ValidationError):
                merge_request(dataset_name=name)

    def test_stack_duplicates_nonoverlapping_dates_and_source_names(self):
        merged, missing = build_merged_dataset(*frames(), "online.csv", "shop.parquet", merge_request())
        self.assertEqual(list(merged), ["Sold on", "Net sales", "sku", "source_dataset"])
        self.assertEqual(merged["Sold on"].fillna("").tolist(),
                         ["2026-03-04", "2026-03-04", "2026-03-04", "2026-03-31", ""])
        self.assertEqual(merged["Net sales"].tolist(), [10, 10, 10, 40, 20])
        self.assertEqual(merged["sku"].tolist(), ["007", "007", "007", "010", "099"])
        self.assertEqual(merged["source_dataset"].tolist(), ["online.csv", "online.csv", "shop.parquet", "shop.parquet", "online.csv"])
        self.assertEqual(missing, 1)

    def test_custom_dates_include_both_ends_exclude_blanks_and_validate_both_sources(self):
        for end, count in [("2026-03-04", 3), ("2026-03-31", 4)]:
            request = merge_request(start_date="2026-03-04", end_date=end)
            output, missing = build_merged_dataset(*frames(), "online.csv", "shop.csv", request)
            self.assertEqual((len(output), missing), (count, 0))
            self.assertEqual(output["Sold on"].iloc[-1], end)
            self.assertEqual(request.model_dump(mode="json")["end_date"], end)
        with self.assertRaisesRegex(ValueError, "online.csv has no records"):
            build_merged_dataset(*frames(), "online.csv", "shop.csv",
                                 merge_request(start_date="2026-03-05", end_date="2026-03-31"))
        for dates in ({"start_date": "2026-03-01"}, {"end_date": "2026-03-01"},
                      {"start_date": "2026-03-02", "end_date": "2026-03-01"}):
            with self.assertRaises(ValidationError):
                merge_request(**dates)

    def test_sorts_rows_across_sources_and_accepts_year_first_dates_on_either_side(self):
        left, right = frames()
        left["day"] = ["20261231", "2026/3/2", None]
        right["purchase_date"] = ["04/03/2026", "2026-1-15"]
        merged, _ = build_merged_dataset(left, right, "online.csv", "shop.csv", merge_request())
        self.assertEqual(merged["Sold on"].fillna("").tolist(),
                         ["2026-01-15", "2026-03-02", "2026-03-04", "2026-12-31", ""])
        self.assertIn("Sold on", infer_date_columns(merged))

    def test_mixed_pair_types_are_not_silently_cast_to_numbers(self):
        left, right = frames()
        right["code"] = [7, 10]
        merged, _ = build_merged_dataset(left, right, "online.csv", "shop.csv", merge_request())
        self.assertEqual(merged["sku"].tolist(), ["007", "007", "7", "10", "099"])

    def test_mapping_skus_keeps_other_paired_columns_as_is(self):
        left, right = frames()
        left["sku"] = ["WEB-07", "WEB-07", "BOOK-01"]
        right["code"] = ["SHOP-07", "BOOK-01"]
        left["product"] = ["Tumbler", "Tumbler", "Books"]
        right["item"] = ["Glass cup", "Book"]
        merged, _ = build_merged_dataset(left, right, "online.csv", "shop.csv", merge_request(columns=[
            {"left_column": "sku", "right_column": "code", "value_mappings": [
                {"left_value": "WEB-07", "right_value": "SHOP-07", "output_value": "CUP-07"},
            ]},
            {"left_column": "product", "right_column": "item"},
        ]))
        self.assertEqual(merged["sku"].tolist(), ["CUP-07", "CUP-07", "CUP-07", "BOOK-01", "BOOK-01"])
        self.assertEqual(merged["product"].tolist(), ["Tumbler", "Tumbler", "Glass cup", "Book", "Books"])

    def test_mapping_uses_existing_target_values_without_changing_target_rows(self):
        pair = {"left_column": "channel", "right_column": "sales_channel", "output_name": "Channel"}
        left, right = frames()
        right["sales_channel"] = ["Online Store", "Retail"]
        mappings = [
            {"side": "left", "source_value": "Web", "output_value": "Retail"},
            {"side": "left", "source_value": "Online", "output_value": "Online Store"},
            {"side": "left", "source_value": None, "output_value": "Retail"},
        ]
        merged, _ = build_merged_dataset(left, right, "online.csv", "shop.csv",
                                        merge_request(columns=[{**pair, "value_mappings": mappings}]))
        self.assertEqual(merged["Channel"].tolist(), ["Retail", "Online Store", "Online Store", "Retail", "Retail"])
        with self.assertRaises(ValidationError):
            merge_request(columns=[{**pair, "value_mappings": [mappings[0], mappings[0]]}])
        with self.assertRaisesRegex(ValidationError, "one mapping direction"):
            merge_request(columns=[{**pair, "value_mappings": [mappings[0], {**mappings[1], "side": "right"}]}])
        with self.assertRaisesRegex(ValueError, "no longer present"):
            build_merged_dataset(*frames(), "online.csv", "shop.csv", merge_request(columns=[{
                **pair, "value_mappings": [{**mappings[0], "source_value": "missing value"}],
            }]))
        with self.assertRaisesRegex(ValueError, "exists in the other dataset"):
            build_merged_dataset(*frames(), "online.csv", "shop.csv", merge_request(columns=[{
                **pair, "value_mappings": [{**mappings[0], "output_value": "not a target value"}],
            }]))

    def test_equivalent_product_labels_both_use_the_shared_name(self):
        left, right = frames()
        left["product"] = ["Tumbler", "Bottle", "Books"]
        right = pd.concat([right, right.tail(1)], ignore_index=True)
        right["item"] = ["Glass cup", "Bottle", "Books"]
        pair = {"left_column": "product", "right_column": "item"}
        rule = {"left_value": "Tumbler", "right_value": "Glass cup", "output_value": "Cup"}
        merged, _ = build_merged_dataset(left, right, "online.csv", "shop.csv",
                                        merge_request(columns=[{**pair, "value_mappings": [rule]}]))
        self.assertEqual(merged["product"].tolist(), ["Cup", "Bottle", "Cup", "Bottle", "Books", "Books"])
        self.assertEqual(merged.loc[merged["product"] == "Cup", "source_dataset"].tolist(), ["online.csv", "shop.csv"])
        self.assertEqual(left["product"].tolist(), ["Tumbler", "Bottle", "Books"])
        self.assertEqual(right["item"].tolist(), ["Glass cup", "Bottle", "Books"])
        for blocked_rule in (
            {**rule, "left_value": "Bottle"}, {**rule, "right_value": "Books"},
            {"side": "left", "source_value": "Bottle", "output_value": "Glass cup"},
        ):
            with self.subTest(blocked_rule=blocked_rule), self.assertRaisesRegex(ValueError, "kept unchanged"):
                build_merged_dataset(left, right, "online.csv", "shop.csv",
                                     merge_request(columns=[{**pair, "value_mappings": [blocked_rule]}]))
        with self.assertRaisesRegex(ValidationError, "the same shared value"):
            merge_request(columns=[{**pair, "value_mappings": [rule, {
                **rule, "right_value": "Bottle", "output_value": "Dishware",
            }]}])
        with self.assertRaisesRegex(ValidationError, "shared value"):
            merge_request(columns=[{**pair, "value_mappings": [{**rule, "output_value": "  "}]}])
        with self.assertRaisesRegex(ValueError, "no longer present"):
            build_merged_dataset(left, right, "online.csv", "shop.csv", merge_request(columns=[{
                **pair, "value_mappings": [{**rule, "right_value": "missing"}],
            }]))

    def test_refuses_invalid_dates_missing_columns_and_reserved_or_duplicate_names(self):
        left, right = frames()
        for change, message in [
            ({"date_name": "SOURCE_DATASET"}, "reserved"),
            ({"date_name": "net sales"}, "different name"),
            ({"columns": [{"left_column": "missing", "right_column": "code"}]}, "missing"),
            ({"columns": [{"left_column": "day", "right_column": "code"}]}, "only once"),
        ]:
            with self.subTest(change=change), self.assertRaisesRegex(ValueError, message):
                build_merged_dataset(left, right, "online.csv", "shop.csv", merge_request(**change))
        right.loc[1, "purchase_date"] = "30/02/2026"
        with self.assertRaisesRegex(ValueError, "shop.csv has 1 unreadable"):
            build_merged_dataset(left, right, "online.csv", "shop.csv", merge_request())
        with self.assertRaises(ValidationError):
            merge_request(right={"dataset_id": 1, "date_column": "day"})

    def test_applies_output_limits_before_processing_rows(self):
        with patch.object(ingestion_limits, "MAX_DATASET_ROWS", 4):
            with self.assertRaisesRegex(ingestion_limits.IngestionLimitExceeded, "Reduce the data"):
                build_merged_dataset(*frames(), "online.csv", "shop.csv", merge_request())


class MergeRouteTests(unittest.TestCase):
    def setUp(self):
        tmp = self.enterContext(TemporaryDirectory())
        self.root = Path(tmp)
        engine = create_engine("sqlite://")
        self.addCleanup(engine.dispose)
        Base.metadata.create_all(engine)
        self.session = sessionmaker(bind=engine)
        self.enterContext(patch.object(router, "SessionLocal", self.session))
        self.enterContext(patch.dict("os.environ", {"DATASET_UPLOAD_DIR": tmp}))
        storage = ObjectStorage(ObjectStorageConfig("local", tmp, "", "", "", "", ""))
        self.enterContext(patch.object(router, "get_object_storage", return_value=storage))
        self.request = Request({"type": "http", "headers": []})
        self.request.state._decisionate_auth_context = AuthContext("owner", "owner", "owner")
        self.paths = []
        with self.session() as db:
            for id, (name, frame) in enumerate(zip(("online.parquet", "store.parquet"), frames()), 1):
                path = self.root / name
                self.paths.append(path)
                frame.to_parquet(path)
                db.add(Dataset(id=id, user_id="owner", workspace_id=None if id == 1 else "owner",
                               file_name=name, file_path=str(path), source_type="parquet",
                               row_count=len(frame), column_count=len(frame.columns)))
            db.commit()

    def test_persist_list_and_cascade_delete_merged_copies_when_a_legacy_source_is_deleted(self):
        response = router.save_merged_dataset(self.request, merge_request())
        self.assertEqual((response["row_count"], response["column_count"], response["missing_date_rows"]), (5, 4, 1))
        with self.session() as db:
            saved = db.get(Dataset, response["id"])
            self.assertEqual(router.build_dataset_summary_response(saved)["source_label"], "Merged dataset")
            self.assertEqual(json.loads(saved.source_config)["derived_from_dataset_ids"], [1, 2])
            self.assertEqual(json.loads(saved.source_config)["merge_missing_date_rows"], 1)
            self.assertEqual(router.cleanup_orphaned_derived_datasets(db, [saved]), ([saved], []))
            self.assertEqual(pd.read_parquet(saved.file_path)["Net sales"].tolist(), [10, 10, 10, 40, 20])
            saved_path = Path(saved.file_path)
        self.assertTrue(all(path.is_file() for path in self.paths))
        copied = router.save_merged_dataset(self.request, merge_request(
            left={"dataset_id": response["id"], "date_column": "Sold on"},
            columns=[{"left_column": "Net sales", "right_column": "total"}],
        ))
        router.delete_dataset(self.request, 1)
        with self.session() as db:
            self.assertIsNone(db.get(Dataset, response["id"]))
            self.assertIsNone(db.get(Dataset, copied["id"]))
            self.assertIsNotNone(db.get(Dataset, 2))
        self.assertFalse(saved_path.exists())

    def test_named_merges_keep_separate_storage_and_the_name_appears_in_datasets(self):
        first = router.save_merged_dataset(self.request, merge_request(dataset_name="Store and online sales"))
        second = router.save_merged_dataset(self.request, merge_request(dataset_name="Store and online sales.parquet"))
        self.assertEqual(first["file_name"], "Store and online sales.parquet")
        self.assertEqual(second["file_name"], first["file_name"])
        with self.session() as db:
            saved, copy = (db.get(Dataset, result["id"]) for result in (first, second))
            self.assertNotEqual(saved.file_path, copy.file_path)
            self.assertEqual(router.build_dataset_summary_response(saved)["file_name"], first["file_name"])
            self.assertEqual(json.loads(saved.source_config)["merge_definition"]["dataset_name"], "Store and online sales")
            self.assertEqual(router.load_dataframe_from_dataset(saved, apply_metric_selection=False)["Net sales"].sum(), 90)

    def test_edit_replaces_data_and_settings_without_replacing_the_dataset(self):
        result = router.save_merged_dataset(self.request, merge_request(dataset_name="Store and online sales"))
        dataset_id = result["id"]
        with self.session() as db:
            dataset = db.get(Dataset, dataset_id)
            old_path, created_at = Path(dataset.file_path), dataset.created_at
            dataset.share_token = "existing-share-token"
            config = json.loads(dataset.source_config)
            config["selected_metric_columns"] = ["Net sales"]
            dataset.source_config = json.dumps(config)
            db.add(DatasetAnalysis(dataset_id=dataset_id, user_id="owner", workspace_id="owner", status="complete"))
            db.commit()

        updated = router.update_merged_dataset(self.request, dataset_id, merge_request(
            dataset_name="Revised store sales", date_name="Sale date",
            columns=[{"left_column": "sales", "right_column": "total", "output_name": "Net sales"}],
        ))
        self.assertEqual((updated["id"], updated["file_name"], updated["column_count"]), (dataset_id, "Revised store sales.parquet", 3))
        with self.session() as db:
            self.assertEqual(db.query(Dataset).count(), 3)
            dataset = db.get(Dataset, dataset_id)
            self.assertEqual((dataset.created_at, dataset.share_token), (created_at, "existing-share-token"))
            config = json.loads(dataset.source_config)
            self.assertEqual(config["selected_metric_columns"], ["Net sales"])
            self.assertEqual(config["merge_definition"]["date_name"], "Sale date")
            self.assertIn("Sale date", list(pd.read_parquet(dataset.file_path)))
            self.assertIsNone(router.get_dataset_analysis_record(db, dataset_id))
        self.assertFalse(old_path.exists())
        self.assertTrue(all(path.exists() for path in self.paths))

    def test_failed_edit_leaves_previous_result_readable(self):
        result = router.save_merged_dataset(self.request, merge_request())
        with self.session() as db:
            old_path = Path(db.get(Dataset, result["id"]).file_path)
        before = set(self.root.rglob("*.parquet"))
        session = self.session()
        with patch.object(router, "SessionLocal", return_value=session), patch.object(session, "commit", side_effect=OSError("failed")):
            with self.assertRaises(HTTPException) as error:
                router.update_merged_dataset(self.request, result["id"], merge_request(dataset_name="Should not be saved"))
        self.assertEqual(error.exception.status_code, 503)
        self.assertEqual(set(self.root.rglob("*.parquet")), before)
        self.assertEqual(len(pd.read_parquet(old_path)), 5)
        with self.session() as db:
            self.assertEqual(db.get(Dataset, result["id"]).file_name, result["file_name"])

    def test_edits_reject_other_targets_and_circular_sources_before_opening_files(self):
        source = router.save_merged_dataset(self.request, merge_request())
        child = router.save_merged_dataset(self.request, merge_request(
            left={"dataset_id": source["id"], "date_column": "Sold on"},
            columns=[{"left_column": "Net sales", "right_column": "total"}],
        ))
        for auth, target, left_id, expected in (
            (AuthContext("owner", "owner"), 1, 1, 422),
            (AuthContext("owner", "other"), source["id"], 1, 403),
            (AuthContext("owner", "owner", "read_only"), source["id"], 1, 403),
            (AuthContext("owner", "owner"), source["id"], source["id"], 422),
            (AuthContext("owner", "owner"), source["id"], child["id"], 422),
        ):
            with self.subTest(target=target, left_id=left_id, auth=auth), patch.object(router, "load_dataframe_from_dataset") as load:
                self.request.state._decisionate_auth_context = auth
                with self.assertRaises(HTTPException) as error:
                    router.update_merged_dataset(self.request, target, merge_request(left={"dataset_id": left_id, "date_column": "day"}))
                self.assertEqual(error.exception.status_code, expected)
                load.assert_not_called()

    def test_only_dimension_pairs_accept_mappings_and_rules_are_saved_with_the_new_dataset(self):
        metadata = router.get_dataset_join_metadata(self.request, [1, 2], include_dimensions=True)["datasets"]
        self.assertIn("channel", metadata[0]["dimension_columns"])
        self.assertIn("sales_channel", metadata[1]["dimension_columns"])
        self.assertNotIn("sales", metadata[0]["dimension_columns"])
        mappings = [{"left_value": "Online", "right_value": "Retail", "output_value": "Digital"}]
        with self.assertRaises(HTTPException) as error:
            router.save_merged_dataset(self.request, merge_request(columns=[{
                "left_column": "sales", "right_column": "total", "value_mappings": mappings,
            }]))
        self.assertEqual(error.exception.status_code, 422)
        saved = router.save_merged_dataset(self.request, merge_request(columns=[{
            "left_column": "channel", "right_column": "sales_channel", "value_dictionary": mappings,
        }]))
        with self.session() as db:
            result = db.get(Dataset, saved["id"])
            frame = pd.read_parquet(result.file_path)
            self.assertEqual(frame["channel"].fillna("").tolist(), ["Web", "Digital", "Web", "Digital", ""])
            self.assertEqual(frame["Sold on"].dropna().tolist(), ["2026-03-04", "2026-03-04", "2026-03-04", "2026-03-31"])
            self.assertEqual(json.loads(result.source_config)["merge_definition"]["columns"][0]["value_mappings"], mappings)

    def test_mapping_candidates_exclude_shared_values_before_search_and_paging(self):
        common = [f"Common {index:03}" for index in range(120)]
        exclusive = [f"Left {index:03}" for index in range(102)]
        pd.DataFrame({"channel": [*common, *exclusive, None]}).to_parquet(self.paths[0])
        pd.DataFrame({"sales_channel": [*common, "Retail", None]}).to_parquet(self.paths[1])

        def options(dataset_id, column, paired_id=None, paired_column=None, *, search="", offset=0):
            return router.dataset_dimensions(self.request, dataset_id, column=column, search=search, offset=offset,
                                             group_metric=None, paired_dataset_id=paired_id, paired_column=paired_column)

        first = options(1, "channel", 2, "sales_channel")
        self.assertEqual(first["values"], exclusive[:100])
        self.assertEqual(first["next_offset"], 100)
        second = options(1, "channel", 2, "sales_channel", offset=100)
        self.assertEqual(second["values"], exclusive[100:])
        self.assertIsNone(second["next_offset"])
        self.assertEqual(options(2, "sales_channel", 1, "channel")["values"], ["Retail"])
        self.assertEqual(options(1, "channel", 2, "sales_channel", search="common")["values"], [])
        self.assertIn("Common 000", options(1, "channel")["values"])

    def test_paired_dimension_reads_authorize_both_sources_before_loading(self):
        with self.session() as db:
            db.get(Dataset, 2).workspace_id = "other"
            db.commit()
        with patch.object(router, "load_dataframe_from_dataset") as load:
            with self.assertRaises(HTTPException) as error:
                router.dataset_dimensions(self.request, 1, column="channel", search="", offset=0, group_metric=None,
                                          paired_dataset_id=2, paired_column="sales_channel")
            self.assertEqual(error.exception.status_code, 403)
            load.assert_not_called()

    def test_denies_read_only_and_foreign_sources_without_reading_files(self):
        with patch.object(router, "load_dataframe_from_dataset") as load:
            for auth in (AuthContext("owner", "owner", "read_only"), AuthContext("owner", "another", "owner")):
                self.request.state._decisionate_auth_context = auth
                with self.assertRaises(HTTPException) as error:
                    router.save_merged_dataset(self.request, merge_request())
                self.assertEqual(error.exception.status_code, 403)
            load.assert_not_called()
