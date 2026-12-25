import json
import os
from concurrent.futures import ThreadPoolExecutor
from threading import Event
import tempfile
import unittest
from unittest.mock import patch
from uuid import uuid4

from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.orm import sessionmaker

from app.db import legacy_schema, schema_migrations as migrations
from app.db.database import Base
from app.db.model_registry import register_models
from app.modules.decisions.models import Decision
from app.modules.identity import service as identity


class SchemaMigrationTests(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.engine = create_engine(f"sqlite:///{directory}/migration.db")
        self.addCleanup(self.engine.dispose)
        sessions = sessionmaker(bind=self.engine)
        for module in (migrations, legacy_schema, identity):
            self.enterContext(patch.object(module, "engine", self.engine))
        self.enterContext(patch.object(identity, "SessionLocal", sessions))
        self.enterContext(patch.dict(os.environ, {"DATABASE_REQUIRE_MIGRATED_SCHEMA": "true"}))
        self.sessions = sessions

    def test_new_database_needs_explicit_upgrade_in_strict_mode(self):
        with self.assertRaisesRegex(RuntimeError, "pending"):
            migrations.prepare_runtime_schema()
        self.assertFalse(inspect(self.engine).has_table("datasets"))
        self.assertEqual(migrations.apply_pending_revisions(), (1, 2, 3, 4, 5))
        self.assertTrue(inspect(self.engine).has_table("datasets"))
        self.assertTrue(inspect(self.engine).has_table("report_analysis_jobs"))
        self.assertTrue(inspect(self.engine).has_table("saved_forecasts"))
        self.assertEqual(migrations.pending_revisions(), ())

    def test_legacy_upgrade_preserves_rows_and_is_not_replayed_at_startup(self):
        register_models()
        Base.metadata.create_all(self.engine)
        with self.sessions.begin() as db:
            db.add(Decision(id=7, title="Keep this decision", action="Try new hours",
                            clerk_user_id="usr_example", workspace_id="usr_example", dataset_id=1))
        with self.engine.begin() as connection:
            connection.execute(text("ALTER TABLE decisions DROP COLUMN planned_start_date"))

        with patch.dict(os.environ, {"DATABASE_REQUIRE_MIGRATED_SCHEMA": "false"}):
            migrations.prepare_runtime_schema()
        with self.sessions() as db:
            saved = db.get(Decision, 7)
            self.assertEqual(saved.title, "Keep this decision")
            self.assertIsNone(saved.planned_start_date)

        commands = []
        event.listen(self.engine, "before_cursor_execute", lambda _conn, _cursor, sql, *_: commands.append(sql.strip().upper()))
        migrations.prepare_runtime_schema()
        with patch.dict(os.environ, {"DATABASE_REQUIRE_MIGRATED_SCHEMA": "false"}):
            migrations.prepare_runtime_schema()
        self.assertEqual(migrations.apply_pending_revisions(), ())
        self.assertTrue(commands)
        self.assertTrue(all(sql.startswith(("SELECT", "PRAGMA")) for sql in commands), commands)

    def test_failed_revision_can_be_retried_and_is_not_marked_applied(self):
        def fail():
            raise RuntimeError("incomplete migration")

        with patch.object(migrations, "MIGRATIONS", ((1, lambda: None), (2, fail))):
            with self.assertRaisesRegex(RuntimeError, "incomplete migration"):
                migrations.apply_pending_revisions()
            self.assertEqual(migrations.pending_revisions(), (2,))
        with patch.object(migrations, "MIGRATIONS", ((1, fail), (2, lambda: None))):
            self.assertEqual(migrations.apply_pending_revisions(), (2,))
            self.assertEqual(migrations.pending_revisions(), ())

    def test_saved_forecast_revision_is_applied_to_an_existing_database(self):
        with patch.object(migrations, "MIGRATIONS", migrations.MIGRATIONS[:2]):
            migrations.apply_pending_revisions()
        with self.engine.begin() as connection:
            connection.execute(text("DROP TABLE saved_forecasts"))
        self.assertEqual(migrations.apply_pending_revisions(), (3, 4, 5))
        self.assertTrue(inspect(self.engine).has_table("saved_forecasts"))

    def test_retiring_weekly_interventions_keeps_delivery_choices_and_saved_evidence(self):
        from app.db.models import WeeklyReportPreference
        from app.modules.reports.models import BusinessReport

        with patch.object(migrations, "MIGRATIONS", migrations.MIGRATIONS[:3]):
            migrations.apply_pending_revisions()
        retired = [{"kind": "spending", "setup_id": "plan", "source_ids": [2]},
                   {"kind": "impact", "setup_id": "assessment", "source_ids": [3]}]
        profit = {"kind": "profit", "setup_id": "profit", "source_ids": [1]}
        original = json.dumps({"metrics": [], "weekly_tools": retired})
        with self.sessions.begin() as db:
            for workspace, enabled, tools in (("only-retired", 1, retired), ("mixed", 1, [profit, *retired]),
                                                ("paused", 0, [*retired, profit])):
                db.add(WeeklyReportPreference(workspace_id=workspace, enabled=enabled,
                    delivery_settings_configured=1, delivery_day="friday",
                    weekly_report_definition=json.dumps({"metrics": [], "weekly_tools": tools})))
            db.add(BusinessReport(id="archived", workspace_id="only-retired", user_id="owner",
                                  name="Sent report", definition=original, snapshot=original))
        self.assertEqual(migrations.apply_pending_revisions(), (4, 5))
        with self.sessions() as db:
            rows = {row.workspace_id: row for row in db.query(WeeklyReportPreference)}
            self.assertEqual(rows["only-retired"].enabled, 0)
            self.assertNotIn("weekly_tools", json.loads(rows["only-retired"].weekly_report_definition))
            for workspace, enabled in (("mixed", 1), ("paused", 0)):
                self.assertEqual(rows[workspace].enabled, enabled)
                self.assertEqual(rows[workspace].delivery_day, "friday")
                self.assertEqual(json.loads(rows[workspace].weekly_report_definition)["weekly_tools"], [profit])
            self.assertEqual(db.get(BusinessReport, "archived").definition, original)
            self.assertEqual(db.get(BusinessReport, "archived").snapshot, original)
        self.assertEqual(migrations.apply_pending_revisions(), ())


@unittest.skipUnless(os.getenv("DECISIONATE_TEST_POSTGRES_URL"), "An isolated PostgreSQL test database is required")
class PostgreSQLSchemaMigrationTests(unittest.TestCase):
    def test_parallel_deployments_apply_each_revision_once(self):
        url = os.environ["DECISIONATE_TEST_POSTGRES_URL"]
        admin = create_engine(url)
        self.addCleanup(admin.dispose)
        schema = f"schema_migration_{uuid4().hex}"
        with admin.begin() as connection:
            connection.execute(text(f"CREATE SCHEMA {schema}"))
        try:
            target = create_engine(url, connect_args={"options": f"-csearch_path={schema} -clock_timeout=5000"})
            try:
                started, release, second_lock_attempt = Event(), Event(), Event()
                calls = []

                @event.listens_for(target, "before_cursor_execute")
                def observe_lock_attempt(_connection, _cursor, sql, *_):
                    if started.is_set() and "pg_advisory_lock(" in sql:
                        second_lock_attempt.set()

                def upgrade():
                    calls.append(1)
                    started.set()
                    if not release.wait(timeout=5):
                        raise TimeoutError("Migration fixture timed out")
                    with target.begin() as connection:
                        connection.execute(text("CREATE TABLE example (id INTEGER PRIMARY KEY)"))

                with patch.object(migrations, "engine", target), patch.object(migrations, "MIGRATIONS", ((1, upgrade),)):
                    with ThreadPoolExecutor(max_workers=2) as pool:
                        first = pool.submit(migrations.apply_pending_revisions)
                        self.assertTrue(started.wait(timeout=5))
                        second = pool.submit(migrations.apply_pending_revisions)
                        try:
                            self.assertTrue(second_lock_attempt.wait(timeout=5))
                        finally:
                            release.set()
                        self.assertEqual(first.result(timeout=10), (1,))
                        self.assertEqual(second.result(timeout=10), ())
                self.assertEqual(calls, [1])
            finally:
                target.dispose()
        finally:
            with admin.begin() as connection:
                connection.execute(text(f"DROP SCHEMA {schema} CASCADE"))
