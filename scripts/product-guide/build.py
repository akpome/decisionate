"""Build the PDF guides and Datasets samples from synthetic sources."""

import argparse
import csv
import json
import subprocess
from io import BytesIO, StringIO
from itertools import groupby
from pathlib import Path
from shutil import move
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

import openpyxl
import pyarrow as pa
import pyarrow.parquet as parquet
from PIL import Image
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.opc.constants import RELATIONSHIP_TYPE as RT
from pptx.util import Inches, Pt

from content import GUIDES, SOURCE_FILES, WORKFLOW_EXPLANATIONS, WORKFLOW_SCREENS
from owner_cases import CASES, import_step
from practice_data import MONDAY_ANCHOR, samples

ROOT = Path(__file__).resolve().parents[2]
VERSION = "v4"
GUIDE_REVISION = 15
GUIDE_REVISIONS = {"start-here": 95, "commerce": 42, "storefront": 34, "source-formats": 24, "customers": 49, "finance": 25, "planning": 58}
SCREENS = Path(__file__).with_name("screens")
ASSETS = ROOT / f"apps/web/public/practice-library/{VERSION}"
MANIFEST = ROOT / "apps/web/features/support/practice-library.generated.json"
SAMPLES_URL = "https://app.decisionate.ca/datasets#sample-datasets"
OWNER_ARTICLE = ROOT / "docs/knowledge-base/customer/owner-questions.md"
OWNER_TITLE = "Everyday business questions"
OWNER_SUMMARY = "Nine decisions for a shop or service business. Work through the numbers, then choose a practical next step."
INK, MUTED, RULE, WHITE = "111827", "475569", "E5E7EB", "FFFFFF"
BLUE, BLUE_TEXT, TEAL = "2563EB", "1D4ED8", "0F766E"
WASH, CHIP = "F9FAFB", "EFF6FF"


def csv_bytes(rows):
    output = StringIO(newline="")
    writer = csv.DictWriter(output, fieldnames=list(rows[0]), lineterminator="\n")
    writer.writeheader()
    writer.writerows(rows)
    return output.getvalue().encode()


def extra_formats(rows):
    workbook = openpyxl.Workbook()
    sheet = workbook.active
    sheet.title = "Service tickets"
    sheet.append(list(rows[0]))
    for row in rows:
        sheet.append(list(row.values()))
    for cell in sheet["A"][1:]:
        cell.number_format = "yyyy-mm-dd"
    excel = BytesIO()
    workbook.save(excel)
    table = pa.Table.from_pylist(rows)
    binary = BytesIO()
    parquet.write_table(table, binary)
    result = {
        "service-tickets.xlsx": excel.getvalue(),
        "service-tickets.parquet": binary.getvalue(),
        "service-tickets.json": (json.dumps(rows, indent=2, default=str) + "\n").encode(),
    }
    for key, date_type, text_type in (
        ("postgresql", "DATE", "VARCHAR(40)"),
        ("mysql", "DATE", "VARCHAR(40)"),
        ("sql-server", "DATE", "NVARCHAR(40)"),
    ):
        values = ",\n".join(f"  ('{row['date']}', '{row['team']}', {row['tickets_quantity']})" for row in rows)
        result[key + ".sql"] = (
            "-- Fictional data. Run CREATE and INSERT only in a new test database.\n"
            f"CREATE TABLE practice_service_tickets (service_date {date_type}, team {text_type}, tickets_quantity INT);\n"
            f"INSERT INTO practice_service_tickets (service_date, team, tickets_quantity) VALUES\n{values};\n\n"
            "-- After setup, give the connector only the read-only query below.\n"
            "SELECT service_date AS date, team, tickets_quantity FROM practice_service_tickets\n"
            "ORDER BY service_date, team;\n"
        ).encode()
    return result


def zip_files(files):
    output = BytesIO()
    with ZipFile(output, "w", compression=ZIP_DEFLATED) as archive:
        for name, data in files.items():
            info = ZipInfo(name)
            info.compress_type = ZIP_DEFLATED
            info.external_attr = 0o100644 << 16
            archive.writestr(info, data)
    return output.getvalue()


def practice_readme(case, rows, extras):
    content = [
        f"# {GUIDES[case]['title']} practice datasets",
        "", "These files are synthetic export-style exercises, not raw connector exports or real transactions.",
        "Upload only the files named in your exercise. Do not import this ZIP or mix samples with live data.",
        "If a CSV metric is unlisted in a tool, review its metric selection on the Dataset Details page.",
        "All monetary amounts are major units of CAD unless otherwise noted.", "",
        "## File inventory",
    ]
    for filename, records in rows.items():
        date_key = next(key for key in records[0] if "date" in key)
        dates = [row[date_key] for row in records]
        content += [
            "", f"### {filename}", f"{len(records):,} rows; {min(dates)} to {max(dates)} ({date_key}).",
            f"Fields: {', '.join(records[0])}.",
        ]
        if filename == "hubspot-enquiry-cohorts.csv":
            content.append("Sales conversion: use August 1 to September 30, 2026. Keep June and July for the preceding 61 days.")
        if filename == "new-shop-purchases.csv":
            content.append("Customer retention: use 30 days and September 1 to 10, 2026. Choose Show results, name the report and click Save report. Edit it and extend History through to October 11, 2026. Five of ten returned within 30 days (50%).")
        if filename == "square-product-lines.csv":
            content.append("Merge or match with shopify-product-lines.csv: Full history keeps 64 rows. Custom date range 2025-01-02 to 2025-02-01 keeps 62. A daily inner join by date gives 31 shared dates.")
        if filename == "shopify-product-sku-aliases.csv":
            content.append("This file uses WEB-01 for P-01 and repeats the sales in shopify-product-lines.csv. Use one Shopify export only.")
        if filename == "halifax-sync-times.csv":
            content.append("Compare local_time and utc_time for a daily 8 a.m. Halifax sync on twelve sample dates. Adding this file does not create a live schedule.")
    if case == "storefront":
        content += ["", "## Business Impact: did adding staff help?",
                    "In Business Analysis > Performance Insights, use north-shop-staff-hours.csv and north-shop-staffing-orders.csv through 2026-03-01. Save the report and create the North Shop staffing decision.",
                    "Open Business Impact in the sidebar. Select that decision, enter 2026-03-02 as the change date and use orders from lightspeed-r-lake-orders.csv as the unaffected comparison. Follow the Physical shops guide for the full exercise."]
    if extras:
        content += ["", "## Other formats", *[f"- {filename}" for filename in extras],
                    "", "The CSV, Excel, JSON, Parquet and SQL examples repeat the same fictional tickets.",
                    "Lightspeed Restaurant K-Series and O-Series are planned, format practice only."]
    return ("\n".join(content) + "\n").encode()


def color(hex_color):
    return RGBColor.from_string(hex_color)


def rectangle(slide, x, y, w, h, hex_color):
    shape = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(x), Inches(y), Inches(w), Inches(h))
    shape.fill.solid()
    shape.fill.fore_color.rgb = color(hex_color)
    shape.line.fill.background()
    shape.shadow.inherit = False
    return shape


def label(slide, text, x, y, w, h, *, size=17, tone=INK, bold=False):
    frame = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h)).text_frame
    frame.word_wrap = True
    frame.margin_left = frame.margin_right = frame.margin_top = frame.margin_bottom = 0
    p = frame.paragraphs[0]
    p.space_after = Pt(0)
    p.text = text
    p.font.name = "Arial"
    p.font.size = Pt(size)
    p.font.bold = bold
    p.font.color.rgb = color(tone)
    return frame


def link_to_slide(run, slide, destination):
    # Impress exports internal links on text runs, but not on text box click actions.
    relationship = slide.part.relate_to(destination.part, RT.SLIDE)
    run._r.get_or_add_rPr().add_hlinkClick(relationship).action = "ppaction://hlinksldjump"


def slide_base(deck, logo, page, section):
    slide = deck.slides.add_slide(deck.slide_layouts[6])
    slide.background.fill.solid()
    slide.background.fill.fore_color.rgb = color(WHITE)
    slide.shapes.add_picture(BytesIO(logo), Inches(.66), Inches(.31), height=Inches(.38))
    label(slide, "Decisionate  /  " + section, 1.17, .40, 11.42, .30, size=14, tone=MUTED, bold=True)
    rectangle(slide, .66, .83, 12.0, .012, RULE)
    rectangle(slide, .66, 7.05, 12.0, .012, RULE)
    frame = label(slide, "DATASETS  >  SAMPLE DATASETS", .66, 7.17, 10, .20, size=9, tone=BLUE_TEXT)
    frame.paragraphs[0].runs[0].hyperlink.address = SAMPLES_URL
    label(slide, f"{page:02}", 12.24, 7.15, .42, .23, size=11, tone=BLUE_TEXT, bold=True)
    return slide


def cover(deck, logo, guide):
    slide = slide_base(deck, logo, 1, "Practice library")
    rectangle(slide, .66, 1.28, 12, 4.61, BLUE)
    rectangle(slide, 1.04, 2.02, .62, .08, "14B8A6")
    label(slide, guide["title"], 1.04, 2.36, 10.94, 1.48, size=45, tone=WHITE, bold=True)
    label(slide, guide["summary"], 1.08, 4.16, 10.86, .85, size=23, tone=WHITE)
    frame = label(slide, "Click Datasets, then click Sample datasets", .67, 6.28, 12, .36, size=17, tone=BLUE_TEXT, bold=True)
    frame.paragraphs[0].runs[0].hyperlink.address = SAMPLES_URL
    label(slide, "On a branded portal, open Sample datasets from that portal to import into its workspace.",
          .67, 6.70, 12, .27, size=12, tone=MUTED)


def sample_setup(deck, logo, chapter):
    topic = chapter["title"]
    slide = slide_base(deck, logo, len(deck.slides) + 1, topic)
    label(slide, "Add the sample datasets", .66, 1.03, 12, .63, size=31, bold=True)
    actions = [
        "Click Datasets in the sidebar.",
        f"On the Datasets page, click Sample datasets. Then click {topic} to expand it.",
        "Click Add to workspace beside each required file. Once it says Added, find it in the dataset list below.",
    ]
    for i, action in enumerate(actions):
        y = 1.83 + .49 * i
        rectangle(slide, .66, y, .39, .33, CHIP)
        label(slide, f"{i + 1:02}", .72, y + .06, .30, .25, size=11, tone=BLUE_TEXT, bold=True)
        frame = label(slide, action, 1.20, y, 11.40, .48, size=17, tone=INK)
        if i == 0:
            frame.paragraphs[0].runs[0].hyperlink.address = SAMPLES_URL

    label(slide, "Exercise", .81, 3.55, 3.85, .28, size=14, tone=MUTED, bold=True)
    label(slide, "Files to add", 4.65, 3.55, 7.86, .28, size=14, tone=MUTED, bold=True)
    # Reserve the space below the table for the import note, even with five exercises.
    rows = chapter["sample_setup"]
    row_height = min(.59, 2.4 / len(rows))
    for i, (task, names) in enumerate(rows):
        y = 3.91 + i * row_height
        rectangle(slide, .66, y, 12, row_height - .01, WASH if i % 2 == 0 else WHITE)
        label(slide, task, .81, y + .095, 3.67, .47, size=14, bold=True)
        label(slide, names, 4.65, y + .095, 7.86, .47, size=14)
    note = chapter.get("sample_note", "Add only the files needed for your exercise.")
    label(slide, note, .81, 6.42, 11.70, .38, size=14, tone=TEAL, bold=True)


def exercise(deck, logo, page, section, title, navigation, steps, takeaway, *, title_size=31, body_size=14):
    slide = slide_base(deck, logo, page, section)
    label(slide, title, .66, 1.03, 12, .71, size=title_size, bold=True)
    actions = [("Start in the sidebar", navigation), *steps]
    for i, (heading, desc) in enumerate(actions):
        y = 1.78 + .90 * i
        rectangle(slide, .66, y + .015, .39, .32, CHIP)
        label(slide, f"{i + 1:02}", .72, y + .07, .30, .23, size=11, tone=BLUE_TEXT, bold=True)
        label(slide, heading, 1.2, y, 11.46, .30, size=17, bold=True)
        label(slide, desc, 1.2, y + .30, 11.36, .59, size=body_size, tone=BLUE_TEXT if i == 0 else MUTED)
    rectangle(slide, .66, 6.28, 12.0, .55, WASH)
    rectangle(slide, .66, 6.28, .045, .55, "14B8A6")
    label(slide, takeaway, .83, 6.37, 11.58, .42, size=14, tone=TEAL, bold=True)


def workflow_screen(deck, logo, section, name, title):
    slide = slide_base(deck, logo, len(deck.slides) + 1, section)
    label(slide, title, .66, 1.04, 12, .46, size=26, bold=True)
    path = SCREENS / f"{name}.png"
    with Image.open(path) as screenshot:
        width, height = screenshot.size
    explanation = WORKFLOW_EXPLANATIONS.get(name)
    if explanation:
        scale = min(7.60 / width, 5.10 / height)
        w, h = width * scale, height * scale
        slide.shapes.add_picture(str(path), Inches(.66 + (7.60 - w) / 2),
                                 Inches(1.63 + (5.10 - h) / 2), width=Inches(w))
        for i, (heading, body) in enumerate(explanation):
            top = 1.63 + 1.70 * i
            label(slide, heading, 8.60, top, 4.06, .46, size=17, tone=TEAL, bold=True)
            label(slide, body, 8.60, top + .48, 4.06, 1.17, size=15)
    else:
        scale = min(12 / width, 5.10 / height)
        slide.shapes.add_picture(str(path), Inches((13.333 - width * scale) / 2),
                                 Inches(1.63), width=Inches(width * scale))
    label(slide, "App screen capture from a local practice workspace. Sample data only.",
          .66, 6.78, 12, .23, size=11, tone=MUTED)


def source_index(deck, logo, catalog):
    sources = sorted(catalog, key=lambda item: (SOURCE_FILES[item["type"]][0], item["label"].lower()))
    for section, items in groupby(sources, key=lambda item: SOURCE_FILES[item["type"]][0]):
        entries = list(items)
        for start in range(0, len(entries), 8):
            slide = slide_base(deck, logo, len(deck.slides) + 1, "Source index")
            title = GUIDES[section]["title"] if section != "source-formats" else "Files, databases and restaurant formats"
            label(slide, title, .66, 1.04, 12, .69, size=31, bold=True)
            label(slide, f"Open Datasets, click Sample datasets, then click {GUIDES[section]['title']}.",
                  .66, 1.72, 12, .32, size=16, tone=MUTED)
            for i, item in enumerate(entries[start:start + 8]):
                y = 2.18 + i * .49
                rectangle(slide, .66, y, 12, .48, WASH if i % 2 == 0 else WHITE)
                heading = item["label"] + (" (planned; format only)" if item["forced_planned"] else "")
                label(slide, heading, .80, y + .11, 7.05, .30, size=15, bold=True)
                name = SOURCE_FILES[item["type"]][1]
                label(slide, "service-tickets.csv (file alternative)" if name.endswith(".sql") else name,
                      7.82, y + .11, 4.69, .30, size=14, tone=MUTED)


def make_deck(case, guide, logo, catalog):
    deck = Presentation()
    deck.slide_width, deck.slide_height = Inches(13.333), Inches(7.5)
    deck.core_properties.author = "Decisionate"
    deck.core_properties.title = guide["title"]
    deck.core_properties.subject = "Product guidance and synthetic practice data"
    cover(deck, logo, guide)
    chapters = GUIDES.values() if case == "start-here" else (guide,)
    for chapter in chapters:
        if "sample_setup" in chapter:
            sample_setup(deck, logo, chapter)
            if case != "start-here":
                workflow_screen(deck, logo, chapter["title"], f"sample-{case}", "Add the files for your exercise")
        for title, navigation, steps, takeaway in chapter["slides"]:
            exercise(deck, logo, len(deck.slides) + 1, chapter["title"], title, navigation, steps, takeaway)
            for filename, caption in WORKFLOW_SCREENS.get(title, []):
                workflow_screen(deck, logo, chapter["title"], filename, caption)
    if case in {"start-here", "source-formats"}:
        source_index(deck, logo, catalog)
    return deck


def publish_pdf(deck, stem):
    # Impress preserves the question index links and exports selectable text.
    with TemporaryDirectory(prefix="decisionate-guides-") as temp:
        directory = Path(temp)
        source = directory / f"{stem}.pptx"
        deck.save(source)
        profile = (directory / "profile").as_uri()
        options = json.dumps({
            "UseLosslessCompression": {"type": "boolean", "value": "true"},
            "ReduceImageResolution": {"type": "boolean", "value": "false"},
            "UseTaggedPDF": {"type": "boolean", "value": "true"},
        })
        try:
            subprocess.run(["libreoffice", f"-env:UserInstallation={profile}", "--headless",
                            "--convert-to", f"pdf:impress_pdf_Export:{options}",
                            "--outdir", str(directory), str(source)], check=True)
        except FileNotFoundError as error:
            raise SystemExit("Install LibreOffice Impress to export the product guides.") from error
        pdf = source.with_suffix(".pdf")
        if not pdf.is_file():
            raise RuntimeError(f"LibreOffice did not export {pdf.name}")
        move(pdf, ASSETS / pdf.name)
    return dict(pdf=pdf.name, pageCount=len(deck.slides))


def guide_logo():
    logo = BytesIO()
    with Image.open(ROOT / "apps/web/public/icons/decisionate-logo.png") as original:
        original.thumbnail((240, 240), Image.Resampling.LANCZOS)
        original.save(logo, "PNG", optimize=True)
    return logo.getvalue()


def make_owner_deck(logo, entries):
    deck = Presentation()
    deck.slide_width, deck.slide_height = Inches(13.333), Inches(7.5)
    deck.core_properties.author = "Decisionate"
    deck.core_properties.title = OWNER_TITLE
    cover(deck, logo, {"title": OWNER_TITLE, "summary": OWNER_SUMMARY})
    index = slide_base(deck, logo, 2, "Choose a question")
    label(index, "What do you need to decide?", .66, 1.12, 12, .6, size=32, bold=True)
    label(index, "Select a question. Each example uses fictional records, not your workspace's results.",
          .66, 1.88, 12, .45, size=17, tone=MUTED)
    article = [f"# {OWNER_TITLE}", "", OWNER_SUMMARY, "",
               "For the illustrated workbook, open Help & Support > Step-by-step product guides > Everyday business questions. "
               "Use a practice workspace. Each example uses fictional data, not your account's results.", ""]
    for i, case in enumerate(CASES):
        pack = next(entry for entry in entries if entry["id"] == case.pack)
        if not set(case.files) <= set(pack.get("files", []) + pack.get("rolling", [])):
            raise ValueError(f"Unlisted sample file for {case.question}")
        page = len(deck.slides) + 1
        start = import_step(case, GUIDES)
        exercise(deck, logo, page, case.tool, case.question, start, case.steps, case.limit, title_size=24)
        link = label(index, case.question, 1.21, 2.52 + .49*i, 10.95, .44, size=18, tone=BLUE_TEXT)
        link_to_slide(link.paragraphs[0].runs[0], index, deck.slides[-1])
        label(index, f"{i+1:02}", .68, 2.55 + .49*i, .47, .33, size=15, bold=True)

        slide = slide_base(deck, logo, page + 1, f"Worked example  /  {case.tool}")
        label(slide, case.question, .66, 1.04, 12, .85, size=26, bold=True)
        path = SCREENS / f"{case.screen}.png"
        with Image.open(path) as shot:
            scale = min(7.70 / shot.width, 4.65 / shot.height)
            w, h = shot.width * scale, shot.height * scale
        slide.shapes.add_picture(str(path), Inches(.66 + (7.70-w)/2), Inches(1.99 + (4.65-h)/2), width=Inches(w))
        label(slide, case.caption, .66, 6.64, 7.73, .35, size=13, tone=MUTED)
        for top, heading, body in ((1.97, "What the sample shows", case.answer),
                                   (4.32, "What to do next", case.next_step)):
            label(slide, heading, 8.66, top, 4.0, .34, size=18, bold=True, tone=TEAL)
            label(slide, body, 8.66, top+.45, 4.0, 1.85, size=16)
        article += [f"## {case.question}", "", f"1. {start}"]
        article += [f"{n}. {body}" for n, (_, body) in enumerate(case.steps, 2)]
        article += ["", "Sample answer: " + case.answer, "", "Next step: " + case.next_step, "", case.limit, ""]
    return deck, "\n".join(article)


def owner_workbook(logo, entries):
    deck, article = make_owner_deck(logo, entries)
    document = publish_pdf(deck, "decisionate-owner-questions-r32")
    OWNER_ARTICLE.write_text(article, encoding="utf-8")
    return dict(title=OWNER_TITLE, summary=OWNER_SUMMARY, **document)


def main(guides_only=False, owner_only=False, business_only=False, chapters=None):
    ASSETS.mkdir(parents=True, exist_ok=True)
    logo = guide_logo()
    if business_only:
        from business_guides import publish_business_packs
        manifest = json.loads(MANIFEST.read_text())
        manifest["businessPacks"] = publish_business_packs(logo)
        MANIFEST.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        return
    if owner_only:
        manifest = json.loads(MANIFEST.read_text())
        manifest["ownerWorkbook"] = owner_workbook(logo, manifest["guides"])
        MANIFEST.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        return
    packs, rolling = samples()
    listed = GUIDES["planning"]["rolling"]
    if len(rolling) != len(listed) or set(rolling) != set(listed):
        raise ValueError("Every rolling sample must appear once in Planning and weekly review.")
    catalog = json.loads((ROOT / "docs/knowledge-base/connector-catalog.json").read_text())["sources"]
    if set(SOURCE_FILES) != {item["type"] for item in catalog}:
        raise ValueError("The practice source index must map every catalog source.")
    if not guides_only and (not chapters or "planning" in chapters):
        for filename, records in rolling.items():
            (ASSETS / filename).write_bytes(csv_bytes(records))
    files_by_pack = {}
    for case, rows in packs.items():
        extras = extra_formats(rows["service-tickets.csv"]) if case == "source-formats" else {}
        files_by_pack[case] = {
            "README.md": practice_readme(case, rows, extras),
            **{name: csv_bytes(records) for name, records in rows.items()},
            **extras,
        }
    if any(name not in files_by_pack[case] for case, name in SOURCE_FILES.values()):
        raise ValueError("A catalog source refers to a file missing from its practice pack.")

    def publish_samples(case, entry):
        files = files_by_pack[case]
        archive = f"decisionate-{case}-samples.zip"
        entry.update(samples=archive, files=[name for name in files if name != "README.md"])
        if not guides_only:
            (ASSETS / archive).write_bytes(zip_files(files))
            for name in entry["files"]:
                (ASSETS / name).write_bytes(files[name])

    if chapters:
        # Preserve the published binaries and links for the unaffected chapters.
        manifest = json.loads(MANIFEST.read_text())
        for entry in manifest["guides"]:
            case = entry["id"]
            if case == "start-here" or case in chapters:
                guide = GUIDES[case]
                document = publish_pdf(make_deck(case, guide, logo, catalog), f"decisionate-{case}-r{GUIDE_REVISIONS[case]}")
                entry.update(title=guide["title"], summary=guide["summary"], **document)
                if case in files_by_pack:
                    publish_samples(case, entry)
                if case == "planning":
                    entry["rolling"] = guide["rolling"]
        manifest["ownerWorkbook"] = owner_workbook(logo, manifest["guides"])
        MANIFEST.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        return
    entries = []
    for case, guide in GUIDES.items():
        revision = GUIDE_REVISIONS.get(case, GUIDE_REVISION)
        document = publish_pdf(make_deck(case, guide, logo, catalog), f"decisionate-{case}-r{revision}")
        entry = dict(id=case, title=guide["title"], summary=guide["summary"], **document)
        if case in files_by_pack:
            publish_samples(case, entry)
        if "rolling" in guide:
            entry["rolling"] = guide["rolling"]
        entries.append(entry)
    manifest = dict(
        assetBase=f"/practice-library/{VERSION}/", mondayAnchor=str(MONDAY_ANCHOR), guides=entries,
        sources={key: {"pack": case, "file": name} for key, (case, name) in SOURCE_FILES.items()},
        ownerWorkbook=owner_workbook(logo, entries),
    )
    from business_guides import publish_business_packs
    manifest["businessPacks"] = publish_business_packs(logo, write_samples=not guides_only)
    MANIFEST.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    if guides_only:
        print(f"Built {len(entries)} guides; sample data unchanged.")
    else:
        print(f"Built {len(entries)} guides, {len(files_by_pack)} ZIP packs and {len(rolling)} rolling samples.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--guides-only", action="store_true", help="Keep the existing sample data files.")
    mode.add_argument("--owner-only", action="store_true", help="Build just the business questions workbook and support article.")
    mode.add_argument("--business-only", action="store_true", help="Build just the connected-business practice packs and support article.")
    mode.add_argument("--chapters", nargs="+", choices=list(GUIDES),
                      help="Refresh selected chapters, the full guide and workbook. Planning also refreshes rolling samples.")
    args = parser.parse_args()
    main(**vars(args))
