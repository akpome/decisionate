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
from app.db.models import Dataset
from app.infrastructure import ingestion_limits
from app.infrastructure.object_storage import ObjectStorage, ObjectStorageConfig
from app.modules.auth_context import AuthContext
from app.modules.datasets import router
from app.modules.datasets.schemas import DatasetMergeRequest
from app.modules.datasets.services.merges import build_merged_dataset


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
        pd.DataFrame({"day": ["2026-03-04T23:30:00-04:00", "03/04/2026", ""], "sales": [10, 10, 20], "sku": ["007", "007", "099"]}),
        pd.DataFrame({"purchase_date": ["04/03/2026", "31/03/2026"], "total": [10, 40], "code": ["007", "010"]}),
    )


class MergeTests(unittest.TestCase):
    def test_stack_duplicates_nonoverlapping_dates_and_source_names(self):
        merged, missing = build_merged_dataset(*frames(), "online.csv", "shop.parquet", merge_request())
        self.assertEqual(list(merged), ["Sold on", "Net sales", "sku", "source_dataset"])
        self.assertEqual(merged["Sold on"].dt.strftime("%Y-%m-%d").fillna("").tolist(),
                         ["2026-03-04", "2026-03-04", "", "2026-03-04", "2026-03-31"])
        self.assertEqual(merged["Net sales"].tolist(), [10, 10, 20, 10, 40])
        self.assertEqual(merged["sku"].tolist(), ["007", "007", "099", "007", "010"])
        self.assertEqual(merged["source_dataset"].tolist(), ["online.csv"] * 3 + ["shop.parquet"] * 2)
        self.assertEqual(missing, 1)

    def test_mixed_pair_types_are_not_silently_cast_to_numbers(self):
        left, right = frames()
        right["code"] = [7, 10]
        merged, _ = build_merged_dataset(left, right, "online.csv", "shop.csv", merge_request())
        self.assertEqual(merged["sku"].tolist(), ["007", "007", "099", "7", "10"])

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
            self.assertEqual(router.cleanup_orphaned_derived_datasets(db, [saved]), ([saved], []))
            self.assertEqual(pd.read_parquet(saved.file_path)["Net sales"].tolist(), [10, 10, 20, 10, 40])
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

    def test_denies_read_only_and_foreign_sources_without_reading_files(self):
        with patch.object(router, "load_dataframe_from_dataset") as load:
            for auth in (AuthContext("owner", "owner", "read_only"), AuthContext("owner", "another", "owner")):
                self.request.state._decisionate_auth_context = auth
                with self.assertRaises(HTTPException) as error:
                    router.save_merged_dataset(self.request, merge_request())
                self.assertEqual(error.exception.status_code, 403)
            load.assert_not_called()
