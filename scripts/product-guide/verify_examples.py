"""Check the guide instructions and exercise the real analysis services."""

import json
import re
import unittest
from datetime import timedelta
from io import BytesIO
from types import SimpleNamespace
from zipfile import ZipFile

import pandas as pd
from pptx import Presentation

from app.modules.budget_planner.schemas import BudgetDefinition
from app.modules.budget_planner.service import build_plan
from app.modules.correlation.catalog import metric_catalog, prepare_series
from app.modules.performance.growth_schemas import definition_adapter
from app.modules.performance.growth_service import calculate_growth
from app.modules.performance.service import calculate
from app.modules.reports.impact import evaluate_impact
from app.modules.reports.schemas import ReportDefinition
from app.modules.reports.service import build_report
from app.modules.reports.weekly_targets import assess_weekly_targets

from build import ASSETS, MANIFEST, ROOT, SAMPLES_URL
from content import GUIDES
from practice_data import CHANGE_DATE, HISTORY_END, HISTORY_START, MONDAY_ANCHOR


def uploaded(pack, filename, identity=1):
    if pack is None:
        content = (ASSETS / filename).read_bytes()
    else:
        with ZipFile(ASSETS / f"decisionate-{pack}-samples.zip") as archive:
            content = archive.read(filename)
    data = pd.read_csv(BytesIO(content), keep_default_na=False)
    # These are user-selected upload metrics, not connector-curated metrics.
    selected = data.select_dtypes("number").columns.tolist()
    return SimpleNamespace(id=identity, file_name=filename, source_type="csv",
                           source_config=json.dumps({"selected_metric_columns": selected})), data


DATE_RANGE = {"start": "2026-01-01", "end": str(HISTORY_END)}
SOURCE = {"dataset_id": 1, "date_column": "date"}


class PracticeExamplesTest(unittest.TestCase):
    def test_guide_setup_slides_match_the_sample_catalog(self):
        guides = json.loads(MANIFEST.read_text())["guides"]

        def setup_slides(guide):
            for slide in Presentation(ASSETS / guide["slides"]).slides:
                texts = [shape.text for shape in slide.shapes if shape.has_text_frame]
                if "Add the sample datasets" not in texts:
                    continue
                links = [run.hyperlink.address for shape in slide.shapes if shape.has_text_frame
                         for paragraph in shape.text_frame.paragraphs for run in paragraph.runs]
                self.assertIn(SAMPLES_URL, links)
                yield "\n".join(texts)

        chapters = guides[1:]
        self.assertEqual(len(list(setup_slides(guides[0]))), len(chapters))
        for guide in chapters:
            with self.subTest(guide=guide["id"]):
                text, = setup_slides(guide)
                self.assertIn("Click Datasets in the sidebar.", text)
                self.assertIn(f"click Sample datasets. Then click {guide['title']}", text)
                self.assertIn("Click Add to workspace", text)
                filenames = set(re.findall(r"[\w-]+\.(?:csv|xlsx|json|parquet)\b", text))
                self.assertTrue(filenames)
                self.assertTrue(filenames <= set(guide.get("files", []) + guide.get("rolling", [])))

    def test_each_workflow_starts_with_a_current_sidebar_destination(self):
        guides = json.loads(MANIFEST.read_text())["guides"]
        shell = (ROOT / "apps/web/app/dashboard/dashboard-shell.tsx").read_text()
        sidebar = set(re.findall(r'href: "[^"]+",\s*label: "([^"]+)"', shell))
        for guide in guides:
            with self.subTest(guide=guide["id"]):
                chapters = GUIDES.values() if guide["id"] == "start-here" else (GUIDES[guide["id"]],)
                expected = {title: route for chapter in chapters for title, route, _, _ in chapter["slides"]}
                found = {}
                for slide in Presentation(ASSETS / guide["slides"]).slides:
                    texts = [shape.text for shape in slide.shapes if shape.has_text_frame and shape.text]
                    self.assertNotIn("dropdown", "\n".join(texts).lower())
                    title = next((text for text in texts if text in expected), None)
                    if title is None:
                        continue
                    first_step = texts.index(title) + 1
                    self.assertEqual(texts[first_step:first_step + 2], ["01", "Start in the sidebar"])
                    route = texts[first_step + 2]
                    self.assertIn(route.split(" > ", 1)[0], sidebar)
                    found[title] = route
                self.assertEqual(found, expected)

    def test_overview_exercises_follow_the_dashboard_controls_in_order(self):
        guides = {guide["id"]: guide for guide in json.loads(MANIFEST.read_text())["guides"]}
        for chapter, title, steps in (
            ("storefront", "Compare orders across shop locations", (
                "Under Dataset, select square-store-daily.csv", "Click Filters in the dashboard toolbar",
                "Under Date column, select date", "Click Filters again to close the panel", "Click Edit dashboard",
                "Compare Groups", "Under Metric to compare, select Orders", "Under Dimension column, select branch",
                "Check North Shop and Lake Shop", "Click Done editing", "In the controls above the chart",
                "Start date to 2026-01-01", "End date to 2026-11-29",
            )),
            ("storefront", "Read and share the shop comparison", (
                "In the controls above the chart", "under Group by select Weekly", "under Aggregate select Sum",
                "Under Scale, select Actual", "click Share link", "Under Recipients", "click Send email",
            )),
            ("customers", "Align sales on a dashboard by month", (
                "Under Dataset, select square-product-lines.csv", "click Compare data", "check shopify-product-lines.csv",
                "set Date column to date", "Metrics or columns to include", "Click Join selected data",
            )),
        ):
            for guide in (guides[chapter], guides["start-here"]):
                with self.subTest(guide=guide["id"], exercise=title):
                    slide_text, = ["\n".join(texts) for slide in Presentation(ASSETS / guide["slides"]).slides
                                   if title in (texts := [shape.text for shape in slide.shapes if shape.has_text_frame])]
                    navigation = ("Dashboards > General Business Overview",)
                    if steps[0].startswith("Under Dataset"):
                        navigation += ("Use Dashboard", "Open Dashboard")
                    positions = [slide_text.index(label) for label in (*navigation, *steps)]
                    self.assertEqual(positions, sorted(positions))

    def test_budget_suggests_a_supported_test_at_the_same_total(self):
        reference = dict(SOURCE, data_grain="weekly")
        plan = BudgetDefinition(
            name="Workshop", outcome=dict(reference, metric_key="service_orders"),
            options=[dict(reference, metric_key="workshop_spend", name="Workshops"),
                     dict(reference, metric_key="partner_spend", name="Partnerships")],
            budget=8000, currency="CAD", start_date=MONDAY_ANCHOR + timedelta(days=7), weeks=4,
            comparable_spend_confirmed=True, business_context_confirmed=True,
        )
        result = build_plan({1: uploaded(None, "service-budget-weekly.csv")}, plan,
                            today=MONDAY_ANCHOR + timedelta(days=4))
        self.assertEqual(result["status"], "ready", result["checks"])
        self.assertEqual(round(sum(item["suggested"] for item in result["allocations"]), 2), 8000)

    def test_finance_sales_and_customer_examples(self):
        cases = [
            ("customers", "square-customer-purchases.csv", dict(kind="retention", source=SOURCE,
                customer_column="customer_id", order_column="order_id", return_days=60,
                date_range=dict(DATE_RANGE, start="2025-01-01"))),
            ("customers", "hubspot-enquiry-cohorts.csv", dict(kind="conversion", source=SOURCE,
                date_range=dict(DATE_RANGE, end="2026-09-30"), group_column="lead_source",
                steps=[dict(name=key, metric_key=key) for key in ("enquiry_leads", "quoted_leads", "closed_orders")])),
            ("finance", "xero-cash-schedule.csv", dict(kind="cashflow",
                source=dict(SOURCE, date_column="expected_payment_date"),
                start_date=MONDAY_ANCHOR, weeks=8, currency="CAD", opening_balance=2000, reserve=1000,
                collection_delay_days=7, cost_change_percent=20, incoming_metric="expected_revenue",
                outgoing_metric="expected_expenses")),
            ("commerce", "sales-by-channel.csv", self.financial_setup("return", "channel", "net_sales", ["spend"])),
            ("commerce", "google-ads-daily.csv", self.financial_setup("return", None, "conversions_value", ["cost"], "platform_reported")),
            ("finance", "quickbooks-product-margin.csv", self.financial_setup("profit", "product", "net_sales", ["inventory_cost", "fulfillment_cost"])),
        ]
        for pack, filename, payload in cases:
            with self.subTest(filename=filename):
                definition = definition_adapter.validate_python(payload | dict(amounts_confirmed=True))
                runner = calculate if payload["kind"] in {"return", "profit"} else calculate_growth
                result = runner({1: uploaded(pack, filename)}, definition)
                self.assertEqual(result["status"], "ready", result.get("rows") or result.get("next_action"))

    @staticmethod
    def financial_setup(kind, group_column, revenue, costs, revenue_basis="assigned_sales"):
        return dict(kind=kind, date_range=DATE_RANGE, currency="CAD", group_column=group_column,
                    revenue_basis=revenue_basis, items=[dict(name="Results", revenue=dict(SOURCE, metric_key=revenue),
                    costs=[dict(SOURCE, metric_key=key) for key in costs])])

    def test_store_comparison_uses_matched_evidence(self):
        metrics = [dict(dataset_id=i, metric_key="orders", date_column="date", aggregation="sum") for i in (1, 2)]
        impact = ReportDefinition(
            name="Staffing", business_question="Did more staffing help?",
            metrics=metrics, date_range=dict(DATE_RANGE, start=str(HISTORY_START)), grain="weekly",
            impact=dict(change="Add staff in the shop", change_date=CHANGE_DATE,
                        outcome=dict(dataset_id=1, metric_key="orders"),
                        comparison=dict(dataset_id=2, metric_key="orders"),
                        comparison_reason="The separate shop kept staffing unchanged.",
                        comparison_unaffected=True, other_changes="none_known"),
        ).model_dump(mode="json")
        frames = {i: uploaded("storefront", file, i) for i, file in
                  enumerate(("lightspeed-x-north-orders.csv", "lightspeed-r-lake-orders.csv"), 1)}
        series, _ = prepare_series(frames, metrics, impact)
        metadata = {f"{i}:orders": dict(metric_catalog(*frame)["metrics"][0], label="Orders",
                                      dataset_label=frame[0].file_name, additive=True)
                    for i, frame in frames.items()}
        result = evaluate_impact(series, impact, metadata)
        self.assertEqual(result["status"], "estimated", result)
        self.assertEqual(result["estimate"]["verdict"], "helped", result)

    def test_weekly_and_local_metrics_are_available(self):
        for pack, name, expected in [
            ("storefront", "google-business-profile.csv", {"directions_clicks", "call_clicks"}),
            (None, "weekly-shop-targets.csv", {"orders", "net_sales"}),
            (None, "weekly-shop-operations.csv", {"staffing_cost", "pickup_orders"}),
        ]:
            data, frame = uploaded(pack, name)
            self.assertTrue(expected <= {item["metric_key"] for item in metric_catalog(data, frame)["metrics"]})
            self.assertEqual(frame["date"].iloc[-1], str(HISTORY_END))

    def test_weekly_email_exercise_has_two_complete_sources_and_assessed_targets(self):
        metrics = [dict(dataset_id=i, metric_key=key, date_column="date", aggregation="sum")
                   for i, key in ((1, "orders"), (1, "net_sales"), (2, "staffing_cost"))]
        week = {"start": str(HISTORY_END - timedelta(days=6)), "end": str(HISTORY_END)}
        definition = ReportDefinition(name="Weekly shop review", business_question="Did the shop meet its targets?",
                                      metrics=metrics, date_range=week, grain="daily",
                                      include_anomalies=False, include_relationships=False)
        frames = {1: uploaded(None, "weekly-shop-targets.csv"),
                  2: uploaded(None, "weekly-shop-operations.csv", 2)}
        report = build_report(frames, definition.model_dump(mode="json"))
        self.assertEqual(report["dataset_count"], 2)
        self.assertEqual(report["status"], "ready")
        targets = [dict(dataset_id=1, metric_key=key, direction="at_least", value=value)
                   for key, value in (("orders", 300), ("net_sales", 9300))]
        results = assess_weekly_targets(targets, report["metrics"], {})
        self.assertTrue(all(result["status"] in {"met", "missed"} for result in results), results)


if __name__ == "__main__":
    unittest.main(verbosity=2)
