# Practice library releases

Help & Support serves PDF guides. Datasets lists importable practice files.
The public synthetic material lives in versioned frontend asset storage across
workspace hosts. Add to workspace passes the selected file through the regular
authenticated upload and ingestion queue; nothing is imported automatically.

Install LibreOffice Impress and make sure `libreoffice` is on PATH. The
builder uses temporary slide decks to export PDFs with selectable text and
clickable links. On Linux, install Arial or its metric-compatible substitute
Liberation Sans. Install the API's development dependencies as well, since the
connected-business guides calculate their worked answers during the build.
From the repository root using Python 3.12 or later:

```sh
python -m pip install -r scripts/product-guide/requirements.txt
PYTHONPATH=apps/api python -B scripts/product-guide/build.py
```

With the API's development dependencies and Poppler's `pdfinfo` also
installed, verify the published PDF pages, links and sample results:

```sh
PYTHONPATH=apps/api python -B scripts/product-guide/verify_examples.py
```

For a guide release, update `content.py` against the current app. The screenshot
runner mounts the current React screens and production styles in Chromium.
It intercepts all requests, uses fictional workspace fixtures, and runs the
real analysis services on the sample files for the results it captures.
It does not sign in to a live account, authorize a connector or send email.

```sh
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/google-chrome \
  node scripts/product-guide/capture.mjs
```

Install web dependencies and the API and guide Python dependencies first.
Set `GUIDE_PYTHON` if the interpreter is not at `apps/api/.venv/bin/python`.
Pass group names (for example `weekly forecast`) to recapture just those
workflows. Review each image, especially scrolled sections, before embedding it.
Screens show the practice date; rolling sample names change when imported.

Set a new `GUIDE_REVISION` and run
`PYTHONPATH=apps/api python -B scripts/product-guide/build.py --guides-only` to publish the reviewed
decks and manifest without rewriting the datasets. For changes to sample files,
run the full build. Preserve old asset URLs for previously shared references.
PDF and Parquet container metadata can vary between builds.

For a Weekly Reports release, update the rolling sample definitions in
`practice_data.py` and the planning list in `content.py` together. Bump the
planning, start-here and owner workbook revisions. Run the builder with
`--chapters planning` to refresh the rolling CSVs, these three PDFs and their
manifest entries. After changing the sample list, recapture the groups
`sample-planning weekly-tools weekly attribution` against the new manifest, then run
`--chapters planning` again to embed the reviewed screenshots.

The **Everyday business questions** workbook and the matching customer guidance
article share one source: `owner_cases.py`. After changing a case, check its
answer against the sample using `verify_examples.py`, then run
`python -B scripts/product-guide/build.py --owner-only`. Refresh the knowledge
snapshot and customer exports before publishing. Use a new workbook filename
when replacing a published edition so cached downloads stay consistent.

The rolling examples move only their date fields by whole UTC weeks on
import. The picker and imported name include the completed report week, e.g.
weekly-shop-targets-Monday-2026-11-23-to-Sunday-2026-11-29.csv. It is a
reference week, not the bounds of every file's records. The sample files have no live source
identifiers or credentials.
The database scripts should be loaded only into an empty test database; the
connector itself uses the separate read-only SELECT provided in the script.
The Lightspeed K/O files are export-style examples, not promises of live
connector availability. Labels for the source index come from the current
catalog.

## Guides by business and connected tools

`business_packs.py` defines three coherent fictional businesses, their source
exports and their analysis recipes. `business_results.py` runs the actual API
services; both the PDF and the support article use the calculated answers.
The source files use fixed dates (2024-12-16 through 2026-12-13 for recorded
history), not rolling dates. They deliberately distinguish sales, collected
payments, platform-reported conversion values and non-overlapping costs.
The local inventory example uses a named Google Ads campaign, not a separate
LIA integration or store-sale attribution.

Install both API and guide dependencies. To refresh the connected-business
guides without rewriting the original chapters or their files:

```sh
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/google-chrome \
  node scripts/product-guide/capture.mjs business-packs
PYTHONPATH=apps/api apps/api/.venv/bin/python -B scripts/product-guide/build.py --business-only
PYTHONPATH=apps/api apps/api/.venv/bin/python -B scripts/product-guide/verify_business_packs.py
```

The screenshot run resumes fictional analysis jobs in the current React UI
using real calculation results. It never connects to a business's source
account. Review the PNGs and PDFs, increment `REVISION` for a new published
edition, and refresh the knowledge snapshot and exports after rebuilding.
