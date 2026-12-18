import json
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import pandas as pd

from app.modules.correlation.service import encode
from app.modules.datasets.services.entity_history import build_linked_entity_history, compact_linked_entity_history
from app.modules.datasets.services.entity_resolution import build_entity_resolution
from app.modules.performance.growth_schemas import definition_adapter
from app.modules.performance.growth_service import calculate_growth
from app.modules.performance.linked_analysis import product_date_coverage


def linked(entity_type, left, right, metrics=None):
    frames = [(SimpleNamespace(id=source, file_name=name, source_type="csv", source_config="{}"), frame)
              for source, name, frame in [(1, "Store", left), (2, "Website", right)]]
    resolution = build_entity_resolution(frames, entity_type, approved_match_keys=[])
    ids = {entity["canonical_key"]: i for i, entity in enumerate(resolution["entities"])}
    mappings = [{"name": "Units sold", "columns": {"1": "quantity", "2": "units_sold"}}] if metrics else []
    frame, contract, _ = build_linked_entity_history(frames, resolution, ids, metrics or {}, {"1": "date", "2": "date"}, metric_totals=mappings)
    dataset = SimpleNamespace(id=3, file_name="Linked data", source_type="entity_matching",
                              source_config=json.dumps({"entity_type": entity_type, "entity_history": contract}))
    return {3: (dataset, frame)}


def product_data():
    return linked("product",
        pd.DataFrame({"sku": ["lamp", "chair", "chair", "store-only", "lamp"], "quantity": [5, 2, 0, 1, 99],
                      "date": ["2025-01-01", "2025-01-01", "2025-01-03", "2025-01-03", "2025-02-01"], "order_id": ["s1", "s2", "s3", "s4", "s5"]}),
        pd.DataFrame({"sku": ["chair", "lamp"], "units_sold": [0, 3], "date": ["2025-01-01", "2025-01-03"], "order_number": ["w1", "w2"]}),
        {"1": ["quantity"], "2": ["units_sold"]})


def product_setup(**changes):
    return definition_adapter.validate_python({"kind": "product_sales", "source": {"dataset_id": 3, "date_column": "record_date"},
        "total_name": "Units sold", "date_range": {"start": "2025-01-01", "end": "2025-01-03"}, "amounts_confirmed": True, **changes})

def compact(data, identity):
    dataset, frame = data[3]
    config = json.loads(dataset.source_config)
    frame, config["entity_history"] = compact_linked_entity_history(
        frame, config["entity_history"], {"1": [identity], "2": [identity]}, config["entity_type"],
    )
    return {3: (SimpleNamespace(**{**vars(dataset), "source_config": json.dumps(config)}), frame)}


class LinkedBusinessAnalysisTests(unittest.TestCase):
    def test_coverage_uses_saved_source_dates_for_compact_and_older_matches(self):
        for data in (product_data(), compact(product_data(), "sku")):
            coverage = product_date_coverage(*data[3])
            self.assertEqual(coverage["sources"], [
                {"id": "1", "name": "Store", "start": "2025-01-01", "end": "2025-02-01", "invalid_dates": 0},
                {"id": "2", "name": "Website", "start": "2025-01-01", "end": "2025-01-03", "invalid_dates": 0},
            ])
            self.assertEqual(coverage["suggested_range"], {"start": "2025-01-01", "end": "2025-01-03"})
            result = calculate_growth(data, product_setup(date_range=coverage["suggested_range"]))
            self.assertEqual(result["status"], "ready")
            self.assertEqual(result["rows"][0]["total"], 8)

    def test_coverage_does_not_suggest_dates_with_missing_or_disjoint_history(self):
        dataset, frame = compact(product_data(), "sku")[3]
        frame.loc[frame["source_dataset_id"].eq("2"), "record_date"] = "2025-01-15"
        self.assertIsNone(product_date_coverage(dataset, frame)["suggested_range"])
        frame.loc[frame["source_dataset_id"].eq("2"), "record_date"] = "2026-01-01"
        self.assertIsNone(product_date_coverage(dataset, frame)["suggested_range"])
        frame.loc[frame["source_dataset_id"].eq("2"), "record_date"] = None
        coverage = product_date_coverage(dataset, frame)
        self.assertIsNone(coverage["suggested_range"])
        self.assertEqual(coverage["sources"][1]["invalid_dates"], 2)

    def test_products_rank_selected_dates_with_source_breakdown_trend_and_records(self):
        result = calculate_growth(product_data(), product_setup())
        self.assertEqual(result["status"], "ready", result)
        sales = result["product_sales"]
        self.assertEqual(sales["totals"], {"combined": 11, "source_values": {"1": 8, "2": 3}})
        products = sales["products"]
        self.assertEqual([(item["name"], item["total"]) for item in products], [("lamp", 8), ("chair", 2), ("store-only", 1)])
        self.assertEqual(products[0]["source_values"], {"1": 5, "2": 3})
        self.assertEqual(products[1]["source_values"]["2"], 0)
        self.assertNotIn("2", products[2]["source_values"])
        self.assertEqual([point["value"] for point in products[0]["trend"]], [5, None, 3])
        self.assertEqual(products[0]["trend"][0]["source_values"], {"1": 5})
        self.assertEqual([record["source"] for record in products[0]["records"]], ["Website", "Store"])
        encode(result)

    def test_column_totals_include_ranked_products_outside_the_visible_table(self):
        with patch("app.modules.performance.linked_analysis.PRODUCT_LIMIT", 1):
            sales = calculate_growth(product_data(), product_setup())["product_sales"]
        self.assertEqual(sales["ranked_count"], 3)
        self.assertEqual([product["name"] for product in sales["products"]], ["lamp"])
        self.assertEqual(sales["totals"], {"combined": 11, "source_values": {"1": 8, "2": 3}})

    def test_column_totals_leave_sources_without_eligible_records_absent(self):
        data = product_data()
        data[3][1].loc[data[3][1]["source_dataset_id"].eq("2"), "metric_2__units_sold"] = None
        sales = calculate_growth(data, product_setup())["product_sales"]
        self.assertEqual(sales["totals"], {"combined": 1, "source_values": {"1": 1}})

    def test_compact_product_history_preserves_rankings_and_duplicate_check(self):
        data = compact(product_data(), "sku")
        actual = calculate_growth(data, product_setup())
        expected = calculate_growth(product_data(), product_setup())
        self.assertEqual(actual["product_sales"], expected["product_sales"])
        self.assertEqual(actual["rows"], expected["rows"])
        history = data[3][1]
        mask = history["source_2__order_number"].eq("w2")
        history.loc[mask, "source_2__order_number"] = "s1"
        history.loc[mask, "record_date"] = "2025-01-01"
        self.assertIn("Possible duplicate sales", calculate_growth(data, product_setup())["next_action"])

    def test_partial_record_does_not_rank_with_a_partial_amount(self):
        data = product_data()
        data[3][1].loc[0, "metric_1__quantity"] = None
        result = calculate_growth(data, product_setup())
        self.assertEqual(result["status"], "partial")
        self.assertEqual(result["rows"][0]["name"], "chair")
        self.assertNotIn("lamp", [row["name"] for row in result["rows"]])
        self.assertEqual(result["product_sales"]["totals"], {"combined": 3, "source_values": {"1": 3, "2": 0}})
        self.assertIn("missing or invalid", result["product_sales"]["warnings"][0])

    def test_requires_coverage_and_warns_on_possible_duplicate_sales(self):
        data = product_data()
        history = data[3][1]
        partial = calculate_growth(data, product_setup(date_range={"start": "2025-02-01", "end": "2025-02-01"}))
        self.assertIn("Website has no records", partial["next_action"])
        history.loc[6, "source_2__order_number"] = "s1"
        history.loc[6, "record_date"] = history.loc[0, "record_date"]
        result = calculate_growth(data, product_setup())
        self.assertEqual(result["status"], "needs_data")
        self.assertIn("Possible duplicate sales", result["next_action"])

    def test_retention_counts_next_source_and_does_not_guess_order_for_same_day(self):
        data = linked("customer",
            pd.DataFrame({"email": ["a@x.test", "a@x.test", "b@x.test", "c@x.test", "d@x.test"],
                          "date": ["2025-01-01", "2025-01-01", "2025-01-03", "2025-01-01", "2025-04-30"],
                          "order_id": ["s1", "s1", "s2", "s3", "s4"]}),
            pd.DataFrame({"email": ["a@x.test", "b@x.test", "c@x.test", "c@x.test", "e@x.test"],
                          "date": ["2025-01-20", "2025-03-20", "2025-01-01", "2025-01-15", "2025-04-30"],
                          "purchase_id": ["w1", "w2", "w3", "w4", "w5"]}))
        setup = definition_adapter.validate_python({"kind": "retention", "source": {"dataset_id": 3, "date_column": "record_date"},
            "linked_order_columns": {"1": "source_1__order_id", "2": "source_2__purchase_id"}, "return_days": 30,
            "date_range": {"start": "2025-01-01", "end": "2025-04-30"}, "amounts_confirmed": True})
        result = calculate_growth(data, setup)
        self.assertEqual(result["status"], "ready", result)
        self.assertEqual([item["value"] for item in result["highlights"]], [3, 2, 1, 2])
        self.assertIn({"first": "Store", "next": "Website", "count": 1}, result["retention_paths"])
        self.assertIn({"first": "Multiple sources on the same day", "next": "Website", "count": 1}, result["retention_paths"])
        self.assertNotIn("a@x.test", encode(result))
        compact_result = calculate_growth(compact(data, "email"), setup)
        self.assertEqual(compact_result["rows"], result["rows"])
        self.assertEqual(compact_result["highlights"], result["highlights"])
        self.assertEqual(compact_result["retention_paths"], result["retention_paths"])
        data[3][1].loc[5, "source_2__purchase_id"] = "s1"
        data[3][1].loc[5, "record_date"] = data[3][1].loc[0, "record_date"]
        self.assertIn("Possible duplicate sales", calculate_growth(data, setup)["next_action"])
