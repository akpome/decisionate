"""Ordered database upgrades, independent of the API and worker entry points."""

from contextlib import contextmanager
import logging
import os

from sqlalchemy import Column, Integer, MetaData, Table, inspect, select, text

from app.db.database import engine

logger = logging.getLogger(__name__)
revisions = Table("decisionate_schema_revisions", MetaData(), Column("version", Integer, primary_key=True))


def _upgrade_legacy_schema():
    from app.db.legacy_schema import upgrade

    upgrade()


def _queue_replaced_report_objects():
    from app.modules.reports.payloads import LEGACY_PAYLOAD_COLUMNS

    _install_report_object_triggers(LEGACY_PAYLOAD_COLUMNS)


def _install_report_object_triggers(columns):
    from app.modules.reports.payloads import PREFIX

    if engine.dialect.name != "postgresql":
        return
    with engine.begin() as connection:
        connection.execute(text("SET LOCAL lock_timeout = '5s'"))
        connection.execute(text(f"""
            CREATE OR REPLACE FUNCTION retire_report_object() RETURNS trigger
            LANGUAGE plpgsql AS $body$
            DECLARE
                previous_value text := to_jsonb(OLD) ->> TG_ARGV[0];
                previous_ref text := split_part(previous_value, '|', 2);
            BEGIN
                IF left(previous_value, {len(PREFIX)}) = '{PREFIX}'
                    AND (TG_OP = 'DELETE' OR previous_ref IS DISTINCT FROM split_part(to_jsonb(NEW) ->> TG_ARGV[0], '|', 2))
                THEN
                    INSERT INTO expired_dataset_objects (reference, next_attempt_at)
                    VALUES ('{PREFIX}' || previous_ref, timezone('UTC', now()) + interval '1 hour')
                    ON CONFLICT (reference) DO UPDATE
                       SET next_attempt_at = least(expired_dataset_objects.next_attempt_at, EXCLUDED.next_attempt_at);
                END IF;
                RETURN NULL;
            END;
            $body$
        """))
        for attribute in columns:
            table, column = attribute.class_.__tablename__, attribute.key
            connection.execute(text(f"DROP TRIGGER IF EXISTS retire_report_object ON {table}"))
            connection.execute(text(f"""
                CREATE TRIGGER retire_report_object AFTER DELETE OR UPDATE OF {column} ON {table}
                FOR EACH ROW EXECUTE FUNCTION retire_report_object('{column}')
            """))


def _create_saved_forecasts():
    from app.modules.forecasting.models import SavedForecast

    SavedForecast.__table__.create(engine, checkfirst=True)
    _install_report_object_triggers((SavedForecast.snapshot,))


def _retire_weekly_interventions():
    """Keep supported weekly selections and pause an emptied report.

    The current/sent snapshots and standalone plans or assessments are evidence,
    not editable preferences. Do not rewrite them.
    """
    import json
    from app.db.models import WeeklyReportPreference
    from app.modules.reports.weekly import without_retired_weekly_tools

    table = WeeklyReportPreference.__table__
    with engine.begin() as connection:
        rows = connection.execute(select(table.c.id, table.c.weekly_report_definition)
                                  .where(table.c.weekly_report_definition.is_not(None))).all()
        for identity, encoded in rows:
            try:
                definition = json.loads(encoded)
            except (TypeError, ValueError):
                logger.warning("Skipping invalid weekly settings %s", identity)
                continue
            if not isinstance(definition, dict):
                continue
            updated = without_retired_weekly_tools(definition)
            if updated is definition:
                continue
            values = {"weekly_report_definition": json.dumps(updated)}
            if not updated.get("metrics") and not updated.get("weekly_tools"):
                values.update(enabled=0, delivery_settings_configured=1)
            connection.execute(table.update().where(table.c.id == identity).values(**values))


def _workspace_region():
    with engine.begin() as connection:
        columns = {column["name"] for column in inspect(connection).get_columns("organizations")}
        for name in ("workspace_timezone", "default_currency"):
            if name not in columns:
                connection.execute(text(f"ALTER TABLE organizations ADD COLUMN {name} VARCHAR"))


# Append new revisions. Never edit a revision that has shipped.
MIGRATIONS = ((1, _upgrade_legacy_schema), (2, _queue_replaced_report_objects), (3, _create_saved_forecasts),
              (4, _retire_weekly_interventions), (5, _workspace_region))


def _applied(connection):
    if not inspect(connection).has_table(revisions.name):
        return set()
    return set(connection.execute(select(revisions.c.version)).scalars())


def pending_revisions():
    with engine.connect() as connection:
        applied = _applied(connection)
    return tuple(version for version, _ in MIGRATIONS if version not in applied)


@contextmanager
def _upgrade_lock(connection):
    if connection.dialect.name != "postgresql":
        yield
        return

    # Use the original bootstrap lock during rolling upgrades, across the
    # separate transactions required by the legacy compatibility changes.
    connection.execute(text("SELECT pg_advisory_lock(59831, 2)"))
    connection.commit()
    try:
        yield
    finally:
        if not connection.invalidated:
            try:
                connection.rollback()
                connection.execute(text("SELECT pg_advisory_unlock(59831, 2)"))
                connection.commit()
            except Exception:
                connection.invalidate()
                raise


def apply_pending_revisions():
    if not pending_revisions():
        return ()

    completed = []
    with engine.connect() as connection, _upgrade_lock(connection):
        applied = _applied(connection)
        revisions.create(connection, checkfirst=True)
        connection.commit()
        for version, upgrade in MIGRATIONS:
            if version in applied:
                continue
            logger.info("Applying database schema revision %s", version)
            upgrade()
            with connection.begin():
                connection.execute(revisions.insert().values(version=version))
            completed.append(version)
    return tuple(completed)


def require_current_schema():
    missing = pending_revisions()
    if missing:
        raise RuntimeError(f"Database schema revisions {missing} are pending. Run python -m app.db.schema_migrations before starting.")


def prepare_runtime_schema():
    if os.getenv("DATABASE_REQUIRE_MIGRATED_SCHEMA", "").strip().lower() in {"1", "true"}:
        require_current_schema()
    else:
        # Allows existing deployments to pick up the revision before their
        # separate migration step is configured. Restarts only check the ledger.
        apply_pending_revisions()


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Fail without making changes if a revision is pending.")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    if args.check:
        require_current_schema()
    else:
        apply_pending_revisions()
    logger.info("Database schema is current.")
