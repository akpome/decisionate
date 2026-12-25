"""Publish the integrated-business practice ZIPs, PDFs and support article."""

from PIL import Image
from pptx import Presentation
from pptx.util import Inches

from business_packs import CASES, PACKS, START, END, samples
from business_results import answer, next_step, solve
from build import (ASSETS, ROOT, SCREENS, BLUE, BLUE_TEXT, MUTED, TEAL, WASH, WHITE,
                   SAMPLES_URL, csv_bytes, exercise, label, link_to_slide, publish_pdf,
                   rectangle, slide_base, workflow_screen, zip_files)


REVISION = 12
SAMPLES_REVISION = 1
ARTICLE = ROOT / "docs/knowledge-base/customer/connected-business-examples.md"
SETUP_SCREENS = {"maple-profit", "cedar-forecast", "harbour-cash"}
LIVE_SOURCE_NOTES = {
    "online-retail": "Use completed Shopify sales once. Reconcile Stripe collections/fees separately. Prepare a QuickBooks cost total excluding fees and ads already selected. For Google Ads, use campaign filters or separate non-overlapping campaign exports.",
    "local-retail": "Use completed Lightspeed sales and QuickBooks costs excluding ads. Filter Profile metric rows to direction requests, or prepare a separate column. Identify LIA from the actual campaign scope; a name alone cannot split a mixed campaign.",
    "service-retail": "Use either Square sales totals or purchase detail, not both as revenue. Prepare Xero cost and expected-payment schedules separately. Use Meta's reported conversion value only with its own spend; check account currency before comparing.",
}


def case_start(pack):
    return f"Open Datasets > Sample datasets > {pack.title}. Click Add to workspace beside the files named below; wait for Added. Start a new analysis for each question."


FOLLOW_UP = (
    ("Keep the evidence", "First complete one of this guide's questions and leave its result open. Enter a descriptive report name and click Save report below the results. Keep results you want to revisit."),
    ("Record one measurable action", "Click Create decision. Enter What will you change?, What result do you want?, Planned start and Review on when available. Include the test cost, success measure and stop condition in the action and expected result."),
    ("Review your actual result", "Open Decisions in the sidebar after the test and review its outcome. Compare actual revenue or orders, expense and contribution with the baseline. An observed improvement is not automatically caused by the test."),
    ("Set up a live weekly review", "Use current data, not these fixed-date files. In Weekly Reports > Report setup select Performance Insights and other needed analyses. Choose their Saved reports from live data. For Performance Insights you can also leave its saved report unselected and use Add dataset. Preview before saving or scheduling."),
)


def make_business_deck(pack, logo, results):
    deck = Presentation()
    deck.slide_width, deck.slide_height = Inches(13.333), Inches(7.5)
    deck.core_properties.author = "Decisionate"
    deck.core_properties.title = pack.title
    deck.core_properties.subject = "Worked small-business questions using synthetic, connected histories"
    cover = slide_base(deck, logo, 1, "Connected business examples")
    rectangle(cover, .66, 1.20, 12, 4.83, BLUE)
    label(cover, "SMALL BUSINESS PRACTICE GUIDE", 1.04, 1.78, 10.9, .38, size=15, tone=WHITE, bold=True)
    label(cover, pack.title, 1.04, 2.35, 11.0, 1.75, size=34, tone=WHITE, bold=True)
    label(cover, pack.summary, 1.04, 4.48, 10.9, .76, size=21, tone=WHITE)
    link = label(cover, "Open Datasets > Sample datasets", .66, 6.29, 12, .34, size=17, tone=BLUE_TEXT, bold=True)
    link.paragraphs[0].runs[0].hyperlink.address = SAMPLES_URL
    label(cover, "Fictional records, real calculations. Use a practice workspace, not live business data.", .66, 6.70, 12, .25, size=13, tone=MUTED)

    inventory = slide_base(deck, logo, 2, "Sample data")
    label(inventory, "One business, connected records", .66, 1.04, 12, .53, size=30, bold=True)
    label(inventory, pack.description, .66, 1.68, 12, 1.05, size=16, tone=MUTED)
    for i, (name, description) in enumerate(pack.files):
        y = 2.74 + i * .64
        rectangle(inventory, .66, y, 12, .63, WASH if i % 2 == 0 else WHITE)
        label(inventory, name, .78, y+.10, 4.59, .46, size=14, bold=True)
        label(inventory, description, 5.45, y+.10, 7.08, .47, size=14)
    label(inventory, f"Historical records: {START} to {END}. The cash schedule, if included, is future-dated relative to those records.",
          .66, 6.18, 12, .36, size=13, tone=TEAL, bold=True)
    label(inventory, "Fixed dates. Use the guide's dates, not today's default range. Values are CAD; CSV monetary fields are major units.",
          .66, 6.63, 12, .34, size=13, tone=MUTED)

    index = slide_base(deck, logo, 3, "Choose a question")
    label(index, "What do you need to decide?", .66, 1.10, 12, .63, size=32, bold=True)
    label(index, "Click a question to open its workflow and worked answer.", .66, 1.86, 12, .38, size=17, tone=MUTED)
    for i, case in enumerate(c for c in CASES if c.pack == pack.id):
        result = results[case.id]
        exercise(deck, logo, len(deck.slides)+1, "Set up the analysis", case.question, case_start(pack), case.steps,
                 case.limit, title_size=23, body_size=13)
        link = label(index, case.question, 1.22, 2.45+i*.73, 11.32, .58, size=18, tone=BLUE_TEXT)
        label(index, f"{i+1:02}", .68, 2.49+i*.73, .48, .32, size=15, bold=True)
        link_to_slide(link.paragraphs[0].runs[0], index, deck.slides[-1])
        if case.id in SETUP_SCREENS:
            workflow_screen(deck, logo, "Set up the analysis", case.id + "-setup", "Check the selected sources and settings")
        slide = slide_base(deck, logo, len(deck.slides)+1, "Worked answer")
        label(slide, case.question, .66, 1.04, 12, .85, size=25, bold=True)
        path = SCREENS / f"{case.id}.png"
        with Image.open(path) as shot:
            scale = min(7.50 / shot.width, 4.65 / shot.height)
            w, h = shot.width * scale, shot.height * scale
        slide.shapes.add_picture(str(path), Inches(.66 + (7.50-w)/2), Inches(1.96 + (4.65-h)/2), width=Inches(w))
        label(slide, "Decisionate screen capture from this fictional dataset pack.", .66, 6.65, 7.5, .34, size=12, tone=MUTED)
        label(slide, "What the sample shows", 8.44, 1.91, 4.22, .34, size=18, bold=True, tone=TEAL)
        label(slide, answer(case, result), 8.44, 2.36, 4.22, 1.86, size=15)
        label(slide, "What to do next", 8.44, 4.26, 4.22, .34, size=18, bold=True, tone=TEAL)
        label(slide, next_step(case, result), 8.44, 4.72, 4.22, 2.03, size=15)
        if case.id == "maple-forecast":
            workflow_screen(deck, logo, "Worked answer", "maple-forecast-inputs", "Compare the modeled input contributions")
            workflow_screen(deck, logo, "Worked answer", "maple-forecast-revenue-breakdown", "Read modeled and unallocated revenue")
        if case.id == "maple-blended":
            workflow_screen(deck, logo, "Worked answer", "maple-blended-revenue-breakdown", "Reconcile full modeled contributions with recorded sales")
    exercise(deck, logo, len(deck.slides)+1, "Apply to your business", "Turn the result into a decision", "Business Analysis > your completed preview", FOLLOW_UP,
             "The archived practice files do not advance with the calendar. Use fresh live data for your ongoing weekly reports.", body_size=13)
    exercise(deck, logo, len(deck.slides)+1, "Apply to your business", "Replace the examples with your own records", "Connections > Connection sources", (
        ("Connect or upload", "Click Add beside an available source. Open Configure added connections and follow the provider-specific authorization and account selection. For prepared exports, use Datasets > Add data."),
        ("Sync and inspect", "Click Sync now or use Advanced date range and Sync selected range. In Datasets, open the synced file and verify date coverage, currency, selected metrics and the level of each row."),
        ("Prepare equivalent measures", LIVE_SOURCE_NOTES[pack.id]),
        ("Repeat a question", "Open the matching analysis, select your real source columns and a complete common date range, then preview. Check that sales and costs are non-overlapping before confirming them."),
    ), "Connector availability and source schema vary. Prepared cost, attribution or cash schedules are not automatically created by connecting an account.", body_size=13)
    return deck


def pack_readme(pack, rows):
    lines = [f"# {pack.title}", "", pack.description, "", "Synthetic, prepared CSV exports, not an exact provider API schema or real transactions.",
             "Import individual CSVs in a practice workspace. Never mix these with live records. Do not upload the ZIP itself.",
             "All money is in CAD major units. Dates are fixed; select the dates in the guide.",
             "If a metric is not available, review its selection on the Dataset Details page.", "", "## Files"]
    for name, description in pack.files:
        records = rows[name]
        key = next(key for key in records[0] if "date" in key)
        lines += ["", f"### {name}", description, f"{len(records):,} rows, {records[0][key]} to {records[-1][key]}.",
                  "Columns: " + ", ".join(records[0]) + "."]
    lines += ["", "## Questions", *[f"- {case.question}" for case in CASES if case.pack == pack.id], ""]
    return "\n".join(lines).encode()


def publish_business_packs(logo, *, write_samples=True):
    histories = samples()
    results = {case.id: solve(case, histories[case.pack]) for case in CASES}
    article = ["# Connected business examples", "", "Three fictional but coherent small businesses use different combinations of sources. "
               "Open Help & Support > Step-by-step product guides > Guides by business and connected tools. "
               "Use Datasets > Sample datasets to add the corresponding files. These answers are computed from the examples, not from your account.", "",
               "Import only files needed for each question; use the fixed dates below. All amounts are CAD major units. "
               "These are prepared CSV exports, not raw connector schemas or a promise of provider data availability.", ""]
    entries = []
    for pack in PACKS:
        archive = f"decisionate-{pack.id}-samples-r{SAMPLES_REVISION}.zip"
        names = [name for name, _ in pack.files]
        if write_samples:
            rows = histories[pack.id]
            files = {name: csv_bytes(rows[name]) for name in names}
            (ASSETS / archive).write_bytes(zip_files({"README.md": pack_readme(pack, rows), **files}))
            for name, data in files.items():
                (ASSETS / name).write_bytes(data)
        document = publish_pdf(make_business_deck(pack, logo, results), f"decisionate-{pack.id}-r{REVISION}")
        entries.append(dict(id=pack.id, title=pack.title, summary=pack.summary, files=names, samples=archive, **document))
        article += [f"## {pack.title}", "", pack.description, "", case_start(pack), "",
                    *[f"- {name}: {description}" for name, description in pack.files], "", "For your own records: " + LIVE_SOURCE_NOTES[pack.id], ""]
        for case in (case for case in CASES if case.pack == pack.id):
            result = results[case.id]
            article += [f"## {case.question}", "", f"Use {pack.title} in Sample datasets. Add: {', '.join(case.files)}.", "",
                        *[f"{i}. {body}" for i, (_, body) in enumerate(case.steps, 1)], "",
                        "Sample answer: " + answer(case, result), "", "Next step: " + next_step(case, result), "", case.limit, ""]
    article += ["## Turn the result into a decision", "", *[f"{i}. {body}" for i, (_, body) in enumerate(FOLLOW_UP, 1)], "",
                "The archived sample files do not advance with the calendar. Use current connected or uploaded records for recurring Weekly Reports.", ""]
    ARTICLE.write_text("\n".join(article), encoding="utf-8")
    return entries
