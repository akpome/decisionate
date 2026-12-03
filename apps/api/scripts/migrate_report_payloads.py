"""Inspect, verify, or backfill private report objects after all readers are deployed."""

import argparse
import json

from app.db.database import SessionLocal
from app.db.model_registry import register_models
from app.modules.correlation.service import encode
from app.modules.reports.models import ReportAnalysisJob
from app.modules.reports.payloads import PAYLOAD_COLUMNS, PREFIX, read_payload, store_payload


def selected_rows(db, column, *, external):
    model = column.class_
    marked = column.startswith(PREFIX)
    query = db.query(model).filter(column.isnot(None), marked if external else ~marked)
    if model is ReportAnalysisJob and not external:
        # Small receipts and error/retry state intentionally stay in PostgreSQL.
        query = query.filter(model.status == "succeeded", model.kind.notin_({"weekly_send", "weekly_owner_send"}))
    return query


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    action = parser.add_mutually_exclusive_group()
    action.add_argument("--apply", action="store_true", help="Copy and verify before replacing inline JSON with references.")
    action.add_argument("--verify", action="store_true", help="Reopen and validate external payloads without writing.")
    action.add_argument("--restore-inline", action="store_true", help="Restore JSON before rollback to an inline-only release.")
    parser.add_argument("--limit", type=int, default=50, help="Maximum changed rows per table per invocation.")
    args = parser.parse_args()
    if not 1 <= args.limit <= 500:
        parser.error("--limit must be between 1 and 500")
    register_models()
    for column in PAYLOAD_COLUMNS:
        changed = 0
        label = f"{column.class_.__tablename__}.{column.key}"
        with SessionLocal() as db:
            pending = selected_rows(db, column, external=False).count()
            stored = selected_rows(db, column, external=True).count()
            if args.verify:
                for row in selected_rows(db, column, external=True).yield_per(20):
                    read_payload(getattr(row, column.key))
                print(f"{label}: verified {stored} external, {pending} inline eligible")
                continue
            print(f"{label}: {stored} external, {pending} inline eligible")
        if args.apply or args.restore_inline:
            for _ in range(args.limit):
                try:
                    with SessionLocal.begin() as db:
                        row = selected_rows(db, column, external=args.restore_inline).with_for_update(skip_locked=True).first()
                        if row is None:
                            break
                        raw = getattr(row, column.key)
                        value = read_payload(raw) if args.restore_inline else json.loads(raw)
                        setattr(row, column.key, encode(value) if args.restore_inline else store_payload(db, value, migrate=True))
                except Exception as error:
                    raise SystemExit(f"{label}: stopped after {changed} committed rows ({type(error).__name__})") from None
                changed += 1
            print(f"{label}: changed {changed}")


if __name__ == "__main__":
    main()
