import json
import unittest
from datetime import datetime, timezone
from unittest.mock import patch

from fastapi import BackgroundTasks, HTTPException, Request
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.db.database import Base
from app.db.models import DataSourceConnection, Dataset, OAuthCredential, utc_now
from app.modules.auth_context import AuthContext
from app.modules.datasets import router
from app.modules.datasets.schemas import DataSourceConnectionCreate, DataSourceConnectionSchedule, DataSourceConnectionUpdate
from app.modules.datasets.services.scheduling import connection_sync_is_due
from app.modules.datasets.services.connectors import ConnectorUnavailable
from app.modules.oauth import router as oauth
from app.modules.oauth.router import get_workspace_connection


class ConnectorActivationTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        engine = create_engine("sqlite:///:memory:")
        self.addCleanup(engine.dispose)
        Base.metadata.create_all(engine)
        self.sessions = sessionmaker(bind=engine)
        self.enterContext(patch.object(router, "SessionLocal", self.sessions))
        self.request = self.workspace_request("workspace")

    def workspace_request(self, workspace):
        request = Request({"type": "http", "headers": []})
        request.state._decisionate_auth_context = AuthContext("owner", workspace, "owner")
        return request

    def add_connection(self, source="shopify", *, config=None, user="owner", workspace="workspace", **kwargs):
        with self.sessions() as db:
            row = DataSourceConnection(
                source_type=source, display_name=source, user_id=user, workspace_id=workspace,
                connection_config=json.dumps(config or {}), **kwargs,
            )
            db.add(row)
            db.commit()
            return row.id

    async def list_ids(self, request=None):
        return {row["id"] for row in await router.get_source_connections(request or self.request)}

    async def test_schedule_detected_on_first_activation_and_preserved_on_reconnect(self):
        draft = self.add_connection("shopify")
        for source in ("shopify", "stripe"):
            created = await router.create_source_connection(
                self.request, DataSourceConnectionCreate(source_type=source, sync_timezone="America/Halifax"),
            )
            if source == "shopify":
                self.assertEqual(created["id"], draft)
            self.assertEqual(created["sync_timezone"], "America/Halifax")
            self.assertTrue(created["sync_timezone_configured"])
            with self.sessions() as db:
                config = json.loads(db.get(DataSourceConnection, created["id"]).connection_config)
                self.assertTrue(config["_sync_anchor_date"])
            repeated = await router.create_source_connection(
                self.request, DataSourceConnectionCreate(source_type=source, sync_timezone="America/Toronto"),
            )
            self.assertEqual(repeated["sync_timezone"], "America/Halifax")

    async def test_default_utc_is_distinct_from_a_saved_utc_schedule(self):
        connection_id = self.add_connection("shopify", status="connected")
        original, = await router.get_source_connections(self.request)
        self.assertFalse(original["sync_timezone_configured"])
        updated = await router.update_source_connection_schedule(
            self.request, connection_id, DataSourceConnectionSchedule(timezone="UTC"),
        )
        self.assertTrue(updated["sync_timezone_configured"])
        self.assertEqual(updated["sync_timezone"], "UTC")
        with self.sessions() as db:
            config = json.loads(db.get(DataSourceConnection, connection_id).connection_config)
            self.assertTrue(config["_sync_anchor_date"])

    def test_halifax_sync_stays_at_eight_local_after_daylight_saving_changes(self):
        for month, hour in ((1, 12), (7, 11)):
            for interval in (24, 168):
                due = datetime(2026, month, 12, hour, tzinfo=timezone.utc)
                def is_due(now):
                    return connection_sync_is_due(
                        None, now, interval, "08:00", "America/Halifax",
                        due.date().isoformat(), (due.weekday() + 1) % 7,
                    )
                self.assertFalse(is_due(due.replace(hour=hour - 1, minute=59)))
                self.assertTrue(is_due(due))

    async def test_opening_connections_keeps_reconnect_warning_and_scheduler_retries_unsent_email(self):
        connection_id = self.add_connection(
            "quickbooks", config={"company_id": "123"}, authorization_error="Access revoked",
            authorization_error_at=utc_now(),
        )
        await self.list_ids()
        with self.sessions() as db, patch.object(router, "notify_workspace_owner_of_authorization_failure") as notify:
            connection = db.get(DataSourceConnection, connection_id)
            self.assertEqual(connection.authorization_error, "Access revoked")
            self.assertIsNone(router.queue_due_source_connection(db, connection, BackgroundTasks(), utc_now()))
            notify.assert_called_once_with(db, connection)

    async def test_failed_sage_business_refresh_notifies_on_access_loss_only(self):
        connection_id = self.add_connection("sage", status="connected")
        self.request.state.auth_context = AuthContext("owner", "workspace", "owner")
        with patch.object(oauth, "SessionLocal", self.sessions), patch.object(
            oauth, "notify_workspace_owner_of_authorization_failure"
        ) as notify, patch.object(oauth, "get_oauth_access_token", side_effect=[
            ConnectorUnavailable("Sage authorization could not be refreshed. Try again later."),
            ConnectorUnavailable("Sage authorization has expired. Reconnect the account."),
        ]):
            for status, notices in ((502, 0), (409, 1)):
                with self.assertRaises(HTTPException) as failure:
                    await oauth.refresh_sage_businesses(self.request, connection_id)
                self.assertEqual(failure.exception.status_code, status)
                self.assertEqual(notify.call_count, notices)
        with self.sessions() as db:
            self.assertEqual(db.get(DataSourceConnection, connection_id).status, "draft")

    async def test_callback_failure_during_first_setup_is_not_a_lost_connection(self):
        connection_id = self.add_connection("shopify")
        with self.sessions() as db, patch.object(oauth, "notify_workspace_owner_of_authorization_failure") as notify:
            error = ConnectorUnavailable("Access denied")
            oauth._record_callback_access_failure(db, connection_id, error)
            notify.assert_not_called()
            connection = db.get(DataSourceConnection, connection_id)
            self.assertIsNone(connection.authorization_error)
            connection.status = "connected"
            db.commit()
            oauth._record_callback_access_failure(db, connection_id, error)
            notify.assert_called_once_with(db, connection)

    async def test_new_workspace_and_old_empty_drafts_stay_off_without_creating_rows(self):
        self.assertEqual(await self.list_ids(), set())
        self.add_connection()
        self.add_connection("stripe", config={"sync_enabled": False, "_migration_marker": True})
        self.add_connection("google_ads", status="needs_setup")
        self.assertEqual(await self.list_ids(), set())
        with self.sessions() as db:
            self.assertEqual(db.query(DataSourceConnection).count(), 3)

    async def test_switching_on_reuses_and_activates_only_the_selected_draft(self):
        selected_id = self.add_connection()
        self.add_connection("stripe")
        payload = DataSourceConnectionCreate(source_type="shopify")
        response = await router.create_source_connection(self.request, payload)
        self.assertEqual(response["id"], selected_id)
        self.assertFalse(response["has_config"])
        self.assertEqual(await self.list_ids(), {selected_id})
        await router.update_source_connection(self.request, selected_id, DataSourceConnectionUpdate(connection_config={}))
        self.assertEqual(await self.list_ids(), {selected_id})
        await router.create_source_connection(self.request, payload)
        with self.sessions() as db:
            self.assertEqual(db.query(DataSourceConnection).count(), 2)
            config = json.loads(db.get(DataSourceConnection, selected_id).connection_config)
            self.assertIs(config.get(router.CONNECTOR_ADDED_KEY), True)
        await router.delete_source_connection(self.request, selected_id)
        self.assertEqual(await self.list_ids(), set())

    async def test_legacy_config_authorization_history_and_imported_data_are_kept(self):
        configured = self.add_connection(config={"shop_domain": "example.myshopify.com"})
        authorized = self.add_connection("google_analytics", status="connected")
        synced = self.add_connection("google_ads", last_synced_at=utc_now())
        data = self.add_connection("meta_ads")
        credential = self.add_connection("xero")
        with self.sessions() as db:
            db.add(Dataset(user_id="owner", workspace_id="workspace", source_type="meta_ads",
                           source_config=json.dumps({"connection_id": data}),
                           file_name="meta.parquet", file_path="meta.parquet", row_count=1, column_count=1))
            db.add(OAuthCredential(connection_id=credential, source_type="xero", workspace_id="workspace"))
            db.commit()
        self.assertEqual(await self.list_ids(), {configured, authorized, synced, data, credential})

    async def test_legacy_personal_connection_does_not_appear_or_get_reused_in_a_client_workspace(self):
        personal = self.add_connection(workspace=None, status="connected")
        self.add_connection(workspace=None, user="another", status="connected")
        legacy_snapshot = self.add_connection("meta_ads", workspace=None)
        with self.sessions() as db:
            db.add(Dataset(user_id="owner", source_type="meta_ads",
                           source_config=json.dumps({"connection_id": legacy_snapshot}), file_name="old.parquet",
                           file_path="old.parquet", row_count=1, column_count=1))
            db.commit()
        self.assertEqual(await self.list_ids(self.workspace_request("owner")), {personal, legacy_snapshot})
        self.assertEqual(await self.list_ids(), set())
        auth = self.request.state._decisionate_auth_context
        with self.sessions() as db, self.assertRaises(HTTPException) as error:
            get_workspace_connection(db, personal, auth)
        self.assertEqual(error.exception.status_code, 404)
        selected = await router.create_source_connection(self.request, DataSourceConnectionCreate(source_type="shopify"))
        self.assertNotEqual(selected["id"], personal)
        self.assertEqual(await self.list_ids(), {selected["id"]})

    async def test_scheduler_ignores_placeholder_even_with_platform_credentials(self):
        placeholder = self.add_connection("stripe", config={"sync_enabled": True})
        with self.sessions() as db, patch.object(
            router, "has_source_connection_credentials", return_value=True
        ), patch.object(router, "enqueue_connector_ingestion_job") as enqueue:
            result = router.queue_due_source_connection(db, db.get(DataSourceConnection, placeholder), BackgroundTasks(), utc_now())
            self.assertIsNone(result)
            enqueue.assert_not_called()
