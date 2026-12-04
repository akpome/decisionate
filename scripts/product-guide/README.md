# Practice library releases

Help & Support serves PowerPoint guides. Datasets lists the matching downloads.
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

Update the exercise content and seeded data in this directory. For a new release,
update the asset version in the build script, regenerate the downloads and
manifest together, and run the practice library tests. Old asset URLs can be
kept for previously shared references. The workbook, deck and Parquet container
metadata may vary between builds.

The rolling examples move only their date fields by whole UTC weeks on
download or import. The imported name includes the week-ending date so a fresh
copy can coexist with a prior week. The sample files have no live source
identifiers or credentials.
The database scripts should be loaded only into an empty test database; the
connector itself uses the separate read-only SELECT provided in the script.
The Lightspeed K/O files are export-style examples, not promises of live
connector availability. Labels for the source index come from the current
catalog.
