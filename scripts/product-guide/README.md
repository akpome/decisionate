# Practice library releases

Help & Support serves PDF guides. Datasets lists importable practice files.
The public synthetic material lives in versioned frontend asset storage across
workspace hosts. Add to workspace passes the selected file through the regular
authenticated upload and ingestion queue; nothing is imported automatically.

Install LibreOffice Impress and make sure `libreoffice` is on PATH. The
builder uses temporary slide decks to export PDFs with selectable text and
clickable links. On Linux, install Arial or its metric-compatible substitute
Liberation Sans. From the repository root using Python 3.12 or later:

```sh
python -m pip install -r scripts/product-guide/requirements.txt
python -B scripts/product-guide/build.py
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
`python -B scripts/product-guide/build.py --guides-only` to publish the reviewed
decks and manifest without rewriting the datasets. For changes to sample files,
run the full build. Preserve old asset URLs for previously shared references.
PDF and Parquet container metadata can vary between builds.

The **Everyday business questions** workbook and the matching customer guidance
article share one source: `owner_cases.py`. After changing a case, check its
answer against the sample using `verify_examples.py`, then run
`python -B scripts/product-guide/build.py --owner-only`. Refresh the knowledge
snapshot and customer exports before publishing. Use a new workbook filename
when replacing a published edition so cached downloads stay consistent.

The rolling examples move only their date fields by whole UTC weeks on
import. The imported name includes the week-ending date so a fresh
copy can coexist with a prior week. The sample files have no live source
identifiers or credentials.
The database scripts should be loaded only into an empty test database; the
connector itself uses the separate read-only SELECT provided in the script.
The Lightspeed K/O files are export-style examples, not promises of live
connector availability. Labels for the source index come from the current
catalog.
