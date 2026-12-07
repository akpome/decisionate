# Practice library releases

Help & Support serves PowerPoint guides. Datasets lists importable practice files.
The public synthetic material lives in versioned frontend asset storage across
workspace hosts. Add to workspace passes the selected file through the regular
authenticated upload and ingestion queue; nothing is imported automatically.

From the repository root using Python 3.12 or later:

```sh
python -m pip install -r scripts/product-guide/requirements.txt
python -B scripts/product-guide/build.py
```

With the API's development dependencies also installed, check that the
exercises produce supported outputs:

```sh
PYTHONPATH=apps/api python -B scripts/product-guide/verify_examples.py
```

For a guide-only release, update the exercise content and set a new revision in
`GUIDE_REVISIONS` for the changed chapter and the complete `start-here` guide, then
run `python -B scripts/product-guide/build.py --guides-only`. This updates the
guide files and manifest without rewriting the practice datasets. For a data
release, update `VERSION` and run the full build. Old asset URLs can be kept for
previously shared references. The workbook, deck and Parquet container metadata
may vary between builds.

The rolling examples move only their date fields by whole UTC weeks on
import. The imported name includes the week-ending date so a fresh
copy can coexist with a prior week. The sample files have no live source
identifiers or credentials.
The database scripts should be loaded only into an empty test database; the
connector itself uses the separate read-only SELECT provided in the script.
The Lightspeed K/O files are export-style examples, not promises of live
connector availability. Labels for the source index come from the current
catalog.
