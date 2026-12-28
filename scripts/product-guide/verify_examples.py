"""Check the guide instructions and exercise the real analysis services."""

import json
import re
import subprocess
import unittest
from datetime import date, timedelta
from functools import cache
from io import BytesIO
from types import SimpleNamespace
from unittest.mock import Mock, patch
from zipfile import ZipFile

import pandas as pd
from pptx.enum.shapes import MSO_SHAPE_TYPE

from app.modules.budget_planner.schemas import BudgetDefinition
from app.modules.budget_planner.service import build_plan
from app.modules.correlation.catalog import metric_catalog, prepare_series
from app.modules.datasets.schemas import DatasetMergeRequest
from app.modules.datasets.services.entity_history import build_linked_entity_history, compact_linked_entity_history, public_linked_entity_history
from app.modules.datasets.services.entity_resolution import build_entity_resolution
from app.modules.datasets.services.joins import build_join_dataset_metadata, build_joined_dataset
from app.modules.datasets.services.merges import build_merged_dataset
from app.modules.forecasting.services import generate_forecast
from app.modules.performance.growth_schemas import definition_adapter, references
from app.modules.performance.growth_service import calculate_growth
from app.modules.performance.service import calculate
from app.modules.reports.impact import evaluate_impact
from app.modules.reports.impact_timing import decision_timing
from app.modules.reports.intelligence import build_intelligence
from app.modules.reports.schemas import ReportDefinition
from app.modules.reports.service import build_report, previous_window
from app.modules.reports.metric_targets import assess_weekly_targets
from app.modules.reports.weekly_tools import _comparison, attach_weekly_tools
from app.modules.reports.weekly import weekly_context, weekly_settings_copy

from build import ASSETS, MANIFEST, ROOT, SAMPLES_URL, SCREENS, guide_logo, make_deck, make_owner_deck
from content import GUIDES, WORKFLOW_SCREENS
from owner_cases import CASES, import_step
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
    return SimpleNamespace(id=identity, file_name=filename, source_type="csv", row_count=len(data),
                           source_config=json.dumps({"selected_metric_columns": selected})), data


DATE_RANGE = {"start": "2026-01-01", "end": str(HISTORY_END)}
SOURCE = {"dataset_id": 1, "date_column": "date"}


def attribution_reports(anchor):
    frames = {i: uploaded(None, f"attribution-{name}.csv", i) for i, name in enumerate(("sales", "spend"), 1)}
    for _, data in frames.values():
        data["date"] = (pd.to_datetime(data.date) + (anchor - MONDAY_ANCHOR)).dt.strftime("%Y-%m-%d")
    sales = dict(SOURCE, metric_key="net_sales")
    pairs = [dict(name=name.title(), revenue=dict(SOURCE, metric_key=f"paid_{name}_revenue"),
                  costs=[dict(dataset_id=2, date_column="date", metric_key=f"{name}_spend")])
             for name in ("search", "social")]
    common = dict(kind="return", currency="CAD", amounts_confirmed=True, date_range=weekly_context(anchor, "UTC")["window"])
    recorded = dict(common, return_view="by_channel", revenue_basis="assigned_sales", business_revenue=sales, items=pairs)
    combined = dict(common, return_view="combined",
                    items=[dict(name="Combined return", revenue=sales, costs=[pair["costs"][0] for pair in pairs])])
    return (frames, calculate(frames, definition_adapter.validate_python(recorded)),
            calculate(frames, definition_adapter.validate_python(combined)))


def shop_setups(anchor):
    """Shared recipes for the workbook, the browser fixture and rolling-date checks."""
    window = weekly_context(anchor, "UTC")["window"]
    common = dict(date_range=window, amounts_confirmed=True)
    revenue = dict(SOURCE, metric_key="net_sales")
    ads = dict(SOURCE, metric_key="ad_spend")
    inventory = dict(SOURCE, metric_key="inventory_cost")
    return {
        "profit": dict(common, kind="profit", currency="CAD",
                       items=[dict(name="Business", revenue=revenue, costs=[inventory, ads])]),
        "return": dict(common, kind="return", currency="CAD", return_view="combined",
                       items=[dict(name="Combined return", revenue=revenue, costs=[ads])]),
        "conversion": dict(common, kind="conversion", source=SOURCE,
                           steps=[dict(name="Enquiries", metric_key="enquiry_leads"), dict(name="Orders", metric_key="orders")]),
        "retention": dict(kind="retention", source=dict(SOURCE, dataset_id=2), customer_column="customer_id",
                          order_column="order_id", return_days=30, amounts_confirmed=True,
                          date_range=dict(start=str(anchor - timedelta(days=56)), end=window["end"])),
        "cashflow": dict(kind="cashflow", source=dict(SOURCE, dataset_id=3), incoming_metric="expected_revenue",
                         outgoing_metric="expected_expenses", currency="CAD", weeks=4, opening_balance=3000,
                         reserve=1500, start_date=str(anchor + timedelta(weeks=1)), amounts_confirmed=True),
    }


def shop_files():
    return {i: uploaded(None, f"weekly-shop-{name}.csv", i)
            for i, name in enumerate(("economics-history", "members", "cash"), 1)}


def add_shop_comparisons(report, frames, anchor=MONDAY_ANCHOR):
    # Only the workspace and saved-record lookup are simulated. All figures
    # come from the same weekly calculators as preview and scheduled delivery.
    template = report["definition"]
    setups = shop_setups(anchor)

    def resolve(db, user, workspace, tool):
        assert tool["setup_id"] == "practice-" + tool["kind"]
        setup = definition_adapter.validate_python(setups[tool["kind"]])
        tool["source_ids"] = sorted({item.dataset_id for item in references(setup)})
        return tool, setup

    def selected_files(db, setup, user, workspace, *, source_loader=None):
        return {item.dataset_id: frames[item.dataset_id] for item in references(setup)}

    digest = SimpleNamespace(cross_dataset_report=report)
    with patch("app.modules.reports.weekly_tools.resolve_selection", side_effect=resolve), \
         patch("app.modules.performance.service.load_frames", side_effect=selected_files):
        attach_weekly_tools(digest, template, None, "practice", "practice", anchor, True)


@cache
def manuscript(chapter):
    catalog = json.loads((ROOT / "docs/knowledge-base/connector-catalog.json").read_text())["sources"]
    return make_deck(chapter, GUIDES[chapter], guide_logo(), catalog)


class PracticeExamplesTest(unittest.TestCase):
    def test_monthly_join_sample_keeps_separate_sales_columns(self):
        samples = [uploaded("customers", filename, identity) for identity, filename in
                   enumerate(("square-product-lines.csv", "shopify-product-lines.csv"), start=1)]
        sources = [(dataset, frame, build_join_dataset_metadata(dataset, frame)) for dataset, frame in samples]
        selections = [dict(dataset_id=dataset.id, date_column="date", metric_columns=["net_sales"]) for dataset, _ in samples]
        by_sku = [dict(dataset_id=dataset.id, key_columns=["sku"], metric_columns=["net_sales"]) for dataset, _ in samples]
        for mode, expected in (("inner", 4), ("left", 5), ("outer", 6)):
            comparison = build_joined_dataset(sources, by_sku, aggregation="columns", join_type=mode)
            self.assertEqual(len(comparison["rows"]), expected)
            amounts = {row["Key · sku"]: [row[metric["label"]] for metric in comparison["datasets"]]
                       for row in comparison["rows"]}
            self.assertEqual(amounts["P-01"], [392, 301])
            if mode != "inner":
                self.assertEqual(amounts["P-00"], [385, None])
            if mode == "outer":
                self.assertEqual(amounts["P-05"], [None, 267])
        by_day = build_joined_dataset(sources, [{**item, "date_column": "date"} for item in by_sku])
        self.assertEqual(by_day["rows"][0]["period"], "2025-01-02")
        self.assertEqual(by_day["rows"][0]["Key · sku"], "P-01")
        self.assertEqual([by_day["rows"][0][metric["label"]] for metric in by_day["datasets"]], [41, 28])
        daily = build_joined_dataset(sources, selections)
        self.assertEqual(daily["period"], "daily")
        self.assertEqual(daily["matched_period_count"], 31)
        one_day = build_joined_dataset(sources, selections, "2025-01-02", end_date="2025-01-02")
        self.assertEqual(one_day["rows"], daily["rows"][:1])
        self.assertEqual([row["period"] for row in daily["rows"]], pd.date_range("2025-01-02", "2025-02-01").strftime("%Y-%m-%d").tolist())
        self.assertEqual([daily["rows"][0][item["label"]] for item in daily["datasets"]], [41, 28])
        result = build_joined_dataset(sources, selections, aggregation="monthly")
        self.assertEqual(result["matched_period_count"], 2)
        self.assertEqual([row["period"] for row in result["rows"]], ["2025-01-01", "2025-02-01"])
        self.assertEqual(len(result["datasets"]), 2)
        labels = [metric["label"] for metric in result["datasets"]]
        self.assertEqual([[row[label] for label in labels] for row in result["rows"]], [[1705, 1275], [71, 117]])
        for (_, frame), metric in zip(samples, result["datasets"]):
            self.assertAlmostEqual(sum(row[metric["label"]] for row in result["rows"]), frame.net_sales.sum())

    def test_stack_store_and_online_sales_with_or_without_sku_aliases(self):
        square, store = uploaded("customers", "square-product-lines.csv")
        for filename, mappings in (
            ("shopify-product-lines.csv", []),
            ("shopify-product-sku-aliases.csv",
             [{"left_value": "P-01", "right_value": "WEB-01", "output_value": "P-01"}]),
        ):
            with self.subTest(file=filename):
                shopify, online = uploaded("customers", filename, 2)
                request = DatasetMergeRequest(
                    left=SOURCE, right={**SOURCE, "dataset_id": 2},
                    columns=[{"left_column": column, "right_column": column, "value_mappings": mappings if column == "sku" else []}
                             for column in ("sku", "product_name", "quantity", "net_sales")],
                )
                merged, missing = build_merged_dataset(store, online, square.file_name, shopify.file_name, request)
                self.assertEqual(missing, 0)
                self.assertEqual(merged["source_dataset"].value_counts().to_dict(), {square.file_name: 32, shopify.file_name: 32})
                self.assertTrue(merged["date"].is_monotonic_increasing)
                self.assertEqual((merged["date"].iloc[0], merged["date"].iloc[-1]), ("2025-01-01", "2025-02-02"))
                self.assertAlmostEqual(merged["net_sales"].sum(), store["net_sales"].sum() + online["net_sales"].sum())
                self.assertEqual(set(merged["sku"]), {"P-00", "P-01", "P-02", "P-03", "P-04", "P-05"})
                names = merged.loc[merged["sku"] == "P-01", "product_name"]
                self.assertEqual(len(names), 14)
                custom = DatasetMergeRequest.model_validate({**request.model_dump(), "start_date": "2025-01-02", "end_date": "2025-02-01"})
                limited, _ = build_merged_dataset(store, online, square.file_name, shopify.file_name, custom)
                self.assertEqual((len(limited), limited.date.iloc[0], limited.date.iloc[-1]), (62, "2025-01-02", "2025-02-01"))
                self.assertEqual(set(names), {"Kitchen item 1", "Kitchen item 1 (web)"} if mappings else {"Kitchen item 1"})

    def test_published_pdfs_have_each_page_and_link_to_the_sample_library(self):
        manifest = json.loads(MANIFEST.read_text())
        for guide in [*manifest["guides"], manifest["ownerWorkbook"]]:
            with self.subTest(guide=guide["title"]):
                pdf = ASSETS / guide["pdf"]
                info = subprocess.check_output(["pdfinfo", str(pdf)], text=True)
                self.assertRegex(info, rf"(?m)^Pages:\s+{guide['pageCount']}$")
                urls = subprocess.check_output(["pdfinfo", "-url", str(pdf)], text=True)
                self.assertIn(SAMPLES_URL, urls)

    def test_owner_workbook_links_to_cases_with_published_samples_answers_and_screens(self):
        manifest = json.loads(MANIFEST.read_text())
        workbook = manifest["ownerWorkbook"]
        deck, _ = make_owner_deck(guide_logo(), manifest["guides"])
        self.assertEqual(len(deck.slides), workbook["pageCount"])
        self.assertEqual(len(deck.slides), 2 + 2 * len(CASES))
        index = deck.slides[1]
        links = {s.text: s.text_frame.paragraphs[0].runs[0] for s in index.shapes if s.has_text_frame and s.text}
        articles = [json.loads(line) for line in
                    (ROOT / "apps/api/app/modules/support/knowledge/customer.jsonl").read_text().splitlines()]
        for i, case in enumerate(CASES):
            with self.subTest(question=case.question):
                setup = deck.slides[2 + i * 2]
                relationship = links[case.question]._r.rPr.hlinkClick.rId
                self.assertIs(index.part.related_part(relationship), setup.part)
                self.assertIn(import_step(case, GUIDES), [s.text for s in setup.shapes if s.has_text_frame])
                results = deck.slides[3 + i * 2]
                self.assertIn((SCREENS / f"{case.screen}.png").read_bytes(),
                              [s.image.blob for s in results.shapes if s.shape_type == MSO_SHAPE_TYPE.PICTURE])
                self.assertIn(case.answer, [s.text for s in results.shapes if s.has_text_frame])
                article, = [a for a in articles if case.question in a["direct_questions"]]
                self.assertIn("Sample answer: " + case.answer, article["content"])
                for name in case.files:
                    self.assertTrue((ASSETS / name).is_file(), name)

    def test_all_seven_decks_embed_the_captured_workflows(self):
        guides = json.loads(MANIFEST.read_text())["guides"]
        self.assertEqual(len(guides), len(GUIDES))
        all_exercises = {title for guide in GUIDES.values() for title, *_ in guide["slides"]}
        self.assertTrue(set(WORKFLOW_SCREENS) <= all_exercises)
        for guide in guides:
            with self.subTest(guide=guide["id"]):
                chapters = GUIDES.values() if guide["id"] == "start-here" else (GUIDES[guide["id"]],)
                expected = {
                    caption: (SCREENS / f"{filename}.png").read_bytes()
                    for chapter in chapters for title, *_ in chapter["slides"]
                    for filename, caption in WORKFLOW_SCREENS.get(title, [])
                }
                self.assertTrue(expected)
                deck = manuscript(guide["id"])
                self.assertEqual(len(deck.slides), guide["pageCount"])
                for slide in deck.slides:
                    texts = {shape.text for shape in slide.shapes if shape.has_text_frame}
                    for caption in texts & expected.keys():
                        self.assertIn("App screen capture from a local practice workspace. Sample data only.", texts)
                        self.assertIn(expected.pop(caption), [shape.image.blob for shape in slide.shapes
                                                              if shape.shape_type == MSO_SHAPE_TYPE.PICTURE])
                self.assertFalse(expected, expected.keys())

    def test_guide_setup_slides_match_the_sample_catalog(self):
        guides = json.loads(MANIFEST.read_text())["guides"]

        def setup_slides(guide):
            for slide in manuscript(guide["id"]).slides:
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
                catalog = set(guide.get("files", []) + guide.get("rolling", []))
                for name in filenames - catalog:
                    # A dated example must map to a rolling template and identify its Monday.
                    match = re.fullmatch(r"([\w-]+)-Monday-(\d{4}-\d{2}-\d{2})\.csv", name)
                    self.assertIsNotNone(match, name)
                    self.assertIn(match[1] + ".csv", guide.get("rolling", []))
                    monday = date.fromisoformat(match[2])
                    self.assertEqual(monday.weekday(), 0)

    def test_each_workflow_starts_with_a_current_sidebar_destination(self):
        guides = json.loads(MANIFEST.read_text())["guides"]
        shell = (ROOT / "apps/web/app/dashboard/dashboard-shell.tsx").read_text()
        sidebar = set(re.findall(r'href: "[^"]+",\s*label: "([^"]+)"', shell))
        for guide in guides:
            with self.subTest(guide=guide["id"]):
                chapters = GUIDES.values() if guide["id"] == "start-here" else (GUIDES[guide["id"]],)
                expected = {title: route for chapter in chapters for title, route, _, _ in chapter["slides"]}
                found = {}
                for slide in manuscript(guide["id"]).slides:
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
                "In the controls above the chart", "under Group by select Weekly", "Aggregate shows sum",
                "Under Scale, select Actual", "click Share link", "Under Recipients", "click Send email",
            )),
            ("customers", "Align sales on a dashboard by month", (
                "Under Source datasets, select square-product-lines.csv", "shopify-product-lines.csv",
                "set Date column to date", "Metrics or columns to include", "Monthly store and online sales", "Set Join by to Monthly", "Click Create joined dataset",
                "Scroll to Dataset Preview",
            )),
            ("customers", "Chart the joined monthly sales", (
                "Use Dashboard", "Open Dashboard", "Under Dataset, select the saved joined dataset",
                "Click Filters", "Date column", "Click Edit dashboard > Select Metrics",
                "click Done editing", "Start date to 2025-01-01",
            )),
        ):
            for guide in (guides[chapter], guides["start-here"]):
                with self.subTest(guide=guide["id"], exercise=title):
                    slide_text, = ["\n".join(texts) for slide in manuscript(guide["id"]).slides
                                   if title in (texts := [shape.text for shape in slide.shapes if shape.has_text_frame])]
                    navigation = ("Datasets > Join datasets",) if title.startswith("Align sales") else ("Dashboards > General Business Overview",)
                    if steps[0].startswith("Under Dataset"):
                        navigation += ("Use Dashboard", "Open Dashboard")
                    positions = [slide_text.index(label) for label in (*navigation, *steps)]
                    self.assertEqual(positions, sorted(positions))

    def test_forecast_guide_follows_one_complete_workflow(self):
        # A goal/test is only available after an outcome forecast is generated.
        # Check page order including screenshots, not just that all images exist.
        ordered = (
            "Forecast repair orders before testing overtime",
            "Choose Forecasts in Business Analysis",
            "Set up the weekly repair shop forecast",
            "Read the forecast before changing spending",
            "Read the latest actual and final forecast",
            "Jump to the chart from the Forecasts header",
            "Read historical orders and their forecast",
            "Find the forecast next step at the bottom",
            "Could extra overtime help us reach 108 orders?",
            "Choose a test week and an optional goal",
            "Enter the overtime test",
            "Keep the forecast outcome and week",
            "Map the overtime expense",
            "Read the overtime result and record a test",
            "Find the first increase estimated to reach 108 orders",
            "Read the test recommendation at the bottom",
            "Save and reopen a forecast with its spending test",
            "Save the forecast and test below the recommendation",
            "Reopen the saved forecast from the same page",
        )
        for guide in ("planning", "start-here"):
            pages = [[shape.text for shape in slide.shapes if shape.has_text_frame]
                     for slide in manuscript(guide).slides]
            positions = [next(i for i, page in enumerate(pages) if heading in page) for heading in ordered]
            self.assertEqual(positions, sorted(set(positions)))
            setup, goal, test = (pages[positions[ordered.index(title)]] for title in
                                 ("Forecast repair orders before testing overtime",
                                  "Could extra overtime help us reach 108 orders?", "Enter the overtime test"))
            self.assertIn("repair-shop-overtime-weekly.csv", "\n".join(setup))
            self.assertNotIn("Test extra spending", "\n".join(setup))
            self.assertIn("Forecast Trend", "\n".join(goal))
            self.assertIn("Preview budget", "\n".join(test))

    def test_budget_suggests_a_supported_test_at_the_same_total(self):
        reference = dict(SOURCE, data_grain="weekly")
        plan = BudgetDefinition(
            name="Workshop", outcome=dict(reference, metric_key="service_orders"),
            options=[dict(reference, metric_key="workshop_spend", name="Workshops"),
                     dict(reference, metric_key="partner_spend", name="Partnerships")],
            budget=8000, currency="CAD", start_date=MONDAY_ANCHOR + timedelta(days=7), weeks=4,
            comparable_spend_confirmed=True, business_context_confirmed=True,
        )
        result = build_plan({1: uploaded(None, "service-budget-allocation-weekly.csv")}, plan,
                            today=MONDAY_ANCHOR + timedelta(days=4))
        self.assertEqual(result["status"], "ready", result["checks"])
        self.assertEqual(round(sum(item["suggested"] for item in result["allocations"]), 2), 8000)
        self.assertEqual([(r["current"], r["suggested"]) for r in result["allocations"]],
                         [(3848.07, 4599.40), (4151.93, 3400.60)])
        estimate = result["estimate"]
        breakdown = result["result_breakdown"]
        self.assertEqual(round(estimate["usual_result"]), 4329)
        self.assertEqual(round(estimate["suggested_result"]), 4557)
        self.assertEqual(round(estimate["additional_result"]), 228)
        self.assertEqual(breakdown["basis"], "modeled_components")
        self.assertAlmostEqual(breakdown["usual"]["unallocated"]["amount"], 1111.6, places=1)
        self.assertEqual([round(row["amount"], 1) for row in breakdown["usual"]["expenses"]], [2554.9, 662.7])
        self.assertEqual([round(row["amount"], 1) for row in breakdown["suggested"]["expenses"]], [2861.9, 583.7])
        self.assertEqual([round(row["percent"], 1) for row in breakdown["usual"]["expenses"]], [59.0, 15.3])
        changes = [round(after["amount"] - before["amount"]) for before, after in
                   zip(breakdown["usual"]["expenses"], breakdown["suggested"]["expenses"])]
        self.assertEqual(changes, [307, -79])
        # The example is useful without having to read numbers off a screenshot.
        setup = "\n".join(shape.text for shape in manuscript("planning").slides[5].shapes if shape.has_text_frame)
        for phrase in ("Spending limits for Workshops (optional)", "Minimum spending for Workshops",
                       "Maximum spending for Workshops", "your own plan can have up to six"):
            self.assertIn(phrase, setup)
        for page, phrases in ((8, ("Move CAD 751.33", "Aim for about 228 extra orders", "Make it a four-week test")),
                              (9, ("Full expected contribution", "Not attributed to expenses", "Why the change could help")),
                              (10, ("Write down what success looks like", "Check the actual result"))):
            slide = manuscript("planning").slides[page - 1]
            text = [shape.text for shape in slide.shapes if shape.has_text_frame]
            for phrase in phrases:
                self.assertIn(phrase, text)

    def test_forecast_extra_spend_example_tests_one_change_at_a_time(self):
        reference = dict(SOURCE, data_grain="weekly")
        plan = BudgetDefinition(
            mode="extra_spending", outcome=dict(reference, metric_key="service_orders"),
            options=[dict(reference, metric_key="workshop_spend", name="Workshops"),
                     dict(reference, metric_key="partner_spend", name="Partnerships")],
            currency="CAD", start_date=MONDAY_ANCHOR + timedelta(days=7),
            weeks=1, comparable_spend_confirmed=True, business_context_confirmed=True,
        )
        result = build_plan({1: uploaded(None, "service-budget-allocation-weekly.csv")}, plan,
                            today=MONDAY_ANCHOR + timedelta(days=4))
        self.assertEqual(result["status"], "ready", result["checks"])
        self.assertEqual(result["recommended_option"], "Workshops")
        self.assertEqual(result["recommended_increase_pct"], 5)
        self.assertEqual([(row["increase_pct"], row["extra"], row["suggested_result"]) for row in result["scenarios"]],
                         [(5, 49.25, 1120.65), (10, 98.49, 1136.34), (20, 196.98, 1166.96),
                          (5, 53.13, 1108.78), (10, 106.27, 1112.79), (20, 212.54, 1120.6)])

    def test_repair_shop_overtime_walkthrough(self):
        ds, frame = uploaded(None, "repair-shop-overtime-weekly.csv")
        weeks = pd.to_datetime(frame["date"])
        self.assertEqual(len(weeks), 144)
        self.assertTrue(weeks.dt.dayofweek.eq(0).all() and weeks.diff().dropna().eq(timedelta(weeks=1)).all())
        self.assertEqual(set(frame["currency"]), {"CAD"})
        start = MONDAY_ANCHOR + timedelta(weeks=1)
        forecast = generate_forecast(frame, metric="service_orders", date_column="date", aggregation="weekly",
                                     aggregation_type="sum", period_filter="all")
        self.assertIn(str(start), forecast["forecast_periods"])
        next_week = forecast["forecast_periods"].index(str(start))
        self.assertAlmostEqual(forecast["forecast"][next_week], 93.9, places=1)
        # Imports shift the weekly dates. The chart must still have projections
        # for the newly dated sample, not only for the archived screenshot dates.
        shifted = frame.assign(date=weeks + timedelta(weeks=3))
        shifted_forecast = generate_forecast(shifted, metric="service_orders", date_column="date",
                                             aggregation="weekly", aggregation_type="sum", period_filter="all")
        self.assertEqual(shifted_forecast["forecast_periods"],
                         [str(date.fromisoformat(period) + timedelta(weeks=3)) for period in forecast["forecast_periods"]])
        self.assertEqual(len(shifted_forecast["forecast"]), len(forecast["forecast"]))
        ref = dict(SOURCE, data_grain="weekly")
        for goal in (None, 108, 111):
            with self.subTest(goal=goal):
                plan = BudgetDefinition(
                    mode="extra_spending", outcome=dict(ref, metric_key="service_orders"),
                    options=[dict(ref, metric_key="overtime_spend", name="Overtime")],
                    currency="CAD", start_date=start, weeks=1, outcome_goal=goal,
                    comparable_spend_confirmed=True, business_context_confirmed=True,
                )
                result = build_plan({1: (ds, frame)}, plan, today=MONDAY_ANCHOR + timedelta(days=4))
                self.assertEqual(result["status"], "needs_evidence" if goal == 111 else "ready", result["checks"])
                self.assertEqual(result["usual_result"], 99.59)
                expected = [(5, 401.25, 20.06, 102.07), (10, 401.25, 40.13, 104.48), (20, 401.25, 80.25, 109.14)]
                if goal == 108:
                    expected.insert(2, (17.51, 401.25, 70.26, 108.0))
                    self.assertEqual(result["result_breakdown"]["suggested"]["expenses"][0]["spend"], 471.51)
                    self.assertEqual(result["estimate"]["additional_result"], 8.41)
                self.assertEqual([(row["increase_pct"], row["current"], row["extra"], row["suggested_result"]) for row in result["scenarios"]],
                                 expected)
                self.assertEqual(result.get("recommended_increase_pct"), {None: 5, 108: 17.51, 111: None}[goal])

    def test_saved_match_can_be_used_in_both_linked_tools(self):
        for pack, kind, identity, files in (
            ("customers", "product", "sku", ("square-product-lines.csv", "shopify-product-lines.csv")),
            ("customers", "customer", "email", ("store-member-purchases.csv", "web-member-purchases.csv")),
            (None, "product", "sku", ("weekly-shop-counter.csv", "weekly-shop-web.csv")),
        ):
            with self.subTest(kind=kind, files=files):
                frames = [uploaded(pack, f, i) for i, f in enumerate(files, 1)]
                keys = {str(ds.id): [identity] for ds, _ in frames}
                resolution = build_entity_resolution(frames, kind, keys, approved_match_keys=[])
                ids = {entity["canonical_key"]: i for i, entity in enumerate(resolution["entities"], 1)}
                measures = {"Units sold": "quantity", "Net sales": "net_sales"} if kind == "product" else {}
                totals = [{"name": name, "columns": {key: col for key in keys}} for name, col in measures.items()]
                history, contract, _ = build_linked_entity_history(
                    frames, resolution, ids, {key: list(measures.values()) for key in keys},
                    dict.fromkeys(keys, "date"), metric_totals=totals)
                history, contract = compact_linked_entity_history(history, contract, keys, kind)
                ds = SimpleNamespace(id=3, file_name="Matched", source_type="entity_matching",
                                     source_config=json.dumps({"entity_type": kind, "entity_history": contract,
                                                               "selected_metric_columns": list(measures)}))
                public = public_linked_entity_history(history, contract)
                self.assertEqual(list(public.columns), ["record_date", "identity", "source_dataset", "match_status", *measures])
                self.assertTrue(public["record_date"].is_monotonic_increasing)
                common = dict(source=dict(dataset_id=3, date_column="record_date"), amounts_confirmed=True)
                if pack is None:
                    lines = pd.concat([data for _, data in frames])
                    expected = uploaded(None, "weekly-shop-targets.csv")[1].tail(84)
                    self.assertEqual(lines.groupby("date").quantity.sum().to_dict(), dict(zip(expected.date, expected.orders)))
                    for (_, data), counts in zip(frames, ((225, 244), (126, 136))):
                        self.assertEqual(tuple(data.groupby("date").quantity.sum().tail(14).to_numpy().reshape(2, 7).sum(axis=1)), counts)
                    window = weekly_context(MONDAY_ANCHOR)["window"]
                    report = dict(window=window, previous_window=previous_window(window))
                    setup = definition_adapter.validate_python(dict(common, kind="product_sales", date_range=window, total_name="Units sold"))
                    with patch("app.modules.performance.service.load_frames", return_value={3: (ds, history)}):
                        result = _comparison(None, "practice", "practice", setup, report, MONDAY_ANCHOR)
                    self.assertTrue(result["ready"], result)
                    total, *products = result["values"]
                    self.assertEqual((total["current"], total["previous"]), ("380", "351"))
                    self.assertEqual([(row["label"].lower(), row["current"]) for row in products],
                                     [("classic", "172"), ("seasonal", "122"), ("mini", "86")])
                    continue
                if kind == "product":
                    self.assertEqual((len(history), len(ids), resolution["matched_row_count"]), (64, 6, 51))
                    catalog = metric_catalog(ds, public)
                    self.assertEqual([metric["metric_key"] for metric in catalog["metrics"]], list(measures))
                    for total, col in measures.items():
                        self.assertEqual(public[total].sum(), sum(f[col].sum() for _, f in frames))
                    for total, col in measures.items():
                        span = dict(start="2025-01-02", end="2025-02-01")
                        result = calculate_growth({3: (ds, history)}, definition_adapter.validate_python(
                            dict(common, kind="product_sales", date_range=span, total_name=total)))
                        self.assertEqual(result["status"], "ready", result["product_sales"]["warnings"])
                        expected = sum(f.loc[f.date.between(*span.values()), col].sum() for _, f in frames)
                        self.assertEqual(sum(r["total"] for r in result["product_sales"]["products"]), expected)
                        if total == "Units sold":
                            self.assertEqual(expected, 186)
                            self.assertEqual([int(f.loc[f.date.between(*span.values()), col].sum()) for _, f in frames], [110, 76])
                else:
                    self.assertTrue(set(frames[0][1].order_id).isdisjoint(frames[1][1].order_id))
                    result = calculate_growth({3: (ds, history)}, definition_adapter.validate_python(dict(
                        common, kind="retention", date_range=dict(start="2025-01-01", end="2026-11-29"),
                        return_days=60, linked_order_columns={key: f"source_{key}__order_id" for key in keys})))
                    self.assertEqual(result["status"], "ready", result)
                    self.assertTrue(any(p["first"] == files[0] and p["next"] == files[1] and p["count"] > 0
                                        for p in result["retention_paths"]))

    def test_multi_source_return_matches_combined_sales_export(self):
        files = ("paid-social-sales.csv", "paid-search-sales.csv", "meta-ads-daily.csv", "google-ads-daily.csv")
        frames = {i: uploaded("commerce", f, i) for i, f in enumerate(files, 1)}
        setup = self.financial_setup("return", None, "net_sales", ["spend"])
        setup["items"][0].update(additional_revenue=[dict(SOURCE, dataset_id=2, metric_key="net_sales")],
                                 costs=[dict(dataset_id=3, date_column="date_start", metric_key="spend"),
                                        dict(SOURCE, dataset_id=4, metric_key="cost")])
        def run(frames, payload):
            return calculate(frames, definition_adapter.validate_python(dict(payload, amounts_confirmed=True)))
        separate = run(frames, setup)
        combined = run({1: uploaded("commerce", "sales-by-channel.csv")},
                       self.financial_setup("return", None, "net_sales", ["spend"]))
        self.assertEqual(separate["status"], "ready", separate)
        self.assertEqual(len(separate["rows"]), 1)
        self.assertEqual(len(combined["rows"]), 1)
        actual, expected = separate["rows"][0], combined["rows"][0]
        for field in ("revenue", "costs"):
            self.assertAlmostEqual(actual[field], expected[field], places=2)
        self.assertEqual(actual["return_per_dollar"], expected["return_per_dollar"])

    def test_new_shop_retention_before_and_after_follow_up(self):
        name = "new-shop-purchases.csv"
        guide = next(g for g in json.loads(MANIFEST.read_text())["guides"] if g["id"] == "customers")
        self.assertIn(name, guide["files"])
        with ZipFile(ASSETS / guide["samples"]) as archive:
            self.assertEqual(archive.read(name), (ASSETS / name).read_bytes())
        frames = {1: uploaded(None, name)}
        for end, status, expected in [
            ("2026-09-10", "needs_data", [0, 0, None, 10]),
            ("2026-10-11", "ready", [10, 5, 50, 0]),
        ]:
            with self.subTest(end=end):
                setup = definition_adapter.validate_python(dict(
                    kind="retention", source=SOURCE, customer_column="customer_id", order_column="order_id",
                    date_range=dict(start="2026-09-01", end=end), return_days=30, amounts_confirmed=True,
                ))
                result = calculate_growth(frames, setup)
                self.assertEqual(result["status"], status)
                self.assertEqual([item["value"] for item in result["highlights"]], expected)

    def test_finance_sales_and_customer_examples(self):
        cases = [
            ("customers", "square-customer-purchases.csv", dict(kind="retention", source=SOURCE,
                customer_column="customer_id", order_column="order_id", return_days=60,
                date_range=dict(DATE_RANGE, start="2025-01-01"))),
            ("customers", "hubspot-enquiry-cohorts.csv", dict(kind="conversion", source=SOURCE,
                date_range=dict(start="2026-08-01", end="2026-09-30"), group_column="lead_source",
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
                if payload["kind"] == "cashflow":
                    row = result["rows"][0]
                    self.assertEqual([row[key] for key in ("baseline_incoming", "baseline_outgoing", "baseline",
                                                           "incoming", "outgoing", "balance")],
                                     [2600, 2500, 2100, 0, 3000, -1000])
                    late_only = runner({1: uploaded(pack, filename)}, definition.model_copy(update={"cost_change_percent": 0}))
                    self.assertEqual(late_only["rows"][0]["balance"], -500)
                elif payload["kind"] == "retention":
                    self.assertEqual([h["value"] for h in result["highlights"]], [213, 111, 52.11, 20])
                elif payload["kind"] == "conversion":
                    self.assertEqual([sum(r[f"step_{i}"] for r in result["rows"]) for i in range(3)],
                                     [1923, 850, 505])
                    self.assertIn("2026-06-01 to 2026-07-31", result["headline"])
                    self.assertIn("532 of 1,988", result["headline"])
                    self.assertIn("down 0.5 percentage points", result["headline"])
                elif filename == "sales-by-channel.csv":
                    rows = {r["name"]: r for r in result["rows"]}
                    self.assertEqual(round(rows["Search campaign"]["return_per_dollar"], 2), 4.42)
                    self.assertEqual(round(rows["Paid social"]["return_per_dollar"], 2), 3.23)
                    self.assertAlmostEqual(rows["Search campaign"]["revenue"], 252061.32, places=2)
                    self.assertEqual(rows["Search campaign"]["costs"], 57064)
                elif payload["kind"] == "profit":
                    self.assertEqual({r["name"]: (r["money_left"], r["margin_percent"]) for r in result["rows"]},
                                     {"Repair service": (156847, 60.91), "Starter kit": (44028, 20.69)})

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

    def test_shop_visits_walkthrough_from_one_source_to_two(self):
        files = ("north-shop-door-counts.csv", "lightspeed-x-north-orders.csv")
        frames = {i: uploaded("storefront", name, i) for i, name in enumerate(files, 1)}
        metrics = [dict(dataset_id=i, metric_key=key, date_column="date", aggregation="sum")
                   for i, key in enumerate(("store_visits", "orders"), 1)]
        for count, scope in ((1, "single"), (2, "multi")):
            with self.subTest(scope=scope):
                definition = ReportDefinition(name="North Shop visits", business_question="How many visits were recorded?",
                                              scope=scope, metrics=metrics[:count], grain="weekly",
                                              date_range=dict(start="2026-11-23", end="2026-11-29"),
                                              metric_targets=[dict(dataset_id=1, metric_key="store_visits", value=1000, direction="at_least")],
                                              include_relationships=False)
                report = build_report({i: frames[i] for i in range(1, count + 1)}, definition.model_dump(mode="json"))
                self.assertEqual(report["status"], "ready")
                visits = report["metrics"][0]
                self.assertEqual((visits["previous_value"], visits["change_percent"]), (1000, 20))
                self.assertEqual([m["value"] for m in report["metrics"]], [1200, 442][:count])
                target, = report["metric_target_assessments"]
                self.assertEqual((target["actual"], target["value"], target["status"]), (1200, 1000, "met"))
                if count == 2:
                    self.assertEqual(report["metrics"][1]["previous_value"], 447)
        # Add to workspace imports the individual CSV, not the chapter ZIP.
        with ZipFile(ASSETS / "decisionate-storefront-samples.zip") as archive:
            for name in files:
                self.assertEqual((ASSETS / name).read_bytes(), archive.read(name))

    def test_staffing_guide_has_saved_pre_change_timing_and_a_distinct_control(self):
        files = ("north-shop-staff-hours.csv", "north-shop-staffing-orders.csv", "lightspeed-r-lake-orders.csv")
        keys = [
            dict(dataset_id=i, metric_key=metric)
            for i, metric in enumerate(("staff_hours_quantity", "orders", "orders"), 1)
        ]
        refs = [dict(key, date_column="date", aggregation="sum") for key in keys]
        frames = {i: uploaded("storefront", name, i) for i, name in enumerate(files, 1)}
        defaults = dict(name="Shop staffing check", business_question="Do more staff hours come before more orders?",
                        grain="weekly", include_ai_analysis=False)
        definition = ReportDefinition(
            **defaults, metrics=refs[:2], date_range=dict(start=HISTORY_START, end=CHANGE_DATE - timedelta(days=1)),
            lag=dict(enabled=True, maximum=4),
            relationship_roles=dict(outcome=keys[1], inputs=[keys[0]]),
        ).model_dump(mode="json")
        report = build_report({i: frames[i] for i in (1, 2)}, definition)
        finding, = report["findings"]
        self.assertEqual(finding["timing_validation"]["status"], "supported", finding)
        self.assertEqual(finding["lag"], 1)

        # Resolve timing from the saved report, as a decision created from its preview would.
        decision = SimpleNamespace(recommendation_context=json.dumps(dict(evidence_kind="business_report", report_id="practice")))
        db = Mock()
        db.get.return_value = SimpleNamespace(id="practice", workspace_id="practice", snapshot=json.dumps(report))
        with patch("app.modules.reports.impact_timing.authorize_datasets"):
            timing = decision_timing(db, decision, keys[1], "owner", "practice")
        self.assertEqual(timing["status"], "supported", timing)
        assessment = ReportDefinition(
            **defaults, metrics=refs[1:], date_range=dict(start=HISTORY_START, end=HISTORY_END), include_relationships=False,
            impact=dict(decision_id=1, change="Add staff at North Shop", change_date=CHANGE_DATE,
                        outcome=keys[1], comparison=keys[2], comparison_reason="Lake Shop kept the same staffing policy.",
                        comparison_unaffected=True, other_changes="none_known", timing_evidence=timing),
        ).model_dump(mode="json")
        result = build_report({i: frames[i] for i in (2, 3)}, assessment)["impact_analysis"]
        self.assertEqual(result["status"], "estimated", result)
        self.assertEqual(result["estimate"]["verdict"], "helped", result)

    def test_weekly_shop_examples_at_capture_and_after_a_date_refresh(self):
        for name in GUIDES["planning"]["rolling"]:
            self.assertEqual(metric_catalog(*uploaded(None, name))["date_columns"], ["date"], name)
        # Retention cannot count purchases in the future. Exercise another
        # completed period here; the browser tests also shift forward to 2028.
        for shift in (timedelta(), timedelta(weeks=-68)):
            anchor = MONDAY_ANCHOR + shift
            window = weekly_context(anchor, "UTC")["window"]
            frames = shop_files()
            daily = frames[1][1]
            targets = uploaded(None, "weekly-shop-targets.csv")[1]
            totals = uploaded(None, "weekly-shop-forecast.csv")[1]
            self.assertEqual(totals.date.tolist(), targets.date.iloc[::7].tolist())
            self.assertEqual(totals.orders.tolist(), targets.orders.to_numpy().reshape(-1, 7).sum(axis=1).tolist())
            self.assertEqual(totals.orders.iloc[-1], 380)
            refreshed = totals.copy()
            refreshed["date"] = (pd.to_datetime(totals.date) + shift).dt.strftime("%Y-%m-%d")
            forecast = generate_forecast(refreshed, metric="orders", date_column="date",
                                         aggregation="weekly", aggregation_type="sum", projection_only=True)
            self.assertEqual(forecast["forecast_periods"], [str(anchor + timedelta(weeks=i)) for i in range(4)])
            self.assertEqual(len(daily), 148 * 7)
            for column in ("date", "net_sales", "orders"):
                self.assertEqual(daily[column].tolist(), targets[column].tolist())
            self.assertEqual(daily.inventory_cost.iloc[-14:-7].sum(), 4914)
            self.assertEqual(daily.inventory_cost.iloc[-7:].sum(), 6080)
            for _, data in frames.values():
                data["date"] = (pd.to_datetime(data.date) + shift).dt.strftime("%Y-%m-%d")
            tools = [dict(kind=kind, setup_id="practice-" + kind) for kind in shop_setups(anchor)]
            report = dict(definition=dict(weekly_tools=tools, metrics=[], reporting_timezone="UTC"),
                          window=window, previous_window=previous_window(window), intelligence={}, recommendations=[])
            add_shop_comparisons(report, frames, anchor)
            self.assertTrue(all(row["ready"] for row in report["weekly_results"]), report)
            results = {row["kind"]: row["values"] for row in report["weekly_results"]}
            self.assertEqual([results["profit"][0][week].split(" left")[0] for week in ("current", "previous")],
                             ["CAD 3,450.00", "CAD 4,367.00"])
            self.assertIn("5.24 per dollar (CAD 11,780.00 sales / CAD 2,250.00 spent)", results["return"][0]["current"])
            self.assertIn("6.80 per dollar (CAD 10,881.00 sales / CAD 1,600.00 spent)", results["return"][0]["previous"])
            self.assertEqual([results["conversion"][-1][week] for week in ("current", "previous")], ["27.14%", "27.86%"])
            setup = definition_adapter.validate_python(shop_setups(anchor)["conversion"])
            standalone = calculate_growth({1: frames[1]}, setup)
            self.assertIn("380 of 1,400", standalone["headline"])
            self.assertIn("351 of 1,260", standalone["headline"])
            self.assertEqual(standalone["rows"][0]["rate_change"], -0.71)
            self.assertEqual([results["retention"][0][week] for week in ("current", "previous")],
                             ["28 of 70 (40.0%)", "21 of 70 (30.0%)"])
            self.assertEqual([row["current"] for row in results["cashflow"]], ["CAD 4,500.00", "CAD 1,000.00", "CAD 500.00"])

    def test_four_week_saved_performance_can_be_used_with_two_weekly_analyses(self):
        for shift in (timedelta(), timedelta(weeks=3)):
            anchor = MONDAY_ANCHOR + shift
            frames = shop_files()
            for _, data in frames.values():
                data["date"] = (pd.to_datetime(data.date) + shift).dt.strftime("%Y-%m-%d")
            original = ReportDefinition(
                name="Shop performance - last 4 weeks", business_question="How did sales change?",
                scope="single", metrics=[dict(SOURCE, metric_key=key, aggregation="sum") for key in ("orders", "net_sales")],
                grain="weekly", date_range={"start": str(anchor - 4 * timedelta(weeks=1)), "end": str(anchor - timedelta(days=1))},
                include_relationships=False, include_anomalies=False,
            ).model_dump(mode="json")
            saved = build_report({1: frames[1]}, original)
            self.assertEqual([metric["value"] for metric in saved["metrics"]], [1410, 43710])
            window = weekly_context(anchor, "UTC")["window"]
            weekly = dict(weekly_settings_copy(original), date_range=window, reporting_timezone="UTC",
                          weekly_tools=[dict(kind=kind, setup_id="practice-" + kind) for kind in ("profit", "return")])
            report = build_report({1: frames[1]}, weekly, history_anchor=anchor, summary_grain="daily")
            self.assertEqual([metric["value"] for metric in report["metrics"]], [380, 11780])
            report["intelligence"] = build_intelligence(report)
            add_shop_comparisons(report, frames, anchor)
            results = {row["kind"]: row["values"] for row in report["weekly_results"]}
            self.assertIn("CAD 3,450.00 left", results["profit"][0]["current"])
            self.assertIn("5.24 per dollar", results["return"][0]["current"])
            self.assertEqual(saved["window"], original["date_range"])

    def test_timing_example_in_performance_and_weekly_reports(self):
        frames = {i: uploaded(None, f"shop-{kind}-timing.csv", i) for i, kind in enumerate(("sales", "spending"), 1)}
        anchor = MONDAY_ANCHOR
        outcome = dict(dataset_id=1, metric_key="net_sales")
        for keys in (["search_spend", "social_spend"], ["restock_spend"]):
            inputs = [dict(dataset_id=2, metric_key=key) for key in keys]
            setup = ReportDefinition(
                name="Timing", business_question="Do the expenses lead sales?",
                metrics=[dict(ref, date_column="date", aggregation="sum") for ref in (outcome, *inputs)],
                grain="weekly", date_range=dict(start=str(anchor - timedelta(weeks=4)), end=str(anchor - timedelta(days=1))),
                relationship_roles=dict(outcome=outcome, inputs=inputs),
                lag=dict(enabled=True, maximum=4), include_anomalies=False,
            ).model_dump(mode="json")
            weekly = dict(weekly_settings_copy(setup), date_range=weekly_context(anchor, "UTC")["window"], reporting_timezone="UTC")
            for report in (build_report(frames, setup), build_report(frames, weekly, history_anchor=anchor,
                           summary_grain="daily", relationship_history_end=str(anchor - timedelta(days=8)),
                           include_whole_week=True, weekly_intelligence=True)):
                model = report["input_analysis"]["regression"]
                if len(keys) == 1:
                    self.assertIn("later spending", model["reason"])
                    self.assertNotIn("inputs", model)
                else:
                    breakdown = model["revenue_breakdown"]
                    self.assertEqual(breakdown["status"], "ready", breakdown)
                    self.assertEqual([(row["lag_start"], row["lag"]) for row in breakdown["expenses"]], [(1, 1), (2, 4)])

    def test_recorded_and_modeled_sales_use_the_same_ledger_after_import(self):
        for anchor in (MONDAY_ANCHOR, MONDAY_ANCHOR - timedelta(weeks=68)):
            with self.subTest(anchor=anchor):
                frames, channels, combined = attribution_reports(anchor)
                sales, spend = frames[1][1], frames[2][1]
                self.assertEqual(len(sales), 148 * 7)
                self.assertTrue(sales.date.equals(spend.date))
                self.assertTrue(sales.net_sales.eq(sales.filter(regex="_revenue$").sum(axis=1)).all())
                week = sales.tail(7).sum(numeric_only=True)
                self.assertEqual([week.organic_search_revenue, week.untracked_revenue], [3388, 559])
                recorded = channels["revenue_breakdown"]
                self.assertEqual(recorded["kind"], "recorded")
                self.assertEqual({r["name"]: r["amount"] for r in recorded["channels"]}, {"Search": 4678, "Social": 4134})
                self.assertEqual(recorded["unallocated"]["amount"], 3947)
                self.assertEqual(recorded["observed"], 12759)
                self.assertEqual(combined["rows"][0]["costs"], 1428)
                self.assertAlmostEqual(combined["rows"][0]["return_per_dollar"], 8.93, places=2)

                outcome = dict(dataset_id=1, metric_key="net_sales")
                inputs = [dict(dataset_id=2, metric_key=key) for key in ("search_spend", "social_spend")]
                original = ReportDefinition(
                    name="Shop revenue", business_question="Which expenses precede sales?",
                    metrics=[dict(ref, date_column="date", aggregation="sum") for ref in (outcome, *inputs)],
                    grain="weekly", date_range=dict(start=str(anchor - timedelta(weeks=4)), end=str(anchor - timedelta(days=1))),
                    relationship_roles=dict(outcome=outcome, inputs=inputs),
                    lag=dict(enabled=True, maximum=4), include_anomalies=False,
                ).model_dump(mode="json")
                window = weekly_context(anchor, "UTC")["window"]
                weekly = dict(weekly_settings_copy(original), date_range=window, reporting_timezone="UTC")
                saved = build_report(frames, original)
                preview = build_report(frames, weekly, history_anchor=anchor, summary_grain="daily",
                                       relationship_history_end=str(anchor - timedelta(days=8)),
                                       include_whole_week=True, weekly_intelligence=True)
                self.assertEqual(saved["input_analysis"]["regression"]["revenue_breakdown"]["observed"], 51050)
                for result in (combined["revenue_breakdown"], preview["input_analysis"]["regression"]["revenue_breakdown"]):
                    self.assertEqual(result["status"], "ready", result)
                    self.assertEqual(result["window"], window)
                    self.assertEqual(result["basis"], "modeled_components")
                    self.assertEqual([row["lag"] for row in result["expenses"]], [1, 1])
                    self.assertEqual(result["observed"], recorded["observed"])
                    self.assertAlmostEqual(result["allocated"]["amount"], 6807, delta=1)
                    self.assertAlmostEqual(result["unallocated"]["amount"], 5952, delta=1)
                    self.assertEqual([round(row["amount"]) for row in result["expenses"]], [3121, 3686])
                    self.assertAlmostEqual(result["baseline"]["amount"] + result["unexplained"]["amount"],
                                           result["unallocated"]["amount"])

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
        self.assertEqual([r["status"] for r in results], ["met", "met"])
        self.assertEqual([float(frames[1][1][key].tail(7).sum()) for key in ("orders", "net_sales")],
                         [380, 11780])
        single = definition.model_copy(update={"metrics": definition.metrics[:2]}).model_dump(mode="json")
        report = build_report({1: frames[1]}, single)
        self.assertEqual(report["dataset_count"], 1)
        self.assertEqual(assess_weekly_targets(targets, report["metrics"], {}), results)


if __name__ == "__main__":
    unittest.main(verbosity=2)
