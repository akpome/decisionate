import json
import unittest
from datetime import date
from types import SimpleNamespace
from unittest.mock import patch

import pandas as pd
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker

from app.db.models import Dataset, DatasetAnalysis, CanonicalEntity, EntityIdentity
from app.modules.datasets import router
from app.modules.datasets.schemas import DatasetMetricSelectionUpdate, EntityMatchingRequest, EntityMatchingPreviewResponse
from app.modules.datasets.services.dataset_loader import load_dataframe_from_dataset
from app.modules.datasets.services.entity_history import LINKED_COLUMNS, LINEAGE_COLUMNS
from tests import test_entity_history as fixtures


class EntityMatchingWorkflowTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine("sqlite:///:memory:")
        for model in (Dataset, DatasetAnalysis, CanonicalEntity, EntityIdentity):
            model.__table__.create(self.engine)
        self.Session = sessionmaker(bind=self.engine)
        self.addCleanup(self.engine.dispose)
        self.frames = {item.id: frame for item, frame in fixtures.EntityHistoryTests().frames()}
        with self.Session() as db:
            db.add_all([Dataset(id=i, user_id="owner", workspace_id="owner", source_type="csv", source_config="{}",
                                file_name=f"source-{i}.csv", file_path=f"original-{i}", row_count=len(frame), column_count=len(frame.columns))
                        for i, frame in self.frames.items()])
            db.add(Dataset(id=3, user_id="owner", workspace_id="owner", source_type="entity_matching",
                           source_config=json.dumps({"entity_type": "customer", "derived_from_dataset_ids": [1, 2]}),
                           file_name="unified-customers.parquet", file_path="legacy", row_count=1, column_count=2))
            db.commit()
        self.outputs = []

        def persist(frame, workspace, kind):
            self.outputs.append(frame.copy())
            return f"linked-{len(self.outputs)}", "local", f"linked-{len(self.outputs)}"

        for target, replacement in (("SessionLocal", self.Session), ("get_user_id", lambda request: "owner"),
                                    ("get_workspace_id", lambda request, user: "owner"),
                                    ("require_workspace_data_manager", lambda request: None),
                                    ("load_dataframe_from_dataset", lambda dataset, **kwargs: self.frames[dataset.id]),
                                    ("persist_entity_matching_dataframe", persist), ("remove_dataset_file", lambda path: None)):
            patcher = patch.object(router, target, replacement)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.payload = EntityMatchingRequest(dataset_ids=[1, 2], entity_type="customer",
                                            key_columns={"1": ["email"], "2": ["email"]},
                                            metric_columns={"1": ["revenue"], "2": ["revenue"]}, date_columns={"1": "date", "2": "date"})

    def save(self, **changes):
        return router.run_entity_matching(SimpleNamespace(), self.payload.model_copy(update=changes))

    def test_metadata_defaults_dates_and_preview_does_not_write(self):
        metadata = router.get_entity_matching_metadata(SimpleNamespace(), [1, 2], "customer")
        self.assertEqual(metadata["datasets"][0]["default_date_column"], "date")
        self.assertEqual(metadata["datasets"][0]["date_ranges"]["date"], {"start": "2025-01-01", "end": "2025-01-03"})
        preview = router.preview_entity_matching(SimpleNamespace(), self.payload)
        self.assertEqual(EntityMatchingPreviewResponse(**preview).matched_row_count, 4)
        with self.Session() as db:
            self.assertEqual(db.query(Dataset).count(), 3)
            self.assertEqual(db.query(CanonicalEntity).count(), 0)

    def test_matching_range_filters_totals_and_preserves_original_row_positions_on_edit(self):
        self.frames[1] = pd.DataFrame({
            "sku": ["old", "lamp", "chair", "undated"], "quantity": [500, 5, 3, 100],
            "date": ["2025-01-01", "2025-01-02T23:59:00Z", "2025-01-03", None],
        })
        self.frames[2] = pd.DataFrame({
            "sku": ["old", "lamp", "chair"], "units_sold": [500, 2, 4],
            "date": ["2025-01-01", "2025-01-02", "2025-01-03"],
        })
        originals = {id: frame.copy(deep=True) for id, frame in self.frames.items()}
        payload = EntityMatchingRequest(
            dataset_ids=[1, 2], entity_type="product",
            key_columns={"1": ["sku"], "2": ["sku"]},
            date_columns={"1": "date", "2": "date"}, start_date="2025-01-02", end_date="2025-01-02",
            metric_columns={"1": ["quantity"], "2": ["units_sold"]},
            metric_totals=[{"name": "Units sold", "columns": {"1": "quantity", "2": "units_sold"}}],
            confirm_distinct_records=True,
        )
        preview = router.preview_entity_matching(SimpleNamespace(), payload)
        self.assertEqual(preview["matched_row_count"], 2)
        result = router.run_entity_matching(SimpleNamespace(), payload)
        self.assertEqual(result["source_row_count"], 2)
        self.assertEqual(result["unified_dataset_row_count"], 2)
        self.assertEqual(result["entity_totals"]["rows"][0]["values"], [7.0])
        self.assertEqual(self.outputs[-1]["source_row"].tolist(), ["2", "2"])
        self.assertEqual(self.outputs[-1]["record_date"].tolist(), ["2025-01-02", "2025-01-02"])
        self.assertTrue(any("without valid dates" in warning for warning in result["warnings"]))
        with self.Session() as db:
            saved = json.loads(db.get(Dataset, result["unified_dataset_id"]).source_config)["entity_matching_definition"]
            self.assertEqual((saved["start_date"], saved["end_date"]), ("2025-01-02", "2025-01-02"))
            self.assertEqual({row.source_row_key for row in db.query(EntityIdentity).all()}, {"1"})
        updated = router.update_entity_matching_dataset(SimpleNamespace(), result["unified_dataset_id"],
            payload.model_copy(update={"end_date": date(2025, 1, 3)}))
        self.assertEqual(updated["unified_dataset_id"], result["unified_dataset_id"])
        self.assertEqual(updated["unified_dataset_row_count"], 4)
        self.assertEqual({row["name"]: row["values"] for row in updated["entity_totals"]["rows"]}, {"lamp": [7.0], "chair": [7.0]})
        restored = router.update_entity_matching_dataset(SimpleNamespace(), result["unified_dataset_id"],
            payload.model_copy(update={"start_date": None, "end_date": None}))
        self.assertEqual(restored["unified_dataset_row_count"], 7)
        for id, original in originals.items():
            pd.testing.assert_frame_equal(self.frames[id], original)

    def test_out_of_range_match_does_not_replace_existing_data(self):
        existing = self.save()
        for endpoint in (router.preview_entity_matching, router.run_entity_matching):
            with self.assertRaisesRegex(HTTPException, "no records in the selected dates"):
                endpoint(SimpleNamespace(), self.payload.model_copy(update={"start_date": date(2026, 1, 1)}))
        self.assertEqual(len(self.outputs), 1)
        with self.Session() as db:
            self.assertEqual(db.get(Dataset, existing["unified_dataset_id"]).row_count, 5)
        with self.assertRaises(ValidationError):
            EntityMatchingRequest(dataset_ids=[1, 2], entity_type="customer", start_date="2025-02-01", end_date="2025-01-01")

    def test_date_filter_invalidates_weak_review_for_different_source_rows(self):
        for id in (1, 2):
            self.frames[id] = pd.DataFrame({"name": ["Sam", "Sam"], "date": ["2025-01-01", "2025-01-02"]})
        changes = dict(key_columns={"1": ["name"], "2": ["name"]}, metric_columns={"1": [], "2": []}, review_uncertain_matches=True)
        first = self.save(**changes, end_date=date(2025, 1, 1))
        approved = first["review_groups"][0]["review_key"]
        second = self.save(**changes, start_date=date(2025, 1, 2), approved_match_keys=[approved], reviewed_match_keys=[approved])
        self.assertTrue(second["review_required"])
        self.assertNotEqual(second["review_groups"][0]["review_key"], approved)
        self.assertEqual([source["row"] for source in second["review_groups"][0]["sources"]], [2, 2])
        self.assertEqual(self.outputs, [])

    def test_save_only_pauses_for_reviewable_uncertain_identities(self):
        self.frames[1] = pd.DataFrame({"name": ["Sam"], "date": ["2025-01-01"]})
        self.frames[2] = pd.DataFrame({"name": ["Sam"], "date": ["2025-01-02"]})
        changes = {"key_columns": {"1": ["name"], "2": ["name"]}, "metric_columns": {"1": [], "2": []},
                   "review_uncertain_matches": True}
        review = self.save(**changes)
        self.assertTrue(review["review_required"])
        self.assertEqual(len(self.outputs), 0)
        with self.Session() as db:
            self.assertEqual(db.query(Dataset).count(), 3)
            self.assertEqual(db.query(CanonicalEntity).count(), 0)
        original_key = review["review_groups"][0]["review_key"]

        # A changed source must not reuse a review or approval from old rows.
        for frame in self.frames.values():
            frame["name"] = "Alex"
        changed = self.save(**changes, reviewed_match_keys=[original_key], approved_match_keys=[original_key])
        self.assertTrue(changed["review_required"])
        key = changed["review_groups"][0]["review_key"]
        self.assertNotEqual(key, original_key)
        self.assertEqual(len(self.outputs), 0)

        separate = self.save(**changes, reviewed_match_keys=[key])
        self.assertEqual(separate["matched_row_count"], 0)
        self.assertEqual(separate["unified_dataset_row_count"], 2)
        approved = self.save(**changes, reviewed_match_keys=[key], approved_match_keys=[key])
        self.assertEqual(approved["unified_dataset_id"], separate["unified_dataset_id"])
        self.assertEqual(approved["matched_row_count"], 2)

    def test_exact_identities_save_without_a_preview_or_review(self):
        saved = self.save(review_uncertain_matches=True)
        self.assertNotIn("review_required", saved)
        self.assertEqual(saved["matched_row_count"], 4)
        self.assertEqual(len(self.outputs), 1)

    def test_metadata_does_not_offer_text_fields_as_default_metrics(self):
        self.frames[1] = pd.DataFrame({"email": ["alice@example.net", "bob@example.net"], "location": ["West", "East"]})
        metadata = router.get_entity_matching_metadata(SimpleNamespace(), [1], "customer")["datasets"][0]
        self.assertIn("location", metadata["metric_columns"])
        self.assertEqual(metadata["default_metric_columns"], [])

    def test_customer_match_keeps_source_records_without_metrics_or_totals(self):
        result = self.save(metric_columns={"1": [], "2": []})
        self.assertEqual(result["unified_dataset_row_count"], 5)
        self.assertEqual(result["summary"], [])
        self.assertEqual(list(self.outputs[0].columns), [*LINKED_COLUMNS, *LINEAGE_COLUMNS])
        self.assertEqual(self.outputs[0]["identity"].dropna().tolist(), ["a@b.com", "A@b.com", "a@b.com", "A@b.com"])

    def test_preview_and_save_require_one_identity_column_per_source(self):
        self.frames[1]["customer_name"] = "Sample customer"
        for endpoint in (router.preview_entity_matching, router.run_entity_matching):
            for columns in (["email", "customer_name"], [], ["missing"]):
                with self.subTest(endpoint=endpoint.__name__, columns=columns), self.assertRaises(HTTPException) as error:
                    endpoint(SimpleNamespace(), self.payload.model_copy(update={"key_columns": {"1": columns, "2": ["email"]}}))
                self.assertEqual(error.exception.status_code, 400)
                self.assertRegex(error.exception.detail, r"Choose one (valid )?identity column for source-1\.csv")
            with self.assertRaises(HTTPException) as error:
                endpoint(SimpleNamespace(), self.payload.model_copy(update={"key_columns": {"2": ["email"]}}))
            self.assertIn("Choose one valid identity column for source-1.csv", error.exception.detail)
        self.assertEqual(self.outputs, [])
        preview = router.preview_entity_matching(SimpleNamespace(), self.payload)
        self.assertEqual(preview["datasets"][0]["key_columns"], ["email"])

    def test_save_and_rebuild_preserve_sources_legacy_and_reuse_current_output(self):
        first = self.save()
        second = self.save()
        self.assertEqual(first["unified_dataset_id"], second["unified_dataset_id"])
        self.assertEqual(first["unified_dataset_row_count"], 5)
        self.assertEqual(len(first["summary"]), 1)
        self.assertEqual(second["summary"], first["summary"])
        with self.Session() as db:
            self.assertEqual(db.query(Dataset).count(), 4)
            self.assertEqual(db.get(Dataset, 3).file_path, "legacy")
            self.assertEqual(db.get(Dataset, 1).file_path, "original-1")
            self.assertEqual(db.get(Dataset, 1).source_config, "{}")
            self.assertEqual(db.query(EntityIdentity).count(), 4)
            self.assertEqual(db.query(CanonicalEntity).count(), 1)
            config = json.loads(db.get(Dataset, first["unified_dataset_id"]).source_config)
            self.assertEqual(config["entity_history"]["version"], 2)

    def test_edit_named_match_updates_exact_dataset_even_if_sources_change(self):
        first = self.save(dataset_name="Matched customers")
        second = self.save(dataset_name="Another match", replace_existing=False)
        selected = first["unified_dataset_id"]
        with self.Session() as db:
            original = db.get(Dataset, selected)
            self.assertEqual(original.file_name, "Matched customers.parquet")
            db.add(Dataset(id=20, user_id="owner", workspace_id="owner", source_type="csv",
                           source_config="{}", file_name="third.csv", file_path="third", row_count=2, column_count=3))
            db.add(DatasetAnalysis(dataset_id=selected, user_id="owner", workspace_id="owner", status="complete"))
            db.commit()
        self.frames[20] = self.frames[2].copy()
        edited = self.payload.model_copy(update={
            "dataset_ids": [1, 20], "dataset_name": "Renamed customers.parquet",
            "key_columns": {"1": ["email"], "20": ["email"]},
            "date_columns": {"1": "date", "20": "date"}, "metric_columns": {"1": [], "20": []},
        })
        result = router.update_entity_matching_dataset(SimpleNamespace(), selected, edited)
        self.assertEqual(result["unified_dataset_id"], selected)
        self.assertEqual(result["unified_dataset_name"], "Renamed customers.parquet")
        with self.Session() as db:
            self.assertEqual(db.query(Dataset).count(), 6)
            self.assertEqual(db.get(Dataset, second["unified_dataset_id"]).file_name, "Another match.parquet")
            definition = json.loads(db.get(Dataset, selected).source_config)["entity_matching_definition"]
            self.assertEqual(definition["dataset_ids"], [1, 20])
            self.assertEqual(definition["key_columns"], {"1": ["email"], "20": ["email"]})
            self.assertEqual(definition["dataset_name"], result["unified_dataset_name"])
            self.assertEqual(db.query(DatasetAnalysis).count(), 0)

    def test_edit_checks_target_access_and_type_before_reading_sources(self):
        first = self.save()
        with self.Session() as db:
            db.get(Dataset, first["unified_dataset_id"]).workspace_id = "other"
            db.commit()
        for target, status in ((first["unified_dataset_id"], 403), (1, 422), (999, 404)):
            with patch.object(router, "load_dataframe_from_dataset", side_effect=AssertionError("Must not read source")):
                with self.assertRaises(HTTPException) as error:
                    router.update_entity_matching_dataset(SimpleNamespace(), target, self.payload)
            self.assertEqual(error.exception.status_code, status)

    def test_edit_cannot_choose_a_descendant_as_input(self):
        first = self.save()
        with self.Session() as db:
            db.add(Dataset(id=20, user_id="owner", workspace_id="owner", source_type="merged",
                source_config=json.dumps({"derived_from_dataset_ids": [first["unified_dataset_id"], 2]}),
                file_name="dependent.parquet", file_path="dependent", row_count=2, column_count=3))
            db.commit()
        self.frames[20] = self.frames[2].copy()
        with self.assertRaisesRegex(HTTPException, "derived from it"):
            router.update_entity_matching_dataset(SimpleNamespace(), first["unified_dataset_id"],
                self.payload.model_copy(update={"dataset_ids": [1, 20]}))
        self.assertEqual(len(self.outputs), 1)

    def test_multiple_totals_reopen_as_distinct_measures_without_changing_source_rows(self):
        self.frames[1] = pd.DataFrame({"sku": ["lamp", "table", "pen", "bowl"], "quantity": [5, 1, 0, 4],
                                      "net_sales": [100, 20, 0, 50], "currency": "CAD"})
        self.frames[2] = pd.DataFrame({"sku": ["lamp", "table", "pen"], "units_sold": [3, None, 0],
                                      "net_sales": [60, 40, 0], "currency": "CAD"})
        payload = EntityMatchingRequest(
            dataset_ids=[1, 2], entity_type="product", metric_columns={"1": ["quantity", "net_sales"], "2": ["units_sold", "net_sales"]},
            metric_totals=[{"name": "Units sold", "columns": {"1": "quantity", "2": "units_sold"}},
                           {"name": "Net sales", "columns": {"1": "net_sales", "2": "net_sales"}}],
            confirm_distinct_records=True,
        )
        preview = router.preview_entity_matching(SimpleNamespace(), payload)
        self.assertTrue(EntityMatchingPreviewResponse(**preview).metric_totals_validated)
        result = router.run_entity_matching(SimpleNamespace(), payload)
        totals = result["entity_totals"]
        self.assertEqual(totals["metrics"], [{"name": "Units sold", "unit": "count", "currency": None},
                                             {"name": "Net sales", "unit": "currency", "currency": "CAD"}])
        self.assertEqual({row["name"]: row["values"] for row in totals["rows"]},
                         {"lamp": [8.0, 160.0], "table": [None, 60.0], "pen": [0.0, 0.0]})
        lamp = next(entity for entity in result["summary"] if entity["name"] == "lamp")
        self.assertEqual({(metric["source_dataset_id"], metric["source_column"]): metric["value"] for metric in lamp["metrics"]},
                         {("1", "quantity"): 5.0, ("2", "units_sold"): 3.0, ("1", "net_sales"): 100.0, ("2", "net_sales"): 60.0})
        self.assertEqual(result["unified_dataset_row_count"], 7)
        self.assertEqual(self.outputs[0].loc[self.outputs[0]["source_dataset_id"].eq("2"), "Units sold"].dropna().tolist(), [3.0, 0.0])
        with self.Session() as db:
            linked = db.get(Dataset, result["unified_dataset_id"])
            details = router.build_dataset_details_response(linked, self.outputs[0], include_ai_analysis=False)
            self.assertEqual(details["entity_totals"], totals)
            match_summary = details["entity_match_summary"]
            self.assertEqual((match_summary["identity_count"], match_summary["linked_row_count"], match_summary["unlinked_row_count"]), (4, 6, 1))
            lamp_summary = next(row for row in match_summary["summary"] if row["name"] == "lamp")
            self.assertEqual({(metric["source_dataset_id"], metric["source_column"]): metric["value"] for metric in lamp_summary["metrics"]},
                             {("1", "Units sold"): 5, ("2", "Units sold"): 3, ("1", "Net sales"): 100, ("2", "Net sales"): 60})
            self.assertTrue(any(row["name"] == "bowl" for row in match_summary["summary"]))
            expected = [*LINKED_COLUMNS, "Units sold", "Net sales"]
            self.assertEqual(linked.column_count, len(expected))
            self.assertEqual(details["columns"], expected)
            self.assertEqual(details["selected_metric_columns"], ["Units sold", "Net sales"])
            self.assertEqual(set(details["preview"][0]), set(expected))
            self.assertNotIn("canonical_name", details["metric_profile"]["dimension_columns"])
            with patch("app.modules.datasets.services.dataset_loader.load_dataset_dataframe", return_value=self.outputs[0]):
                public = load_dataframe_from_dataset(linked, apply_metric_selection=False)
                self.assertEqual(list(public.columns), expected)
                self.assertEqual(list(load_dataframe_from_dataset(linked).columns), expected)
                self.assertEqual(public["Net sales"].sum(), 270)
                self.assertEqual(public["Units sold"].sum(), 13)
                self.assertEqual(list(load_dataframe_from_dataset(linked, apply_metric_selection=False,
                                                                   include_linked_lineage=True).columns), list(self.outputs[0].columns))

            # Earlier compact files still list canonical_name as a public field.
            # Project it out on read without modifying the stored lineage.
            config = json.loads(linked.source_config)
            self.assertEqual(config["entity_matching_definition"]["metric_totals"],
                             [total.model_dump() for total in payload.metric_totals])
            contract = config["entity_history"]
            contract["public_columns"].insert(4, "canonical_name")
            contract["fields"].append({"column": "canonical_name", "role": "dimension", "status": "available"})
            linked.source_config = json.dumps(config)
            linked.column_count += 1
            db.commit()
            previous = router.build_dataset_details_response(linked, self.outputs[0], include_ai_analysis=False)
            self.assertEqual(previous["column_count"], len(expected))
            self.assertEqual(previous["columns"], expected)
            self.assertEqual(previous["entity_totals"], totals)
            self.assertNotIn("canonical_name", previous["metric_profile"]["dimension_columns"])
            self.assertEqual(router.build_dataset_summary_response(linked)["column_count"], len(expected))
            with patch("app.modules.datasets.services.dataset_loader.load_dataset_dataframe", return_value=self.outputs[0]):
                self.assertEqual(list(load_dataframe_from_dataset(linked, apply_metric_selection=False).columns), expected)
                self.assertIn("canonical_name", load_dataframe_from_dataset(linked, apply_metric_selection=False,
                                                                            include_linked_lineage=True))

        with patch.object(router, "load_dataframe_from_dataset", side_effect=lambda dataset, *args: self.outputs[0].loc[:, expected]):
            saved = router.update_dataset_metric_selection(SimpleNamespace(), result["unified_dataset_id"],
                DatasetMetricSelectionUpdate(selected_metric_columns=["Net sales"]))
            self.assertEqual(saved["selected_metric_columns"], ["Net sales"])
            with self.assertRaises(HTTPException):
                router.update_dataset_metric_selection(SimpleNamespace(), result["unified_dataset_id"],
                    DatasetMetricSelectionUpdate(selected_metric_columns=["identity"]))
        with self.Session() as db:
            linked = db.get(Dataset, result["unified_dataset_id"])
            with patch("app.modules.datasets.services.dataset_loader.load_dataset_dataframe", return_value=self.outputs[0]):
                filtered = load_dataframe_from_dataset(linked)
                self.assertEqual(list(filtered.columns), [*LINKED_COLUMNS, "Net sales"])
                self.assertEqual(filtered["Net sales"].sum(), 270)

        renamed = router.update_entity_matching_dataset(SimpleNamespace(), result["unified_dataset_id"],
            payload.model_copy(update={"dataset_name": "Updated products"}))
        self.assertEqual(renamed["unified_dataset_id"], result["unified_dataset_id"])
        self.assertEqual(renamed["unified_dataset_name"], "Updated products.parquet")
        with self.Session() as db:
            linked = db.get(Dataset, result["unified_dataset_id"])
            self.assertEqual(json.loads(linked.source_config)["selected_metric_columns"], ["Net sales"])
            self.assertEqual(db.query(Dataset).count(), 4)

    def test_totals_require_confirmation_and_report_compatible_currencies(self):
        self.frames[1]["currency"] = "CAD"
        self.frames[2]["currency"] = "USD"
        payload = EntityMatchingRequest.model_validate({**self.payload.model_dump(),
            "metric_totals": [{"name": "Sales", "columns": {"1": "revenue", "2": "revenue"}}],
        })
        with self.assertRaises(HTTPException) as error:
            router.run_entity_matching(SimpleNamespace(), payload)
        self.assertIn("Confirm", error.exception.detail)
        payload.confirm_distinct_records = True
        with self.assertRaises(HTTPException) as error:
            router.preview_entity_matching(SimpleNamespace(), payload)
        self.assertIn("same recorded currency", error.exception.detail)
        self.frames[2]["currency"] = "CAD"
        saved = router.run_entity_matching(SimpleNamespace(), payload)
        self.assertEqual(saved["entity_totals"]["metrics"][0]["currency"], "CAD")
        self.assertEqual(saved["entity_totals"]["rows"][0]["values"], [430.0])

    def test_product_matching_requires_totals_from_all_selected_datasets(self):
        missing = EntityMatchingRequest(dataset_ids=[1, 2], entity_type="product")
        incomplete = EntityMatchingRequest(dataset_ids=[1, 2, 3], entity_type="product", confirm_distinct_records=True,
            metric_totals=[{"name": "Net sales", "columns": {"1": "net_sales", "2": "net_sales"}}])
        for endpoint in (router.preview_entity_matching, router.run_entity_matching):
            for payload, message in ((missing, "Add a combined sales measure"), (incomplete, "from every selected dataset")):
                with self.subTest(endpoint=endpoint.__name__, payload=payload), self.assertRaises(HTTPException) as error:
                    endpoint(SimpleNamespace(), payload)
                self.assertEqual(error.exception.status_code, 400)
                self.assertIn(message, error.exception.detail)
        self.assertEqual(self.outputs, [])

    def test_totals_reject_non_additive_columns_without_publishing(self):
        for frame in self.frames.values():
            frame["unit_price"] = 15
            frame["currency"] = "CAD"
        payload = EntityMatchingRequest.model_validate({**self.payload.model_dump(),
            "metric_columns": {"1": ["unit_price"], "2": ["unit_price"]},
            "metric_totals": [{"name": "Price", "columns": {"1": "unit_price", "2": "unit_price"}}],
            "confirm_distinct_records": True,
        })
        with self.assertRaises(HTTPException) as error:
            router.run_entity_matching(SimpleNamespace(), payload)
        self.assertIn("can be added", error.exception.detail)
        self.assertEqual(self.outputs, [])
        with self.Session() as db:
            self.assertEqual(db.query(CanonicalEntity).count(), 0)

    def test_save_as_new_does_not_hit_identity_unique_constraint(self):
        first = self.save()
        second = self.save(replace_existing=False)
        self.assertNotEqual(first["unified_dataset_id"], second["unified_dataset_id"])

    def test_canonical_entities_are_flushed_in_batches(self):
        for identity in self.frames:
            self.frames[identity] = pd.DataFrame({"email": [f"customer-{i}@example.test" for i in range(25)],
                                                "date": ["2025-01-01"] * 25, "revenue": range(25)})
        flushes = []
        def before_flush(session, context, instances):
            flushes.append(len(session.new))
        event.listen(self.Session, "before_flush", before_flush)
        self.addCleanup(event.remove, self.Session, "before_flush", before_flush)
        result = self.save()
        self.assertEqual(result["canonical_entity_count"], 25)
        self.assertEqual(len(flushes), 2)
        self.assertEqual(flushes, [25, 51])
        with self.Session() as db:
            self.assertEqual(db.query(EntityIdentity).count(), 50)
            self.assertEqual(db.query(CanonicalEntity).count(), 25)

    def test_large_matching_jobs_bound_pending_database_writes(self):
        for identity in self.frames:
            self.frames[identity] = pd.DataFrame({"email": [f"customer-{i}@example.test" for i in range(501)],
                                                "date": ["2025-01-01"] * 501, "revenue": range(501)})
        flushes = []
        def before_flush(session, context, instances):
            flushes.append(len(session.new))
        event.listen(self.Session, "before_flush", before_flush)
        self.addCleanup(event.remove, self.Session, "before_flush", before_flush)
        result = self.save()
        self.assertEqual(result["canonical_entity_count"], 501)
        self.assertEqual(flushes, [500, 1, 1000, 3])
        with self.Session() as db:
            self.assertEqual(db.query(EntityIdentity).count(), 1002)

    def test_deleting_legacy_summary_keeps_identities_used_by_linked_history(self):
        self.save()
        with self.Session() as db:
            legacy = db.get(Dataset, 3)
            router.cleanup_deleted_entity_matching_records(db, legacy)
            db.delete(legacy)
            db.commit()
            self.assertEqual(db.query(EntityIdentity).count(), 4)
            self.assertEqual(db.query(CanonicalEntity).count(), 1)

    def test_failed_storage_rolls_back_entities_and_keeps_prior_output(self):
        first = self.save(dataset_name="Original match")
        with patch.object(router, "persist_entity_matching_dataframe", side_effect=ValueError("Storage failed")):
            with self.assertRaises(HTTPException):
                router.update_entity_matching_dataset(SimpleNamespace(), first["unified_dataset_id"],
                    self.payload.model_copy(update={"dataset_name": "Failed rename"}))
        with self.Session() as db:
            self.assertEqual(db.get(Dataset, first["unified_dataset_id"]).file_path, "linked-1")
            self.assertEqual(db.get(Dataset, first["unified_dataset_id"]).file_name, "Original match.parquet")
            self.assertEqual(db.query(EntityIdentity).count(), 4)

    def test_access_check_precedes_reading_source_data(self):
        with self.Session() as db:
            db.get(Dataset, 2).workspace_id = "another-workspace"
            db.commit()
        with patch.object(router, "load_dataframe_from_dataset", side_effect=lambda dataset, **kwargs: self.frames[1] if dataset.id == 1 else self.fail("Unauthorized file read")):
            with self.assertRaises(HTTPException):
                self.save()

    def test_read_only_workspace_cannot_save(self):
        with patch.object(router, "require_workspace_data_manager", side_effect=HTTPException(403, "Read only")):
            with self.assertRaises(HTTPException) as error:
                self.save()
            self.assertEqual(error.exception.status_code, 403)


if __name__ == "__main__":
    unittest.main()
