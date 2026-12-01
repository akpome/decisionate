import os
import unittest
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from app.infrastructure.object_storage import (
    ObjectStorage,
    ObjectStorageConfig,
    ObjectStorageUnavailable,
    _reference_for_config,
)


def storage_config(provider: str) -> ObjectStorageConfig:
    return ObjectStorageConfig(
        provider=provider,
        local_root="uploads",
        bucket="active-bucket",
        endpoint_url="",
        access_key="active-access",
        secret_key="active-secret",
        region="auto",
    )


class ObjectStorageReferenceTests(unittest.TestCase):
    def test_local_keys_can_write_only_below_managed_directory(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp, "managed")
            root.mkdir()
            source = Path(tmp, "source")
            source.write_bytes(b"test")
            storage = ObjectStorage(replace(storage_config("local"), local_root=str(root)))
            self.assertEqual(Path(storage.put_file(str(source), "group/sample")).read_bytes(), b"test")
            (root / "outside").symlink_to(tmp, target_is_directory=True)
            for key in (str(Path(tmp, "unmanaged")), "../unmanaged", "outside/unmanaged", "."):
                with self.subTest(key=key), self.assertRaises(ObjectStorageUnavailable):
                    storage.put_file(str(source), key)
            with self.assertRaises(ObjectStorageUnavailable):
                storage.put_directory(str(root), "/")
            self.assertFalse(Path(tmp, "unmanaged").exists())

    def test_new_r2_references_are_unambiguous(self):
        self.assertEqual(
            _reference_for_config(storage_config("r2"), "datasets/1/data.parquet"),
            "r2://active-bucket/datasets/1/data.parquet",
        )

    def test_reference_resolver_selects_provider_from_uri(self):
        storage = ObjectStorage(storage_config("gcs"))
        with patch.dict(
            os.environ,
            {
                "R2_BUCKET": "old-r2-bucket",
                "R2_ENDPOINT": "https://r2.example",
                "R2_ACCESS_KEY_ID": "old-access",
                "R2_SECRET_ACCESS_KEY": "old-secret",
            },
            clear=False,
        ):
            resolved = storage._storage_for_reference(
                "r2://old-r2-bucket/datasets/1/data.parquet"
            )

        self.assertEqual(resolved.config.provider, "r2")
        self.assertEqual(resolved.config.bucket, "old-r2-bucket")

    def test_legacy_s3_reference_can_resolve_to_r2_during_cutover(self):
        storage = ObjectStorage(storage_config("azure"))
        with patch.dict(
            os.environ,
            {
                "OBJECT_STORAGE_LEGACY_S3_PROVIDER": "r2",
                "R2_BUCKET": "old-r2-bucket",
                "R2_ACCESS_KEY_ID": "old-access",
                "R2_SECRET_ACCESS_KEY": "old-secret",
            },
            clear=False,
        ):
            resolved = storage._storage_for_reference(
                "s3://old-r2-bucket/datasets/1/data.parquet"
            )

        self.assertEqual(resolved.config.provider, "r2")
        self.assertEqual(resolved.config.bucket, "old-r2-bucket")

    def test_provider_neutral_key_resolves_using_stored_provider(self):
        storage = ObjectStorage(storage_config("gcs"))
        with patch.dict(
            os.environ,
            {
                "R2_BUCKET": "old-r2-bucket",
                "R2_ENDPOINT": "https://r2.example",
                "R2_ACCESS_KEY_ID": "old-access",
                "R2_SECRET_ACCESS_KEY": "old-secret",
            },
            clear=False,
        ):
            self.assertEqual(
                storage.reference_for_stored_value(
                    "datasets/workspace=abc/dataset-1.parquet",
                    "r2",
                ),
                "r2://old-r2-bucket/datasets/workspace=abc/dataset-1.parquet",
            )

    def test_legacy_neutral_key_resolves_using_active_remote_provider(self):
        storage = ObjectStorage(storage_config("r2"))

        self.assertEqual(
            storage.reference_for_stored_value(
                "datasets/workspace=abc/dataset-4.parquet",
            ),
            "r2://active-bucket/datasets/workspace=abc/dataset-4.parquet",
        )

    def test_legacy_full_reference_remains_unchanged(self):
        storage = ObjectStorage(storage_config("gcs"))
        reference = "r2://old-r2-bucket/datasets/1/data.parquet"
        self.assertEqual(
            storage.reference_for_stored_value(reference, "r2"),
            reference,
        )


if __name__ == "__main__":
    unittest.main()
