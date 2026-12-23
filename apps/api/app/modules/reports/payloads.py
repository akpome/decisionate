"""Private, immutable report payloads with legacy inline JSON compatibility."""

import hashlib
import json
import logging
import os
import re
from datetime import timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import delete, select, union_all
from sqlalchemy.orm import Session

from app.db.models import ExpiredDatasetObject, utc_now
from app.infrastructure.object_storage import get_object_storage
from app.modules.budget_planner.models import BudgetPlan
from app.modules.forecasting.models import SavedForecast
from app.modules.performance.models import PerformanceAnalysis

from .models import BusinessReport, CurrentWeeklyReport, DecisionImpactReview, ReportAnalysisJob

PREFIX = "report-object-v1|"
KEY_PATTERN = re.compile(r"private/report-payloads/v1/[0-9a-f]{32}\.json")
LEGACY_PAYLOAD_COLUMNS = (
    BusinessReport.snapshot,
    CurrentWeeklyReport.snapshot,
    DecisionImpactReview.analysis,
    ReportAnalysisJob.result,
    BudgetPlan.snapshot,
    PerformanceAnalysis.snapshot,
)
PAYLOAD_COLUMNS = (*LEGACY_PAYLOAD_COLUMNS, SavedForecast.snapshot)
METADATA_FIELDS = {
    "weekly_report", "weekly_history_kind", "delivery_status", "window",
    "sent_at", "weekly_settings_saved", "delivery_started",
}
logger = logging.getLogger(__name__)


def payload_is_external(value):
    return bool(value and value.startswith(PREFIX))


def _parts(value, storage):
    _, reference, checksum, metadata = value.split("|", 3)
    if (not storage.is_reference(reference)
            or not KEY_PATTERN.fullmatch(storage.reference_key(reference))
            or not re.fullmatch(r"[0-9a-f]{64}", checksum)):
        raise ValueError("Invalid report object reference")
    return reference, checksum, metadata


def payload_metadata(value):
    if not value:
        return {}
    if payload_is_external(value):
        return json.loads(value.split("|", 3)[3])
    return json.loads(value)


def payload_bytes(value):
    if not payload_is_external(value):
        return value.encode("utf-8")
    storage = get_object_storage()
    try:
        reference, checksum, _ = _parts(value, storage)
        with storage.materialize(reference) as path:
            content = Path(path).read_bytes()
        if hashlib.sha256(content).hexdigest() != checksum:
            raise ValueError("Report checksum mismatch")
        return content
    except Exception as error:
        logger.warning("Report artifact read failed (%s)", type(error).__name__)
        raise HTTPException(503, "This report is temporarily unavailable. Please try again shortly.") from None


def read_payload(value):
    content = json.loads(payload_bytes(value))
    if payload_is_external(value):
        content.update(payload_metadata(value))
    return content


def with_report_name(snapshot, name):
    """Overlay a display name without modifying the calculated evidence."""
    value = dict(snapshot)
    if "name" in value:
        value["name"] = name
    if "name" in (value.get("definition") or {}):
        value["definition"] = {**value["definition"], "name": name}
    return value


def read_named_report(record):
    # Saved reports use the database title; archived payload objects stay immutable.
    return with_report_name(read_payload(record.snapshot), record.name)


def update_payload_metadata(value, **updates):
    from app.modules.correlation.service import encode

    if not updates.keys() <= METADATA_FIELDS:
        raise ValueError("Invalid report metadata field")
    if not payload_is_external(value):
        return encode({**read_payload(value), **updates})
    prefix, reference, checksum, _ = value.split("|", 3)
    return f"{prefix}|{reference}|{checksum}|{encode({**payload_metadata(value), **updates})}"


def store_payload(db, value, *, migrate=False):
    from app.modules.correlation.service import encode

    inline = encode(value)
    if not migrate and os.getenv("REPORT_PAYLOAD_OBJECT_STORAGE_ENABLED", "").lower() not in {"1", "true"}:
        return inline
    storage = get_object_storage()
    if not storage.is_remote or db.get_bind().dialect.name != "postgresql":
        raise RuntimeError("Report artifact storage requires PostgreSQL and private remote object storage.")
    key = f"private/report-payloads/v1/{uuid4().hex}.json"
    content = inline.encode("utf-8")
    reference = storage.reference_for_key(key)
    metadata = encode({name: value[name] for name in METADATA_FIELDS if name in value})
    marker = f"{PREFIX}{reference}|{hashlib.sha256(content).hexdigest()}|{metadata}"
    journal_key = f"{PREFIX}{reference}"
    # Journal the unique key before upload, in a separate transaction. If the
    # application transaction is rolled back or the worker dies, GC can reclaim it.
    with Session(db.get_bind()) as journal, journal.begin():
        journal.add(ExpiredDatasetObject(reference=journal_key, next_attempt_at=utc_now() + timedelta(days=1)))
    try:
        with TemporaryDirectory(prefix="decisionate-report-") as folder:
            path = Path(folder) / "payload.json"
            path.write_bytes(content)
            if storage.put_file(str(path), key) != reference:
                raise ValueError("Unexpected report storage reference")
        if migrate and read_payload(marker) != value:
            raise ValueError("Report payload read-back mismatch")
    except Exception as error:
        logger.warning("Report artifact write failed (%s)", type(error).__name__)
        raise HTTPException(503, "Report storage is temporarily unavailable. Please try again shortly.") from None
    # This deletion only takes effect with the caller's metadata transaction.
    db.execute(delete(ExpiredDatasetObject).where(ExpiredDatasetObject.reference == journal_key))
    return marker


def delete_unused_payload(db, storage, marker):
    # Check all owners before deleting, including a write whose journal
    # entry survived commit. Missing objects are safe to delete again.
    owners = union_all(*(select(column).where(column.startswith(marker + "|", autoescape=True)) for column in PAYLOAD_COLUMNS))
    if db.execute(select(owners.exists())).scalar():
        return
    reference = marker[len(PREFIX):]
    if not storage.is_reference(reference) or not KEY_PATTERN.fullmatch(storage.reference_key(reference)):
        raise ValueError("Invalid report object reference")
    storage.delete(reference)
