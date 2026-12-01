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


# Append new revisions. Never edit a revision that has shipped.
MIGRATIONS = ((1, _upgrade_legacy_schema),)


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
