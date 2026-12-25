"""Independent weekly settings; instant-analysis time units never become weeks."""

from datetime import datetime, timezone
from functools import lru_cache
import json
from zoneinfo import ZoneInfo, available_timezones

from app.modules.correlation.catalog import reporting_timezone
from app.modules.correlation.defaults import MAXIMUM_LAG
from app.modules.correlation.schemas import LagPolicy
from .anomalies import historical_start
from .names import weekly_report_name
from .payloads import read_payload, store_payload, update_payload_metadata, with_report_name
from .service import complete_week, previous_window


RETIRED_WEEKLY_TOOLS = {"spending", "impact"}


def without_retired_weekly_tools(definition):
    """Filter active setups, never archived results or their source references."""
    selected = definition.get("weekly_tools") or []
    if not isinstance(selected, list):
        return definition
    remaining = [tool for tool in selected if not isinstance(tool, dict) or tool.get("kind") not in RETIRED_WEEKLY_TOOLS]
    if len(remaining) == len(selected):
        return definition
    value = dict(definition)
    if remaining:
        value["weekly_tools"] = remaining
    else:
        value.pop("weekly_tools", None)
    return value


def report_source_ids(definition):
    ids = {item["dataset_id"] for item in definition["metrics"]}
    for tool in definition.get("weekly_tools", []):
        ids.update(tool["source_ids"])
    return ids


def weekly_context(anchor=None, zone=None):
    zone = zone or reporting_timezone()
    anchor = anchor or datetime.now(ZoneInfo(zone)).date()
    window = complete_week(anchor)
    return {"window": window, "history_window": {"start": historical_start(anchor), "end": previous_window(window)["end"]},
            "reporting_timezone": zone}


@lru_cache(maxsize=1)
def weekly_timezones():
    """Offer the same IANA zones that the reporting API actually accepts."""
    regions = {"Africa", "America", "Antarctica", "Arctic", "Asia", "Atlantic",
               "Australia", "Europe", "Indian", "Pacific"}
    fixed = {f"Etc/GMT{-hours:+d}" for hours in range(-12, 15) if hours}
    return tuple(sorted({"UTC"} | {zone for zone in available_timezones()
                                   if zone.split("/")[0] in regions or zone in fixed}))


@lru_cache(maxsize=1)
def _weekly_zone_rules():
    return {zone: ZoneInfo(zone) for zone in weekly_timezones()}


def weekly_settings_context(zone=None, *, now=None):
    """Use one server instant for every reporting timezone in the selector."""
    zone = zone or reporting_timezone()
    now = now or datetime.now(timezone.utc)
    context = weekly_context(anchor=now.astimezone(ZoneInfo(zone)).date(), zone=zone)
    default_end = context["window"]["end"]
    # Most zones have the same completed week. Send only the exceptions near
    # Monday boundaries rather than duplicating every date in the response.
    overrides = {}
    for candidate, rules in _weekly_zone_rules().items():
        end = complete_week(now.astimezone(rules).date())["end"]
        if end != default_end:
            overrides[candidate] = end
    return {**context, "available_timezones": weekly_timezones(), "timezone_week_ends": overrides}


def preference_timezone(preference):
    definition = json.loads(preference.weekly_report_definition or "{}") if preference else {}
    if not isinstance(definition, dict):
        raise ValueError("Invalid weekly reporting settings")
    return definition.get("reporting_timezone") or reporting_timezone()


def weekly_settings_copy(definition):
    definition = without_retired_weekly_tools(definition)
    value = {**definition, "name": weekly_report_name(definition.get("name")), "scope": "multi", "grain": "weekly", "included_findings": None, "source_run_id": None}
    value.pop("metric_targets", None)
    if len({item["dataset_id"] for item in definition.get("metrics") or []}) == 1 and not value.get("impact"):
        value.update(scope="single", include_relationships=False, lag=LagPolicy().model_dump(), pair_directions=[], excluded_pairs=[])
    elif value.get("relationship_roles"):
        maximum = definition.get("lag", {}).get("maximum", MAXIMUM_LAG) if definition.get("grain") == "weekly" else MAXIMUM_LAG
        value.update(lag=LagPolicy(enabled=True, minimum=1, maximum=maximum, direction="a_leads_b").model_dump(), pair_directions=[], excluded_pairs=[])
    elif value.get("forecast_outcome"):
        value.update(include_relationships=False, lag=LagPolicy().model_dump(), pair_directions=[], excluded_pairs=[])
    elif definition.get("grain") != "weekly":
        # A daily/monthly lag cannot be reinterpreted as the same number of weeks.
        value["lag"] = {"enabled": True, "minimum": 0, "maximum": MAXIMUM_LAG, "direction": "a_leads_b"}
        value["pair_directions"] = [{**pair, "direction": "same_period"} for pair in definition.get("pair_directions") or []]
    return value


def apply_weekly_settings(db, definition, workspace):
    from app.db.models import WeeklyReportPreference
    from app.modules.organizations.region import workspace_timezone
    from app.modules.correlation.engine import metric_id
    from app.modules.correlation.service import encode
    from app.infrastructure.ingestion_jobs import lock_workspace_queue

    lock_workspace_queue(db, "weekly-settings:" + workspace)
    zone = workspace_timezone(db, workspace)
    if zone:
        definition = {**definition, "reporting_timezone": zone}
    preference = db.query(WeeklyReportPreference).filter_by(workspace_id=workspace).with_for_update().first()
    if preference is None:
        preference = WeeklyReportPreference(workspace_id=workspace, enabled=0)
        db.add(preference)
    if not preference.delivery_settings_configured:
        preference.enabled = 1
    preference.weekly_report_definition = encode(definition)
    preference.business_report_id = None
    preference.metric_focus = encode([metric_id(item) for item in definition["metrics"]])
    return preference


def current_weekly_report(db, user, workspace, definition):
    from app.modules.correlation.service import authorize_datasets
    from .decision_reviews import attach_review_target
    from .models import BusinessReport, CurrentWeeklyReport
    from .service import attach_report_decisions

    current = db.get(CurrentWeeklyReport, workspace)
    if current is None:
        return None
    stored = json.loads(current.definition)
    if {**stored, "name": weekly_report_name(stored.get("name"))} != definition:
        return None
    report = read_payload(current.snapshot)
    # Normalize the current display only; sent reports and decision evidence stay immutable.
    report = with_report_name(report, weekly_report_name(stored.get("name")))
    dataset_ids = {item["dataset_id"] for item in report["definition"]["metrics"]}
    authorize_datasets(db, user, workspace, report_source_ids(report["definition"]))
    if report.get("report_id") and db.get(BusinessReport, report["report_id"]) is None:
        report.pop("report_id")
    attach_report_decisions(report, db, workspace, dataset_ids, report.get("report_id"))
    attach_review_target(report, db, user, workspace)
    return {**report, "weekly_current": True, "analysis_job_id": current.job_id}


def archive_weekly_delivery(db, job, report):
    """Freeze the exact report before sending, without changing the active setup."""
    from app.modules.correlation.service import encode
    from .models import BusinessReport

    if job.saved_report_id:
        return
    snapshot = {**report, "weekly_report": True, "weekly_history_kind": "delivery", "delivery_status": "pending"}
    archived = BusinessReport(workspace_id=job.workspace_id, user_id=job.user_id, name=report["name"],
                              definition=encode(report["definition"]), snapshot=store_payload(db, snapshot))
    db.add(archived)
    db.flush()
    job.saved_report_id = archived.id
    db.flush()


def link_weekly_delivery(digest, report_id, workspace):
    from urllib.parse import urlencode
    from app.configuration import get_runtime_configuration
    url = get_runtime_configuration().web_url.rstrip("/") + "/weekly-reports?" + urlencode({"report": report_id, "workspace_id": workspace})
    digest.review_url = digest.decision_template_url = url
    digest.cross_dataset_report["report_id"] = report_id


def confirm_weekly_delivery(db, job, sent_at):
    from .models import BusinessReport

    archive = db.get(BusinessReport, job.saved_report_id)
    archive.snapshot = update_payload_metadata(archive.snapshot, delivery_status="sent", sent_at=sent_at.isoformat())
