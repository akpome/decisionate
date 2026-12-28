"""Durable report work. API paths only validate, enqueue, poll and save snapshots."""

import asyncio
from datetime import datetime, timedelta
import json
import time
from uuid import uuid4
from zoneinfo import ZoneInfo

from fastapi import HTTPException

from app.db.database import SessionLocal
from app.modules.applications import workspace_scoped
from app.db.models import IngestionWorkerHeartbeat, utc_now
from app.infrastructure.ingestion_jobs import lock_workspace_queue
from app.modules.correlation.catalog import reporting_timezone
from app.modules.correlation.service import allowed_run, authorize_datasets, digest, encode, snapshot
from .models import BusinessReport, CurrentWeeklyReport, ReportAnalysisJob
from .payloads import payload_metadata, read_payload, store_payload
from .catalog import require_report_sources
from .weekly_sources import weekly_dependencies
from .relationships import report_test_count
from .job_constants import ACTIVE, WORKER_NAME
from .weekly import report_source_ids


def worker_ready(db):
    heartbeat = db.get(IngestionWorkerHeartbeat, WORKER_NAME)
    return bool(heartbeat and heartbeat.last_seen_at >= utc_now() - timedelta(seconds=30))


def require_worker(db):
    if not worker_ready(db):
        raise HTTPException(503, "Report analysis is temporarily unavailable. Your selections have been preserved.")


def validate_definition(db, payload, user, workspace):
    from .decision_reviews import bind_decision_review
    from .schemas import WeeklyReportSettings
    from app.modules.organizations.region import workspace_timezone
    if len(payload.metrics) > 25 or (not payload.impact and payload.lag.maximum > 12) or report_test_count(payload.model_dump(mode="json")) > 1000:
        raise HTTPException(400, "Reports support at most 25 metrics, 12 lag periods and 1,000 pair-lag tests.")
    if payload.source_run_id:
        allowed_run(db, payload.source_run_id, user, workspace)
    definition = payload.model_dump(mode="json")
    definition["reporting_timezone"] = getattr(payload, "reporting_timezone", None) or reporting_timezone()
    if isinstance(payload, WeeklyReportSettings):
        definition["reporting_timezone"] = workspace_timezone(db, workspace) or definition["reporting_timezone"]
    if definition.get("weekly_tools"):
        from .weekly_tools import resolve_selection
        definition["weekly_tools"] = [resolve_selection(db, user, workspace, tool)[0] for tool in definition["weekly_tools"]]
    datasets = authorize_datasets(db, user, workspace, report_source_ids(definition))
    require_report_sources(datasets.values())
    if isinstance(payload, WeeklyReportSettings):
        datasets = weekly_dependencies(db, user, workspace, datasets)
    bind_decision_review(db, definition, user, workspace, required=True, editable=True)
    return definition, datasets


def weekly_configuration(db, preference, workspace, user=None):
    from app.modules.alerts.router import build_weekly_report_preference_response, weekly_business_template

    configuration = build_weekly_report_preference_response(preference).model_dump(mode="json")
    for key in ("last_sent_at", "last_send_status", "last_send_error"):
        configuration.pop(key, None)
    template = weekly_business_template(db, preference, workspace)
    if template and template.get("impact"):
        from .decision_reviews import bind_decision_review
        bind_decision_review(db, template, user or workspace, workspace)
    return {"preference": configuration, "template": template}


def enqueue(db, user, workspace, kind, definition, datasets, request_key=None):
    lock_workspace_queue(db, "reports-analysis:" + workspace)
    from app.modules.workspace_lifecycle import require_workspace_active
    require_workspace_active(workspace, db)
    key = digest([workspace, user, kind, request_key or str(uuid4())])
    existing = db.query(ReportAnalysisJob).filter_by(request_key=key).first()
    if existing:
        if json.loads(existing.definition) != definition:
            raise HTTPException(409, "This analysis request has already been used with different settings.")
        db.commit()
        return existing
    require_worker(db)
    if db.query(ReportAnalysisJob).filter(ReportAnalysisJob.workspace_id == workspace, ReportAnalysisJob.status.in_(ACTIVE)).count() >= 3:
        raise HTTPException(429, "Three analyses are already queued for this workspace. Wait for one to finish.")
    job = ReportAnalysisJob(user_id=user, workspace_id=workspace, kind=kind, request_key=key,
                            definition=encode(definition), sources=encode(snapshot(datasets)))
    db.add(job)
    db.commit()
    db.refresh(job)
    return job


def enqueue_report(db, payload, user, workspace, request_key=None):
    definition, datasets = validate_definition(db, payload, user, workspace)
    return enqueue(db, user, workspace, "report", definition, datasets, request_key)


def enqueue_weekly_preview(db, payload, user, workspace, preference, request_key=None):
    template, datasets = validate_definition(db, payload, user, workspace)
    configuration = weekly_configuration(db, preference, workspace, user)
    current = db.get(CurrentWeeklyReport, workspace)
    definition = {"configuration": {**configuration, "template": template}, "base_configuration": configuration,
                  "base_current_job_id": current.job_id if current else None,
                  "draft_preview": True, "anchor": str(datetime.now(ZoneInfo(template["reporting_timezone"])).date()),
                  "include_ai_analysis": payload.include_ai_analysis, "scheduled": False,
                  "reporting_timezone": template["reporting_timezone"], "report_only": True}
    return enqueue(db, user, workspace, "weekly_preview", definition, datasets, request_key)


def weekly_owner_recipient(db, workspace):
    from app.db.models import Organization
    from app.modules.billing.notifications import get_workspace_owner_email
    from app.modules.alerts.router import clean_recipient_emails

    organization = db.query(Organization).filter_by(owner_user_id=workspace).first()
    email = get_workspace_owner_email(db, organization) if organization else None
    if not email:
        raise HTTPException(400, "The workspace owner's email is unavailable. Update the owner's account before sending.")
    return clean_recipient_emails([email])[0]


def weekly_delivery_recipients(db, workspace, additional):
    from app.modules.alerts.router import clean_recipient_emails

    return clean_recipient_emails([weekly_owner_recipient(db, workspace), *additional])


@workspace_scoped("workspace")
def enqueue_weekly(db, user, workspace, preference, *, send=False, scheduled=False, include_ai=True, request_key=None, report_only=False, owner_only=False):
    from app.modules.alerts.router import get_alert_datasets
    from .service import complete_week

    from .weekly import preference_timezone
    zone = preference_timezone(preference)
    anchor = datetime.now(ZoneInfo(zone)).date()
    definition = {"configuration": weekly_configuration(db, preference, workspace, user), "anchor": str(anchor),
                  "include_ai_analysis": include_ai, "scheduled": scheduled, "reporting_timezone": zone, "report_only": report_only}
    if owner_only:
        if not send or scheduled:
            raise HTTPException(400, "Owner delivery is available only for a manual weekly report send.")
        if not definition["configuration"]["template"]:
            raise HTTPException(400, "Save weekly report settings before sending to the workspace owner.")
        definition["delivery"] = {"mode": "workspace_owner", "recipient": weekly_owner_recipient(db, workspace)}
    if send and not owner_only and not definition["configuration"]["preference"]["enabled"]:
        raise HTTPException(400, "Weekly KPI email notifications are not enabled")
    if scheduled:
        # One claim per workspace and completed week, even when the template changes.
        request_key = "weekly:" + complete_week(anchor)["end"]
        existing = db.query(ReportAnalysisJob).filter_by(request_key=digest([workspace, user, "weekly_send", request_key])).first()
        if existing:
            return existing
    if send and not owner_only:
        recipients = weekly_delivery_recipients(db, workspace, definition["configuration"]["preference"]["recipient_emails"])
        definition["delivery"] = {"mode": "workspace_owner_and_additional", "recipient": recipients[0], "recipients": recipients}
    template = definition["configuration"]["template"]
    if template and not template.get("metrics") and not template.get("weekly_tools"):
        raise HTTPException(400, "Choose at least one supported weekly analysis before previewing or sending.")
    datasets = (authorize_datasets(db, user, workspace, report_source_ids(template))
                if template else {item.id: item for item in get_alert_datasets(db, workspace)})
    authorize_datasets(db, user, workspace, datasets)
    if template:
        require_report_sources(datasets.values())
    datasets = weekly_dependencies(db, user, workspace, datasets)
    kind = "weekly_owner_send" if owner_only else "weekly_send" if send else "weekly_preview"
    return enqueue(db, user, workspace, kind, definition, datasets, request_key)


def verify_job_actor(job):
    from app.modules.auth_context import is_agency_managed_client_workspace, is_agency_owner_access_enabled, verify_workspace_membership, workspace_is_independent
    from app.modules.workspace_lifecycle import require_workspace_active
    require_workspace_active(job.workspace_id)

    if job.user_id == job.workspace_id:
        role = "owner"
    elif is_agency_managed_client_workspace(job.user_id, job.workspace_id):
        if not is_agency_owner_access_enabled(job.workspace_id):
            raise HTTPException(403, "Workspace access was revoked. Generate a new analysis after access is restored.")
        role = "managed_client"
    else:
        role = verify_workspace_membership(job.user_id, job.workspace_id)
        if ":client:" in job.workspace_id and role == "owner" and not workspace_is_independent(job.workspace_id):
            role = "client_owner"
    if job.kind in {"weekly_send", "weekly_owner_send"} or job.kind == "weekly_preview" and not json.loads(job.definition).get("report_only"):
        from app.modules.alerts.router import require_weekly_report_manager
        require_weekly_report_manager(role)
    if job.kind == "weekly_preview" and json.loads(job.definition).get("draft_preview"):
        from app.modules.alerts.router import require_weekly_report_manager
        require_weekly_report_manager(role)
    from .decision_reviews import review_study, REVIEW_ROLES
    study = review_study(json.loads(job.definition))
    if job.kind == "report" and study and study.get("decision_id") and role not in REVIEW_ROLES:
        raise HTTPException(403, "Read-only users can view assessments but cannot save decision reviews.")


def allowed_job(db, identity, user, workspace, *, for_update=False):
    query = db.query(ReportAnalysisJob).populate_existing().filter_by(id=identity, workspace_id=workspace, user_id=user)
    job = (query.with_for_update() if for_update else query).first()
    if job is None:
        raise HTTPException(404, "Analysis job not found")
    if job.kind in {"weekly_send", "weekly_owner_send"} or job.kind == "weekly_preview" and not json.loads(job.definition).get("report_only") or (json.loads(job.definition).get("impact") or {}).get("decision_id"):
        verify_job_actor(job)
    authorize_datasets(db, user, workspace, [int(key) for key in json.loads(job.sources)])
    return job


def job_response(job, *, include_result=False):
    result = payload_metadata(job.result)
    definition = json.loads(job.definition)
    is_delivery = job.kind in {"weekly_send", "weekly_owner_send"}
    retry_safe = not is_delivery or bool(result is not None and result.get("delivery_started") is False)
    return {"job_id": job.id, "kind": job.kind, "status": job.status, "phase": job.phase,
            "created_at": job.created_at.isoformat() + "Z", "error": job.error,
            "definition": definition if job.kind == "report" else definition.get("configuration", {}).get("template") if definition.get("draft_preview") else None,
            "weekly_settings_saved": bool(result and result.get("weekly_settings_saved")),
            "error_status": job.error_status, "saved_report_id": job.saved_report_id,
            "retry_safe": job.status == "failed" and retry_safe,
            "result": read_payload(job.result) if include_result and job.status == "succeeded" and job.result else None}


def cancel_job(db, job):
    if job.kind in {"weekly_send", "weekly_owner_send"} and job.phase == "sending":
        raise HTTPException(409, "Email delivery has already started and cannot be cancelled.")
    db.query(ReportAnalysisJob).filter(ReportAnalysisJob.id == job.id, ReportAnalysisJob.status.in_(ACTIVE)).update(
        {"status": "cancelled", "phase": "cancelled", "result": None, "completed_at": utc_now()}, synchronize_session=False)
    db.commit()
    db.refresh(job)
    return job_response(job)


def save_completed_job(db, identity, user, workspace, *, commit=True, name=None):
    from .decision_reviews import attach_review_target, save_decision_review
    from .payloads import read_named_report, with_report_name
    job = allowed_job(db, identity, user, workspace, for_update=True)
    if job.status != "succeeded" or job.kind not in {"report", "weekly_preview"}:
        raise HTTPException(409, "Wait for report analysis to finish before saving.")
    if job.saved_report_id:
        existing = db.get(BusinessReport, job.saved_report_id)
        if existing:
            result = {**read_named_report(existing), "report_id": existing.id, "analysis_job_id": job.id}
            attach_review_target(result, db, user, workspace)
            return result
        raise HTTPException(410, "This saved report was deleted. Generate a new preview to save it again.")
    result = read_payload(job.result)
    if job.kind == "weekly_preview":
        result = result.get("cross_dataset_report", result)
        result["weekly_report"] = True
        result["weekly_history_kind"] = "evidence"
        minimum = 1 if result["definition"].get("scope") == "single" else 2
        if not result.get("tools_only") and len({item["dataset_id"] for item in result["definition"]["metrics"]}) < minimum:
            raise HTTPException(400, "This weekly report does not have enough available metrics to save a snapshot.")
    if name:
        result = with_report_name(result, name)
    report = BusinessReport(workspace_id=workspace, user_id=user, name=result["name"],
                            definition=encode(result["definition"]), snapshot="{}")
    db.add(report)
    db.flush()
    save_decision_review(db, job, result, report)
    report.snapshot = store_payload(db, result)
    job.saved_report_id = report.id
    if commit:
        db.commit()
    return {**result, "report_id": report.id, "analysis_job_id": job.id}


async def wait_for_job(identity, user, workspace, *, timeout=45):
    """Compatibility for older clients. No calculation takes place in the API."""
    from starlette.concurrency import run_in_threadpool

    deadline = time.monotonic() + timeout
    while True:
        with SessionLocal() as db:
            job = allowed_job(db, identity, user, workspace)
            if job.status == "succeeded":
                return await run_in_threadpool(read_payload, job.result)
            if job.status not in ACTIVE:
                raise HTTPException(job.error_status or 409, job.error or "Analysis was cancelled. Generate another preview.")
        if time.monotonic() >= deadline:
            raise HTTPException(504, "Analysis is still queued or running. Open Reports to retrieve the completed result.", headers={"X-Analysis-Job-Id": identity})
        await asyncio.sleep(.5)
