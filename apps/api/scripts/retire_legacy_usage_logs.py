"""Inspect or remove the superseded request log after all API replicas switch."""

import argparse

from sqlalchemy import inspect, text

from app.db.database import engine


def retire_legacy_usage_logs(connection, *, apply=False):
    if not inspect(connection).has_table("usage_activity_events"):
        print("No legacy request-log table.")
        return
    if not apply:
        count = connection.execute(text("SELECT count(*) FROM usage_activity_events")).scalar_one()
        print(f"Legacy request log: {count} rows. No changes made.")
        return
    if connection.dialect.name == "postgresql":
        connection.execute(text("SET LOCAL lock_timeout = '2s'"))
    connection.execute(text("DROP TABLE IF EXISTS usage_activity_events"))
    print("Removed the legacy request-log table and its indexes.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true", help="Permanently delete the old request logs.")
    args = parser.parse_args()
    with engine.begin() as connection:
        retire_legacy_usage_logs(connection, apply=args.apply)


if __name__ == "__main__":
    main()
