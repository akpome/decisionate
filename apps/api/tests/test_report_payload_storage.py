import hashlib
import json
import os
import tempfile
import unittest
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session

from app.db import schema_migrations
from app.db.database import Base
from app.db.models import ExpiredDatasetObject
from app.infrastructure.object_storage import ObjectStorage, ObjectStorageConfig
from app.modules.decisions.models import Decision
from app.modules.reports import payloads
from app.modules.reports.models import BusinessReport


class PrivateStorageFixture(ObjectStorage):
    def __init__(self, folder):
        super().__init__(ObjectStorageConfig(
            provider="r2", bucket="test-only", local_root=folder,
            endpoint_url="", access_key="", secret_key="", region="auto",
        ))
        self.folder = Path(folder)

    def put_file(self, local_path, key=None):
        path = self.folder / Path(key).name
        path.write_bytes(Path(local_path).read_bytes())
        return self.reference_for_key(key)

    @contextmanager
    def materialize(self, reference):
        yield self.folder / Path(self.reference_key(reference)).name

    def delete(self, reference):
        (self.folder / Path(self.reference_key(reference)).name).unlink(missing_ok=True)


class PayloadTests(unittest.TestCase):
    def setUp(self):
        self.storage = PrivateStorageFixture(self.enterContext(tempfile.TemporaryDirectory()))
        self.get_storage = self.enterContext(patch.object(payloads, "get_object_storage", return_value=self.storage))

    def test_reference_integrity_and_metadata_only_delivery_update(self):
        content = {"metrics": [{"value": 100}], "delivery_status": "pending"}
        data = json.dumps(content).encode()
        route = "private/report-payloads/v1/" + "a" * 32 + ".json"
        reference = self.storage.reference_for_key(route)
        target = self.storage.folder / Path(route).name
        target.write_bytes(data)
        marker = f"{payloads.PREFIX}{reference}|{hashlib.sha256(data).hexdigest()}|{{}}"
        updated = payloads.update_payload_metadata(marker, delivery_status="sent")
        self.assertEqual(payloads.payload_metadata(updated), {"delivery_status": "sent"})
        self.get_storage.assert_not_called()
        self.assertEqual(payloads.read_payload(updated), {**content, "delivery_status": "sent"})
        target.write_bytes(b"{}")
        with self.assertRaises(HTTPException) as captured:
            payloads.read_payload(updated)
        self.assertEqual(captured.exception.status_code, 503)

    def test_inline_data_is_compatible(self):
        self.assertEqual(payloads.read_payload('{"metrics":[]}'), {"metrics": []})
        self.get_storage.assert_not_called()


@unittest.skipUnless(os.getenv("DECISIONATE_TEST_POSTGRES_URL"), "An isolated PostgreSQL test database is required")
class PayloadPostgresTests(unittest.TestCase):
    def test_copy_rollback_and_bulk_delete_preserve_or_queue_objects(self):
        url = os.environ["DECISIONATE_TEST_POSTGRES_URL"]
        admin = create_engine(url)
        self.addCleanup(admin.dispose)
        schema = f"test_report_artifacts_{uuid4().hex}"
        with admin.begin() as connection:
            connection.execute(text(f"CREATE SCHEMA {schema}"))
        self.addCleanup(self.drop_schema, admin, schema)
        engine = create_engine(url, connect_args={"options": f"-csearch_path={schema}"})
        self.addCleanup(engine.dispose)
        Base.metadata.create_all(engine, tables=[
            *(column.class_.__table__ for column in payloads.PAYLOAD_COLUMNS),
            Decision.__table__, ExpiredDatasetObject.__table__,
        ])
        with patch.object(schema_migrations, "engine", engine):
            schema_migrations._queue_replaced_report_objects()
            schema_migrations._create_saved_forecasts()
        storage = PrivateStorageFixture(self.enterContext(tempfile.TemporaryDirectory()))
        with patch.object(payloads, "get_object_storage", return_value=storage):
            fixture = {"metrics": [{"value": 100}], "delivery_status": "pending"}
            with Session(engine) as db, db.begin():
                marker = payloads.store_payload(db, fixture, migrate=True)
                db.add(BusinessReport(id="keep", workspace_id="workspace", user_id="owner",
                                      name="Test", definition="{}", snapshot=marker))
            with Session(engine) as db, db.begin():
                self.assertEqual(db.query(ExpiredDatasetObject).count(), 0)
                report = db.get(BusinessReport, "keep")
                report.snapshot = payloads.update_payload_metadata(report.snapshot, delivery_status="sent")
            with Session(engine) as db, db.begin():
                self.assertEqual(db.query(ExpiredDatasetObject).count(), 0)
                self.assertEqual(payloads.read_payload(db.get(BusinessReport, "keep").snapshot),
                                 {**fixture, "delivery_status": "sent"})
                db.query(BusinessReport).filter_by(id="keep").delete(synchronize_session=False)
            with Session(engine) as db:
                queued = db.query(ExpiredDatasetObject).one().reference
                self.assertEqual(len(list(storage.folder.iterdir())), 1)
                payloads.delete_unused_payload(db, storage, queued)
                self.assertEqual(len(list(storage.folder.iterdir())), 0)
                payloads.store_payload(db, fixture, migrate=True)
                db.rollback()
            with Session(engine) as db:
                self.assertEqual(db.query(ExpiredDatasetObject).count(), 2)
                for row in db.query(ExpiredDatasetObject):
                    payloads.delete_unused_payload(db, storage, row.reference)
                self.assertEqual(len(list(storage.folder.iterdir())), 0)
            from app.modules.forecasting.models import SavedForecast
            with Session(engine) as db, db.begin():
                marker = payloads.store_payload(db, {"forecast": {}, "spending_test": None}, migrate=True)
                db.add(SavedForecast(id="forecast", workspace_id="workspace", user_id="owner",
                                     name="Saved forecast", source_ids="[1]", snapshot=marker))
            with Session(engine) as db, db.begin():
                db.query(SavedForecast).filter_by(id="forecast").delete(synchronize_session=False)
            with Session(engine) as db:
                reference = "|".join(marker.split("|", 2)[:2])
                self.assertIsNotNone(db.get(ExpiredDatasetObject, reference))
                payloads.delete_unused_payload(db, storage, reference)
                self.assertEqual(len(list(storage.folder.iterdir())), 0)

    @staticmethod
    def drop_schema(engine, schema):
        with engine.begin() as connection:
            connection.execute(text(f"DROP SCHEMA {schema} CASCADE"))
