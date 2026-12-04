# Practice library releases

The Help & Support practice library contains public, synthetic teaching
materials. This deliberately uses versioned frontend asset storage, not workspace
storage or customer upload APIs. The same deployment serves these files on all
workspace hosts without customer data, signed tokens or extra configuration.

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
download. The sample files have no live source identifiers or credentials.
The database scripts should be loaded only into an empty test database; the
connector itself uses the separate read-only SELECT provided in the script.
The Lightspeed K/O files are export-style examples, not promises of live
connector availability. Labels for the source index come from the current
catalog.
