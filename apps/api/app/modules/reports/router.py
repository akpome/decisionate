import json
import logging
from datetime import date
from typing import Literal

import pandas as pd

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import func, or_

from app.db.database import SessionLocal
from app.db.models import Dataset, WeeklyReportPreference, utc_now
from app.modules.ai.service import generate_structured_analysis
from app.modules.correlation.catalog import metric_catalog, reporting_timezone
from app.modules.correlation.engine import metric_id
from app.modules.correlation.service import allowed_run, authorize_datasets, dataset_scope, encode
from app.modules.auth_context import WORKSPACE_ANALYSIS_WRITER_ROLES
from app.modules.datasets.services.auth import get_user_id, get_workspace_id, get_workspace_role, require_workspace_data_manager
from app.modules.datasets.services.dataset_loader import load_dataframe_from_dataset
from app.modules.datasets.services.dimension_filters import DimensionFilterError
from app.modules.forecasting.services import prepare_forecast_dataframe
from app.modules.decisions.metric_scope import selected_report_metrics
from app.modules.decisions.schemas import MetricPlan
from .decision_drafts import is_report_decision_draft
from .models import BusinessReport, CurrentWeeklyReport
from .payloads import payload_metadata, read_payload, read_named_report, store_payload, with_report_name
from .catalog import prepare_report_source, report_metric_catalog, reportable_join, require_report_sources
from .schemas import ReportDecision, ReportDefinition, ReportName, WeeklyReportSettings
from .service import attach_report_decisions, build_report, report_analysis_facts, report_anomalies, report_dates, report_summary
from .relationships import report_test_count
from .jobs import (allowed_job, cancel_job, enqueue, enqueue_report, enqueue_weekly, enqueue_weekly_preview, job_response,
                   save_completed_job, wait_for_job, worker_ready)
from .models import ReportAnalysisJob
from .decision_reviews import (allowed_decision, attach_review_target, bind_decision_review,
                               decision_reviews, review_choices, review_context, REVIEW_ROLES)
from .impact import is_impact_report


router = APIRouter(prefix="/api/v2/business-reports", tags=["business-reports"])
logger = logging.getLogger(__name__)


def database():
    with SessionLocal() as db:
        yield db


@router.post("/metric-plans/preview")
def preview_metric_plan(request: Request, payload: MetricPlan, db=Depends(database)):
    from app.modules.decisions.metric_plans import preview
    from app.modules.decisions.router import require_decision_manager
    require_decision_manager(request)
    user, workspace = identity(request)
    try:
        review, previous = preview(db, user, workspace, payload)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    return {"review": review, "previous": previous}


def identity(request):
    user = get_user_id(request)
    return user, get_workspace_id(request, user)


def check_report_sources(db, definition, user, workspace):
    from .weekly import report_source_ids
    authorize_datasets(db, user, workspace, report_source_ids(definition))


def allowed_report(db, report_id, user, workspace, *, for_update=False):
    report = (db.query(BusinessReport).filter_by(id=report_id, workspace_id=workspace).with_for_update().first()
              if for_update else db.get(BusinessReport, report_id))
    if report is None or report.workspace_id != workspace:
        raise HTTPException(404, "Report not found")
    check_report_sources(db, json.loads(report.definition), user, workspace)
    return report


def generate(db, payload, user, workspace, progress=None):
    source_run = allowed_run(db, payload.source_run_id, user, workspace)[0] if payload.source_run_id else None
    if len(payload.metrics) > 25 or (not payload.impact and payload.lag.maximum > 12):
        raise HTTPException(400, "Reports support at most 25 metrics and 12 lag periods")
    definition = payload.model_dump(mode="json")
    bind_decision_review(db, definition, user, workspace)
    if report_test_count(definition) > 1000:
        raise HTTPException(400, "Reduce the report's metrics or lag window to at most 1,000 pair-lag tests.")
    definition["reporting_timezone"] = reporting_timezone()
    datasets = authorize_datasets(db, user, workspace, [item.dataset_id for item in payload.metrics])
    require_report_sources(datasets.values())
    frames, unavailable = {}, []
    for key, dataset in datasets.items():
        try:
            frames[key] = dataset, load_dataframe_from_dataset(dataset)
        except HTTPException as error:
            if error.status_code in {401, 403}:
                raise
            unavailable.append(f"Dataset unavailable: {dataset.file_name}.")
        except Exception:
            logger.warning("Report dataset %s unavailable", key, exc_info=True)
            unavailable.append(f"Dataset unavailable: {dataset.file_name}.")
    if progress:
        progress("computing")
    try:
        result = build_report(frames, definition, unavailable=unavailable)
    except DimensionFilterError as error:
        raise HTTPException(422, str(error)) from error
    except (ValueError, KeyError) as error:
        raise HTTPException(400, "The selected metrics, date columns or saved policies are no longer available. Review the selections.") from error
    if source_run:
        result["source_analysis"] = {"run_id": source_run.id, "engine_version": source_run.engine_version,
                                     "definition": json.loads(source_run.definition),
                                     "computed_at": source_run.completed_at.isoformat() if source_run.completed_at else None,
                                     "note": "This report recalculates the selected sources. The original analysis run remains available for comparison."}
    # The computed impact answer is authoritative, even if a language model is available.
    if payload.include_ai_analysis and not payload.impact:
        if progress:
            progress("interpreting")
        context = "business report selected-metric interpretation"
        if payload.relationship_roles:
            context = ("business report selected input-to-outcome interpretation. Only describe calculated findings; "
                       "do not infer input-to-input, same-period, reverse or causal relationships")
        elif not payload.include_relationships:
            context = ("business report metric summaries and unusual changes only; relationship analysis was not requested. "
                       "Do not infer correlations or delays between metrics")
        if result.get("input_analysis"):
            context += (". The report displays its historical input evidence and any limitations separately. "
                        "Use them as context without repeating the figures. Input shares measure predictive value, "
                        "not attributed sales, causal lift or profit. Never multiply shares by revenue. "
                        "A revenue_breakdown with basis modeled_components describes the full modeled expense terms and the balance not attributed to selected expenses, reconciled to recorded revenue. Older saved breakdowns use a spending reference instead. "
                        "Never describe this as organic sales, causal attribution or the revenue guaranteed without expenses. "
                        "Only suggest supplied candidate tests. For moving money between expenses, use only a ready "
                        "spending_shift and its two percentages, never infer a transfer from single-input tests. Keep it separate from the baseline. "
                        "If results are unavailable, respect the stated limitation.")
        # As in Weekly Reports, the model may select statements, never
        # compose a new action or attach an invented amount to a finding.
        approved = {
            "summary": {
                "period": f"Report period: {result['window']['start']} to {result['window']['end']}.",
                "finding0": report_summary(result),
                "caution": "Check the source records before acting. These comparisons do not establish cause.",
                **{f"pair{i}": f["business_summary"] for i, f in enumerate(result["findings"])
                   if f["id"] in result["included_findings"] and i < 5},
            },
            "recommendations": {f"action{i}": item for i, item in enumerate(result["recommendations"])},
            "risks": {f"risk{i}": item for i, item in enumerate(result["warnings"] + result["limitations"])},
        }
        result["ai_analysis"] = generate_structured_analysis(
            context=context,
            approved_statements=approved,
            facts=report_analysis_facts(result),
            fallback_summary=report_summary(result),
            fallback_recommendations=result["recommendations"],
            fallback_risks=result["warnings"] + result["limitations"],
            workspace_id=workspace, actor_user_id=user,
        )
    attach_report_decisions(result, db, workspace, {item["dataset_id"] for item in result["definition"]["metrics"]})
    attach_review_target(result, db, user, workspace)
    return result["definition"], result


@router.get("/catalog")
def catalog(request: Request, db=Depends(database), offset: int = Query(0, ge=0), dataset_id: int | None = Query(None, ge=1),
            metadata_only: bool = Query(False), search: str = Query("", max_length=200), scope: Literal["single", "multi"] | None = None):
    user, workspace = identity(request)
    query = db.query(Dataset).filter(dataset_scope(user, workspace))
    if scope is not None:
        query = query.filter(or_(Dataset.source_type.is_(None), func.lower(func.trim(Dataset.source_type)) != "joined",
                                 Dataset.source_config.contains('"standalone_join"')))
    if dataset_id is not None:
        query = query.filter(Dataset.id == dataset_id)
    if search.strip():
        query = query.filter(or_(Dataset.file_name.icontains(search.strip(), autoescape=True),
                                 Dataset.source_type.icontains(search.strip(), autoescape=True)))
    if metadata_only:
        query = query.with_entities(Dataset.id, Dataset.file_name, Dataset.source_type, Dataset.source_config)
    page_size = 1 if dataset_id is not None else 25
    rows = query.order_by(Dataset.id).offset(offset).limit(page_size + 1).all()
    datasets = rows[:page_size]
    result = []
    for dataset in datasets:
        joined = str(dataset.source_type or "").strip().lower() == "joined"
        if joined and scope and not reportable_join(dataset):
            continue
        flags = {"reportable_join": True} if joined and reportable_join(dataset) else {}
        if metadata_only:
            result.append({"dataset_id": dataset.id, "dataset_label": dataset.file_name, "connector": dataset.source_type,
                           "date_columns": [], "metrics": [], "availability": {}, "catalog_status": "pending", **flags})
            continue
        try:
            result.append({**report_metric_catalog(dataset, load_dataframe_from_dataset(dataset)), **flags})
        except Exception:
            logger.warning("Report catalogue dataset %s unavailable", dataset.id, exc_info=True)
            result.append({"dataset_id": dataset.id, "dataset_label": dataset.file_name, "connector": dataset.source_type,
                           "date_columns": [], "metrics": [], "availability": {}, "error_code": "dataset_unavailable"})
    return {"datasets": result, "next_offset": offset + page_size if len(rows) > page_size else None}


@router.get("/from-run/{run_id}")
def from_run(run_id: str, request: Request, db=Depends(database)):
    user, workspace = identity(request)
    run, _ = allowed_run(db, run_id, user, workspace)
    definition = json.loads(run.definition)
    definition["business_question"] = "What do the combined datasets show, and which changes deserve investigation?"
    definition["source_run_id"] = run.id
    definition["lag"]["maximum"] = min(12, definition["lag"]["maximum"])
    return definition


@router.get("/dataset-anomalies/{dataset_id}")
async def single_dataset_anomalies(
    dataset_id: int, request: Request, db=Depends(database), metric: str | None = Query(None, max_length=200),
    start_date: date | None = None, period_filter: Literal["all", "1m", "1q", "6m", "1y", "2y", "3y", "5y"] = "all",
    aggregation: Literal["daily", "weekly", "monthly", "quarterly"] = "monthly",
    aggregation_type: Literal["sum", "avg", "min", "max", "count"] = "sum", seasonal_business: bool = False,
):
    user, workspace = identity(request)
    datasets = authorize_datasets(db, user, workspace, [dataset_id])
    definition = {"dataset_id": dataset_id, "metric": metric, "start_date": str(start_date) if start_date else None,
                  "period_filter": period_filter, "aggregation": aggregation, "aggregation_type": aggregation_type,
                  "seasonal_business": seasonal_business}
    job = enqueue(db, user, workspace, "dataset_anomalies", definition, datasets)
    return await wait_for_job(job.id, user, workspace)


def calculate_dataset_anomalies(db, dataset_id, user, workspace, metric=None, start_date=None, period_filter="all",
                               aggregation="monthly", aggregation_type="sum", seasonal_business=False):
    dataset = authorize_datasets(db, user, workspace, [dataset_id])[dataset_id]
    try:
        dataset, frame = prepare_report_source(dataset, load_dataframe_from_dataset(dataset))
        catalog = metric_catalog(dataset, frame)
        selected = [item for item in catalog["metrics"] if not metric or item["metric_key"] == metric]
        if not selected or not catalog["date_columns"]:
            raise HTTPException(400, "No approved selected metric with a usable date field is available for anomaly detection.")
        if len(selected) > 25:
            raise HTTPException(400, "Choose a metric to assess; reports support at most 25 selected metrics.")
        column, zone = catalog["date_columns"][0], reporting_timezone()
        normalized = frame.copy()
        normalized[column] = report_dates(frame, column, zone)
        scoped = prepare_forecast_dataframe(normalized, column, str(start_date) if start_date else None, period_filter)
        dates = pd.to_datetime(scoped[column], errors="coerce").dropna()
        if dates.empty:
            raise HTTPException(400, "No dated observations are available in this reporting window.")
        definition = {"date_range": {"start": str(dates.min().date()), "end": str(dates.max().date())},
                      "grain": aggregation, "reporting_timezone": zone, "seasonal_business": seasonal_business}
        references, metadata = [], {}
        for item in selected:
            reference = {"dataset_id": dataset_id, "metric_key": item["metric_key"], "date_column": column,
                         "aggregation": "policy" if item["aggregation"] == "policy" else aggregation_type}
            key = metric_id(reference)
            references.append(reference)
            metadata[key] = {**item, **reference, "id": key, "dataset_label": dataset.file_name}
            if reference["aggregation"] == "count":
                metadata[key].update(unit="count", currency=None)
        return report_anomalies({dataset_id: (dataset, frame)}, references, definition, metadata)
    except HTTPException:
        raise
    except (ValueError, KeyError) as error:
        raise HTTPException(400, "Anomaly detection is unavailable for the selected metric and date policy.") from error
    except Exception as error:
        logger.warning("Report anomaly dataset %s unavailable", dataset_id, exc_info=True)
        raise HTTPException(503, "Anomaly detection is temporarily unavailable. Try again shortly.") from error


@router.post("/jobs", status_code=202)
def create_job(request: Request, payload: ReportDefinition, db=Depends(database)):
    user, workspace = identity(request)
    if payload.impact:
        require_review_writer(request)
    return job_response(enqueue_report(db, payload, user, workspace, request.headers.get("Idempotency-Key")))


@router.get("/jobs")
def active_jobs(request: Request, db=Depends(database)):
    user, workspace = identity(request)
    result = []
    saved_reports = db.query(BusinessReport.id).filter_by(workspace_id=workspace)
    jobs = db.query(ReportAnalysisJob).filter_by(workspace_id=workspace, user_id=user).filter(
        ReportAnalysisJob.kind != "budget_plan",
        ReportAnalysisJob.saved_report_id.is_(None) | ReportAnalysisJob.saved_report_id.in_(saved_reports))
    for job in jobs.order_by(ReportAnalysisJob.created_at.desc()).limit(10):
        try:
            allowed_job(db, job.id, user, workspace)
            result.append(job_response(job))
        except HTTPException:
            continue
    return {"jobs": result, "worker_ready": worker_ready(db)}


@router.get("/jobs/{job_id}")
def job_status(job_id: str, request: Request, db=Depends(database)):
    user, workspace = identity(request)
    job = allowed_job(db, job_id, user, workspace)
    response = job_response(job, include_result=True)
    if response["result"] is not None and job.saved_report_id and job.kind in {"report", "weekly_preview"}:
        saved = detail(job.saved_report_id, request, db)
        if job.kind == "weekly_preview" and "cross_dataset_report" in response["result"]:
            response["result"]["cross_dataset_report"] = saved
        else:
            response["result"] = saved
    if job.kind == "weekly_preview" and response["weekly_settings_saved"]:
        current = weekly_settings(request, db).get("current_report")
        response["weekly_settings_saved"] = bool(current and current["analysis_job_id"] == job.id)
        if response["weekly_settings_saved"]:
            response["result"] = current
    return response


@router.post("/jobs/{job_id}/cancel")
def cancel_analysis(job_id: str, request: Request, db=Depends(database)):
    user, workspace = identity(request)
    return cancel_job(db, allowed_job(db, job_id, user, workspace, for_update=True))


def require_report_writer(request):
    role = get_workspace_role(request)
    if role not in WORKSPACE_ANALYSIS_WRITER_ROLES:
        raise HTTPException(403, "Read-only users cannot save shared reports")


@router.post("/jobs/{job_id}/save", status_code=201)
def save_job(job_id: str, request: Request, payload: ReportName | None = None, db=Depends(database)):
    user, workspace = identity(request)
    require_report_writer(request)
    from .decision_reviews import review_study
    study = review_study(json.loads(allowed_job(db, job_id, user, workspace).definition))
    if study and study.get("decision_id"):
        require_review_writer(request)
    return save_completed_job(db, job_id, user, workspace, name=payload.name if payload else None)


@router.post("/weekly-jobs", status_code=202)
def weekly_job(request: Request, send: bool = False, include_ai_analysis: bool = False, report_only: bool = True, db=Depends(database)):
    from app.modules.alerts.router import require_weekly_report_manager

    user, workspace = identity(request)
    if send or not report_only:
        require_weekly_report_manager(get_workspace_role(request))
    preference = db.query(WeeklyReportPreference).filter_by(workspace_id=workspace).first()
    return job_response(enqueue_weekly(db, user, workspace, preference, send=send, include_ai=include_ai_analysis,
                                     request_key=request.headers.get("Idempotency-Key"), report_only=report_only))


@router.post("/weekly-preview-jobs", status_code=202)
def preview_weekly_settings(request: Request, payload: WeeklyReportSettings, db=Depends(database)):
    user, workspace = identity(request)
    require_workspace_data_manager(request)
    if payload.impact:
        require_review_writer(request)
    preference = db.query(WeeklyReportPreference).filter_by(workspace_id=workspace).first()
    return job_response(enqueue_weekly_preview(db, payload, user, workspace, preference, request.headers.get("Idempotency-Key")))


@router.post("/jobs/{job_id}/save-weekly", status_code=201)
def save_weekly_preview(job_id: str, request: Request, name_edit: ReportName | None = None, db=Depends(database)):
    from app.infrastructure.ingestion_jobs import lock_workspace_queue
    from app.modules.correlation.service import snapshot
    from .jobs import validate_definition, weekly_configuration
    from .weekly import apply_weekly_settings, weekly_context, without_retired_weekly_tools

    user, workspace = identity(request)
    require_workspace_data_manager(request)
    require_report_writer(request)
    lock_workspace_queue(db, "weekly-settings:" + workspace)
    job = allowed_job(db, job_id, user, workspace, for_update=True)
    frozen = json.loads(job.definition)
    if job.kind != "weekly_preview" or not frozen.get("draft_preview") or job.status != "succeeded":
        raise HTTPException(409, "Preview the weekly report successfully before saving.")
    template = frozen["configuration"]["template"]
    if without_retired_weekly_tools(template) is not template:
        raise HTTPException(409, "The available weekly analyses changed. Preview the updated setup before saving.")
    result = read_payload(job.result)
    if frozen["configuration"]["template"].get("impact"):
        require_review_writer(request)
    current = db.query(CurrentWeeklyReport).filter_by(workspace_id=workspace).with_for_update().first()
    # A lost response can be retried, but an old preview cannot restore replaced work.
    if result.get("weekly_settings_saved"):
        settings = weekly_settings(request, db)
        if not settings["current_report"] or settings["current_report"]["analysis_job_id"] != job.id:
            raise HTTPException(409, "This preview was replaced. Open the current weekly report and preview your changes again.")
        return {"report": settings["current_report"], "settings": settings}
    from app.modules.organizations.region import workspace_timezone
    context = weekly_context(zone=workspace_timezone(db, workspace) or frozen.get("reporting_timezone"))
    report = result.get("cross_dataset_report", result)
    if report["window"] != context["window"] or frozen.get("reporting_timezone") != context["reporting_timezone"]:
        raise HTTPException(409, "The reporting week or timezone changed. Preview the current week before saving.")
    payload = WeeklyReportSettings.model_validate(frozen["configuration"]["template"])
    definition, datasets = validate_definition(db, payload, user, workspace)
    if definition.get("weekly_tools") != frozen["configuration"]["template"].get("weekly_tools"):
        raise HTTPException(409, "A saved analysis changed. Preview the weekly report again before saving.")
    if snapshot(datasets) != json.loads(job.sources):
        raise HTTPException(409, "A selected dataset changed. Preview the latest data before saving.")
    preference = db.query(WeeklyReportPreference).filter_by(workspace_id=workspace).with_for_update().first()
    if (weekly_configuration(db, preference, workspace, user) != frozen["base_configuration"]
            or (current.job_id if current else None) != frozen.get("base_current_job_id")):
        raise HTTPException(409, "Weekly report settings changed. Reload and preview them before saving.")
    if name_edit:
        from .names import weekly_report_name
        definition["name"] = weekly_report_name(name_edit.name)
        report = with_report_name(report, definition["name"])
    saved = ({**report, "weekly_report": True, "analysis_job_id": job.id}
             if not definition.get("impact") and not job.saved_report_id else save_completed_job(
                 db, job_id, user, workspace, commit=False, name=definition["name"] if name_edit else None))
    preference = apply_weekly_settings(db, definition, workspace)
    saved_definition = weekly_configuration(db, preference, workspace, user)["template"]
    if current is None:
        current = CurrentWeeklyReport(workspace_id=workspace)
        db.add(current)
    current.user_id, current.job_id = user, job.id
    current.definition, current.snapshot = encode(saved_definition), store_payload(db, saved)
    current.updated_at = utc_now()
    job.result = store_payload(db, {**result, "weekly_settings_saved": True,
                                    "saved_weekly_definition": saved_definition})
    db.commit()
    settings = weekly_settings(request, db)
    return {"report": settings["current_report"], "settings": settings}


@router.post("/weekly-owner-jobs", status_code=202)
def weekly_owner_job(request: Request, include_ai_analysis: bool = True, preview_job_id: str | None = None, db=Depends(database)):
    from app.modules.alerts.router import require_weekly_report_manager

    user, workspace = identity(request)
    require_weekly_report_manager(get_workspace_role(request))
    preference = db.query(WeeklyReportPreference).filter_by(workspace_id=workspace).first()
    if preview_job_id:
        from .weekly import weekly_context
        report = weekly_settings(request, db)["current_report"]
        if not report or report["analysis_job_id"] != preview_job_id:
            raise HTTPException(409, "Preview and save the weekly report before sending.")
        if report["window"] != weekly_context(zone=report["definition"].get("reporting_timezone"))["window"]:
            raise HTTPException(409, "The reporting week or weekly settings changed. Preview and save again before sending.")
    return job_response(enqueue_weekly(db, user, workspace, preference, send=True, owner_only=True,
        include_ai=include_ai_analysis, request_key=request.headers.get("Idempotency-Key")))


@router.post("/preview", deprecated=True)
async def preview(request: Request, payload: ReportDefinition, db=Depends(database)):
    user, workspace = identity(request)
    if payload.impact:
        require_review_writer(request)
    job = enqueue_report(db, payload, user, workspace, request.headers.get("Idempotency-Key"))
    return await wait_for_job(job.id, user, workspace)


@router.post("", status_code=201, deprecated=True)
async def save(request: Request, payload: ReportDefinition, db=Depends(database)):
    user, workspace = identity(request)
    require_report_writer(request)
    if payload.impact:
        require_review_writer(request)
    job = enqueue_report(db, payload, user, workspace, request.headers.get("Idempotency-Key"))
    await wait_for_job(job.id, user, workspace)
    return save_completed_job(db, job.id, user, workspace)


@router.get("")
def reports(request: Request, workflow: Literal["instant", "weekly"] | None = None,
            analysis_type: Literal["metrics", "impact"] | None = None, db=Depends(database)):
    user, workspace = identity(request)
    result = []
    # Limit matching, authorized results, not the combined history of all pages.
    records = db.query(BusinessReport).filter_by(workspace_id=workspace).order_by(BusinessReport.created_at.desc()).yield_per(100)
    weekly_ids = {row.saved_report_id for row in db.query(ReportAnalysisJob.saved_report_id).filter(
        ReportAnalysisJob.workspace_id == workspace, ReportAnalysisJob.kind == "weekly_preview",
        ReportAnalysisJob.saved_report_id.isnot(None))}
    for report in records:
        snapshot = payload_metadata(report.snapshot)
        kind = "weekly" if snapshot.get("weekly_report") or report.id in weekly_ids else "instant"
        if workflow and kind != workflow:
            continue
        definition = json.loads(report.definition)
        report_type = "impact" if definition.get("impact") else "metrics"
        if analysis_type and report_type != analysis_type:
            continue
        history_kind = snapshot.get("weekly_history_kind")
        if workflow == "weekly" and (history_kind == "evidence" or history_kind == "delivery" and snapshot.get("delivery_status") != "sent"):
            continue
        try:
            check_report_sources(db, definition, user, workspace)
        except HTTPException:
            continue
        result.append({"report_id": report.id, "name": report.name, "workflow": kind, "created_at": report.created_at.isoformat() + "Z",
                       "history_kind": history_kind or "saved", "window": snapshot.get("window"), "sent_at": snapshot.get("sent_at")})
        if len(result) == 100:
            break
    return result


@router.get("/weekly-preview")
async def weekly_preview(request: Request, db=Depends(database)):
    user, workspace = identity(request)
    preference = db.query(WeeklyReportPreference).filter_by(workspace_id=workspace).first()
    job = enqueue_weekly(db, user, workspace, preference, include_ai=False, report_only=True)
    return await wait_for_job(job.id, user, workspace)


@router.get("/weekly-settings")
def weekly_settings(request: Request, db=Depends(database)):
    from app.modules.alerts.router import weekly_business_template
    from .weekly import current_weekly_report, weekly_settings_context

    user, workspace = identity(request)
    preference = db.query(WeeklyReportPreference).filter_by(workspace_id=workspace).first()
    definition = weekly_business_template(db, preference, workspace)
    from app.modules.organizations.region import workspace_timezone
    zone = workspace_timezone(db, workspace)
    context = weekly_settings_context(zone=zone or (definition or {}).get("reporting_timezone"))
    context["workspace_timezone"] = zone
    current = current_weekly_report(db, user, workspace, definition) if definition else None
    if definition:
        check_report_sources(db, definition, user, workspace)
        definition = {**definition, "date_range": context["history_window"]}
    return {"definition": definition, "current_report": current, "enabled": bool(preference and preference.enabled), **context}


@router.post("/weekly-current/evidence", status_code=201)
def save_current_weekly_evidence(request: Request, preview_job_id: str = Query(..., min_length=1, max_length=120), db=Depends(database)):
    from app.infrastructure.ingestion_jobs import lock_workspace_queue
    user, workspace = identity(request)
    require_report_writer(request)
    lock_workspace_queue(db, "weekly-settings:" + workspace)
    report = weekly_settings(request, db)["current_report"]
    if not report or report["analysis_job_id"] != preview_job_id:
        raise HTTPException(409, "The current weekly report changed. Open it again before linking decision evidence.")
    if report.get("report_id"):
        return report
    if report["definition"].get("impact"):
        raise HTTPException(409, "This assessment's evidence was deleted. Preview and save a new assessment.")
    frozen = {key: value for key, value in report.items() if key != "weekly_current"}
    frozen["weekly_history_kind"] = "evidence"
    archive = BusinessReport(workspace_id=workspace, user_id=user, name=report["name"],
                             definition=encode(report["definition"]), snapshot=store_payload(db, frozen))
    db.add(archive)
    db.flush()
    current = db.get(CurrentWeeklyReport, workspace)
    current.snapshot = store_payload(db, {**frozen, "report_id": archive.id})
    job = db.get(ReportAnalysisJob, current.job_id)
    if job and not job.saved_report_id:
        job.saved_report_id = archive.id
    db.commit()
    return {**report, "report_id": archive.id}


@router.patch("/weekly-current/name")
def rename_current_weekly_report(request: Request, payload: ReportName, preview_job_id: str = Query(..., min_length=1, max_length=120), db=Depends(database)):
    from app.infrastructure.ingestion_jobs import lock_workspace_queue
    from .names import weekly_report_name
    user, workspace = identity(request)
    require_workspace_data_manager(request)
    require_report_writer(request)
    lock_workspace_queue(db, "weekly-settings:" + workspace)
    report = weekly_settings(request, db)["current_report"]
    if not report or report["analysis_job_id"] != preview_job_id:
        raise HTTPException(409, "The current weekly report changed. Reopen it before editing its name.")
    if report["definition"].get("impact"):
        require_review_writer(request)
    preference = db.query(WeeklyReportPreference).filter_by(workspace_id=workspace).with_for_update().one()
    current = db.query(CurrentWeeklyReport).filter_by(workspace_id=workspace).with_for_update().one()
    if not preference.weekly_report_definition:
        raise HTTPException(409, "Preview and save this older weekly setup before renaming it.")
    name = weekly_report_name(payload.name)
    # Change only the active title. Keep already-sent reports, linked evidence,
    # delivery preferences and the calculated current snapshot untouched.
    preference.weekly_report_definition = encode({**json.loads(preference.weekly_report_definition), "name": name})
    current.definition = encode({**json.loads(current.definition), "name": name})
    db.commit()
    settings = weekly_settings(request, db)
    return {"report": settings["current_report"], "settings": settings}


@router.put("/weekly-settings")
def update_weekly_settings(request: Request, payload: WeeklyReportSettings, db=Depends(database)):
    from .jobs import validate_definition
    from .weekly import apply_weekly_settings

    user, workspace = identity(request)
    require_workspace_data_manager(request)
    definition, _ = validate_definition(db, payload, user, workspace)
    apply_weekly_settings(db, definition, workspace)
    db.commit()
    return weekly_settings(request, db)


@router.delete("/weekly-settings")
def delete_weekly_settings(request: Request, db=Depends(database)):
    from app.infrastructure.ingestion_jobs import lock_workspace_queue
    _, workspace = identity(request)
    require_workspace_data_manager(request)
    lock_workspace_queue(db, "weekly-settings:" + workspace)
    preference = db.query(WeeklyReportPreference).filter_by(workspace_id=workspace).with_for_update().first()
    if preference:
        clear_weekly_template(preference)
    db.query(CurrentWeeklyReport).filter_by(workspace_id=workspace).delete(synchronize_session=False)
    db.commit()
    return weekly_settings(request, db)


@router.get("/weekly-template")
def weekly_template_status(request: Request, db=Depends(database)):
    _, workspace = identity(request)
    preference = db.query(WeeklyReportPreference).filter_by(workspace_id=workspace).first()
    report_id = preference.business_report_id if preference else None
    name = db.query(BusinessReport.name).filter_by(id=report_id, workspace_id=workspace).scalar() if report_id else None
    return {"report_id": report_id, "name": name,
            "enabled": bool(preference.enabled) if preference else False}


def clear_weekly_template(preference):
    preference.business_report_id = None
    preference.weekly_report_definition = None
    preference.metric_focus = None
    # Removing the selected template must not silently send a different report.
    preference.enabled = 0


@router.delete("/weekly-template")
def remove_weekly_template(request: Request, report_id: str = Query(..., min_length=1, max_length=120), db=Depends(database)):
    _, workspace = identity(request)
    require_workspace_data_manager(request)
    preference = db.query(WeeklyReportPreference).filter_by(workspace_id=workspace).with_for_update().first()
    if preference and preference.enabled and not preference.business_report_id:
        raise HTTPException(409, "The weekly template has changed. Refresh before removing it.")
    if preference and preference.business_report_id:
        if preference.business_report_id != report_id:
            raise HTTPException(409, "The weekly template has changed. Refresh before removing it.")
        clear_weekly_template(preference)
        db.commit()
    return {"report_id": None, "name": None, "enabled": bool(preference.enabled) if preference else False}


def require_review_writer(request):
    if get_workspace_role(request) not in REVIEW_ROLES:
        raise HTTPException(403, "Read-only users can view assessments but cannot save decision reviews.")


@router.get("/review-decisions")
def impact_decision_choices(request: Request, db=Depends(database), search: str = Query("", max_length=200), offset: int = Query(0, ge=0)):
    user, workspace = identity(request)
    return review_choices(db, user, workspace, search=search.strip(), offset=offset)


@router.get("/review-decisions/{decision_id}")
def impact_decision_context(decision_id: int, request: Request, db=Depends(database)):
    user, workspace = identity(request)
    return review_context(db, allowed_decision(db, decision_id, user, workspace), user, workspace)


@router.get("/decision-reviews/{decision_id}")
def impact_decision_history(decision_id: int, request: Request, db=Depends(database), offset: int = Query(0, ge=0)):
    user, workspace = identity(request)
    return decision_reviews(db, allowed_decision(db, decision_id, user, workspace), user, workspace, offset)


@router.get("/{report_id}")
def detail(report_id: str, request: Request, db=Depends(database)):
    user, workspace = identity(request)
    report = allowed_report(db, report_id, user, workspace)
    snapshot = read_named_report(report)
    if not snapshot.get("weekly_report") and db.query(ReportAnalysisJob.id).filter_by(
            workspace_id=workspace, saved_report_id=report.id, kind="weekly_preview").first():
        snapshot["weekly_report"] = True
    attach_report_decisions(snapshot, db, workspace, {item["dataset_id"] for item in snapshot["definition"]["metrics"]}, report.id)
    snapshot["report_id"] = report.id
    attach_review_target(snapshot, db, user, workspace)
    return snapshot


@router.patch("/{report_id}/name")
def rename_report(report_id: str, request: Request, payload: ReportName, db=Depends(database)):
    user, workspace = identity(request)
    require_report_writer(request)
    report = allowed_report(db, report_id, user, workspace, for_update=True)
    if (json.loads(report.definition).get("impact") or {}).get("decision_id"):
        require_review_writer(request)
    report.name = payload.name
    db.commit()
    return detail(report_id, request, db)


@router.delete("/{report_id}")
def delete_report(report_id: str, request: Request, db=Depends(database)):
    _, workspace = identity(request)
    require_workspace_data_manager(request)
    report = db.query(BusinessReport).filter_by(id=report_id, workspace_id=workspace).with_for_update().first()
    if report is None:
        raise HTTPException(404, "Report not found")
    preference = db.query(WeeklyReportPreference).filter_by(workspace_id=workspace).with_for_update().first()
    linked_template = bool(preference and preference.business_report_id == report.id)
    removed_template = bool(linked_template and not preference.weekly_report_definition)
    if removed_template:
        clear_weekly_template(preference)
    elif linked_template:
        preference.business_report_id = None
    db.query(ReportAnalysisJob).filter_by(saved_report_id=report.id).delete(synchronize_session=False)
    from .models import DecisionImpactReview
    db.query(DecisionImpactReview).filter_by(report_id=report.id).update({"report_id": None}, synchronize_session=False)
    from .models import ReportShare
    db.query(ReportShare).filter_by(report_id=report.id).delete(synchronize_session=False)
    from app.modules.sharing_links import SharedLink, link_table_exists
    if link_table_exists(db):
        db.query(SharedLink).filter_by(report_id=report.id).delete(synchronize_session=False)
    db.delete(report)
    db.commit()
    return {"report_id": report_id, "deleted": True, "weekly_template_removed": removed_template}


def report_decision_evidence(report):
    snapshot = read_named_report(report)
    try:
        metrics = selected_report_metrics(snapshot)
    except ValueError as error:
        raise HTTPException(400, "The saved report's selected metrics are unavailable. Generate a new report.") from error
    if not metrics or snapshot["status"] != "ready":
        raise HTTPException(400, "Resolve report coverage before using this report as decision evidence")
    metric_ids = {item["id"] for item in metrics}
    findings = [] if is_impact_report(snapshot) else [{key: value for key, value in item.items() if key != "evidence"}
                for item in snapshot["findings"] if item["id"] in snapshot["included_findings"]
                and item["metric_a"]["id"] in metric_ids and item["metric_b"]["id"] in metric_ids]
    evidence = {"evidence_kind": "business_report", "report_id": report.id, "business_question": snapshot["business_question"],
                "window": snapshot["window"], "previous_window": snapshot["previous_window"],
                "metrics": [{key: value for key, value in item.items() if key != "trend"} for item in metrics],
                "findings": findings, "definition": snapshot["definition"], "warnings": snapshot["warnings"],
                "limitations": snapshot["limitations"], "generated_at": snapshot["generated_at"]}
    if snapshot.get("impact_analysis"):
        from .impact import impact_facts
        evidence["impact_analysis"] = impact_facts(snapshot["impact_analysis"])
        evidence["limitations"] = snapshot["impact_analysis"]["limitations"]
    descriptors = [{"dataset_id": item["dataset_id"], "file_name": item["dataset_label"],
                    "metric_column": item["metric_key"], "label": item["label"], "column_type": "numeric"} for item in metrics]
    return snapshot, metrics, evidence, descriptors


@router.post("/{report_id}/decision-evidence")
def decision_evidence(report_id: str, request: Request, payload: ReportDecision, db=Depends(database)):
    user, workspace = identity(request)
    report = allowed_report(db, report_id, user, workspace)
    snapshot, metrics, evidence, descriptors = report_decision_evidence(report)
    if payload.finding_id:
        from .intelligence_decisions import active_finding_decision, finding_evidence
        finding, recommendation = finding_evidence(snapshot, payload.finding_id)
        existing = active_finding_decision(db, workspace, finding["id"])
        if existing:
            raise HTTPException(409, f"This issue already has an active decision. Open Decision #{existing.id}.")
        if payload.outcome_metric != recommendation["success_metric_id"]:
            raise HTTPException(400, "Use this finding's success metric.")
        evidence.update(intelligence_finding=finding, intelligence_recommendation=recommendation)
    outcome = next((item for item in metrics if item["id"] == payload.outcome_metric), None)
    if outcome is None:
        raise HTTPException(400, "Select an outcome metric from the report")
    return {"decision_payload": {"dataset_id": outcome["dataset_id"], "outcome_dataset_id": outcome["dataset_id"],
            "metric_column": outcome["metric_key"], "title": payload.title, "action": payload.action,
            "description": f"Business question: {snapshot['business_question']}\nReasoning and assumptions: {payload.reasoning}\nEvidence: /business-analysis?report={report.id}",
            "expected_outcome": payload.expected_outcome, "review_date": payload.review_date,
            "evidence_dataset_ids": list(dict.fromkeys(item["dataset_id"] for item in metrics)),
            "evidence_metrics": descriptors,
            "recommendation_source": "rules", "recommendation_context": encode(evidence)}}


@router.post("/{report_id}/decision-drafts/{decision_id}/evidence")
def bind_draft_evidence(report_id: str, decision_id: int, request: Request, db=Depends(database)):
    from app.modules.decisions.router import (
        DETAILS_DECISION_ACTIVITY, ensure_decision_is_editable,
        get_accessible_decision_or_404, record_decision_activity, require_decision_manager,
    )

    user, workspace = identity(request)
    require_decision_manager(request)
    report = allowed_report(db, report_id, user, workspace)
    decision = get_accessible_decision_or_404(db, decision_id, user, workspace)
    db.refresh(decision, with_for_update=True)
    ensure_decision_is_editable(decision)
    if decision.status != "planned" or not is_report_decision_draft(decision):
        raise HTTPException(409, "Only an unrecorded decision draft can adopt report evidence")
    _, metrics, evidence, descriptors = report_decision_evidence(report)
    sources = list(dict.fromkeys(item["dataset_id"] for item in metrics))
    if set(sources) != {decision.dataset_id, *decision.evidence_dataset_ids}:
        raise HTTPException(409, "The report and decision draft must use the same datasets")
    try:
        previous = json.loads(decision.recommendation_context or "{}")
    except (TypeError, ValueError):
        previous = None
    if isinstance(previous, dict) and previous.get("report_id") and previous["report_id"] != report.id:
        raise HTTPException(409, "This draft is already linked to another saved report. Open it from that report.")
    # Keep the original legacy evidence, but never use its wider cache as the selection.
    evidence["original_evidence"] = previous["original_evidence"] if isinstance(previous, dict) and "original_evidence" in previous else {
        "recommendation_context": decision.recommendation_context,
        "recommendation_text": decision.recommendation_text,
        "recommendation_source": decision.recommendation_source,
        "evidence_metrics": decision.evidence_metrics,
        "evidence_dataset_ids": decision.evidence_dataset_ids,
        "description": decision.description,
        "outcome_dataset_id": decision.outcome_dataset_id,
        "metric_column": decision.metric_column,
    }
    context = encode(evidence)
    if decision.recommendation_context != context or decision.evidence_metrics != descriptors:
        decision.recommendation_context = context
        decision.evidence_metrics = descriptors
        decision.evidence_dataset_ids = sources
        selected = {(item["dataset_id"], item["metric_key"]) for item in metrics}
        if (decision.outcome_dataset_id or decision.dataset_id, decision.metric_column) not in selected:
            decision.metric_column = None
            decision.outcome_dataset_id = None
        record_decision_activity(db, decision, DETAILS_DECISION_ACTIVITY,
                                 f"Selected evidence saved from report {report.id}", actor_user_id=user)
        db.commit()
    return {"decision_id": decision.id}


@router.post("/{report_id}/weekly")
def weekly_template(report_id: str, request: Request, db=Depends(database)):
    user, workspace = identity(request)
    require_workspace_data_manager(request)
    report = allowed_report(db, report_id, user, workspace, for_update=True)
    definition = json.loads(report.definition)
    if not definition.get("metrics"):
        raise HTTPException(400, "Choose a report with at least one metric for Weekly Reports.")
    from .weekly import apply_weekly_settings, weekly_settings_copy
    preference = apply_weekly_settings(db, weekly_settings_copy(definition), workspace)
    preference.business_report_id = report.id
    db.commit()
    return {"report_id": report.id, "enabled": bool(preference.enabled)}


@router.get("/{report_id}/share")
def report_share_status(report_id: str, request: Request, db=Depends(database)):
    from .models import ReportShare
    user, workspace = identity(request)
    require_workspace_data_manager(request)
    report = allowed_report(db, report_id, user, workspace)
    from app.modules.sharing_links import active_link_count
    return {"share_enabled": db.get(ReportShare, report.id) is not None or active_link_count(db, report_id=report.id) > 0}


@router.delete("/{report_id}/share")
def stop_report_sharing(report_id: str, request: Request, db=Depends(database)):
    from app.infrastructure.ingestion_jobs import lock_workspace_queue
    from .models import ReportShare
    user, workspace = identity(request)
    require_workspace_data_manager(request)
    report = allowed_report(db, report_id, user, workspace)
    lock_workspace_queue(db, "share-email:" + workspace)
    from app.modules.sharing_links import revoke_links
    revoke_links(db, report_id=report.id)
    db.query(ReportShare).filter_by(report_id=report.id).delete(synchronize_session=False)
    db.commit()
    return {"share_enabled": False}
