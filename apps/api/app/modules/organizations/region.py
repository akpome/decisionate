import json

from fastapi import HTTPException

from app.db.models import DataSourceConnection, Organization, WeeklyReportPreference
from app.infrastructure.ingestion_jobs import lock_workspace_queue
from app.modules.datasets.services.scheduling import read_connection_schedule_details, write_connection_schedule
from app.modules.datasets.services.sources import get_dataset_source


def workspace_timezone(db, workspace):
    return db.query(Organization.workspace_timezone).filter_by(owner_user_id=workspace).scalar()


def set_workspace_timezone(db, organization, zone):
    from app.modules.reports.weekly import weekly_timezones

    if zone not in weekly_timezones():
        raise HTTPException(422, "Choose a supported time zone.")
    if organization.workspace_timezone == zone:
        return
    workspace = organization.owner_user_id
    lock_workspace_queue(db, "weekly-settings:" + workspace)
    organization.workspace_timezone = zone
    # Update the live schedules in the same transaction, never past reports or queued jobs.
    preference = db.query(WeeklyReportPreference).filter_by(workspace_id=workspace).with_for_update().first()
    if preference and preference.weekly_report_definition:
        definition = json.loads(preference.weekly_report_definition)
        definition["reporting_timezone"] = zone
        preference.weekly_report_definition = json.dumps(definition, sort_keys=True, separators=(",", ":"))

    legacy = DataSourceConnection.workspace_id.is_(None) & (DataSourceConnection.user_id == workspace)
    connections = db.query(DataSourceConnection).filter(
        (DataSourceConnection.workspace_id == workspace) | legacy
    ).with_for_update().all()
    for connection in connections:
        source = get_dataset_source(connection.source_type)
        if source and "scheduled" in source.get("sync_modes", []):
            enabled, interval, *_ = read_connection_schedule_details(connection.connection_config)
            connection.connection_config = write_connection_schedule(
                connection.connection_config, enabled, interval, timezone_name=zone
            )
