import json
from datetime import datetime, time
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request

from app.infrastructure.ingestion_jobs import lock_workspace_queue
from app.modules.correlation.catalog import reporting_timezone
from app.modules.correlation.service import authorize_datasets, encode, snapshot
from app.modules.reports.history import saved_history_page
from app.modules.reports.jobs import allowed_job, cancel_job, enqueue, job_response
from app.modules.reports.payloads import read_payload, read_named_report, store_payload
from app.modules.reports.schemas import ReportName
from app.modules.reports.router import database, identity, require_report_writer
from .models import PerformanceAnalysis
from .schemas import PerformanceDecision, PerformanceDefinition
from .growth_schemas import ToolDefinition, definition_adapter, references

router = APIRouter(prefix="/api/v2/performance-analyses", tags=["performance-analyses"])


def sources(db, definition, user, workspace):
    return authorize_datasets(db, user, workspace, [source.dataset_id for source in references(definition)])


def performance_job(db, job_id, user, workspace, *, for_update=False):
    job = allowed_job(db, job_id, user, workspace, for_update=for_update)
    if job.kind != "performance":
        raise HTTPException(404, "Comparison preview not found.")
    return job


def check_analysis_sources(db, analysis, user, workspace):
    sources(db, definition_adapter.validate_json(analysis.definition), user, workspace)


def allowed_analysis(db, analysis_id, user, workspace, *, for_update=False):
    query = db.query(PerformanceAnalysis).filter_by(id=analysis_id, workspace_id=workspace)
    analysis = (query.with_for_update() if for_update else query).first()
    if not analysis:
        raise HTTPException(404, "Saved comparison not found.")
    check_analysis_sources(db, analysis, user, workspace)
    return analysis


def response(analysis):
    return {**read_named_report(analysis), "analysis_id": analysis.id, "decision_id": analysis.decision_id}


@router.post("/jobs", status_code=202)
def preview(request: Request, payload: ToolDefinition, db=Depends(database)):
    user, workspace = identity(request)
    # Validate new runs here so saved comparisons and their decisions still open.
    if isinstance(payload, PerformanceDefinition) and payload.return_view == "by_channel" and any(len(item.costs) != 1 for item in payload.items):
        raise HTTPException(422, "Choose one spending source per channel. Use Add channel for a different channel, or Combined return to total spending sources.")
    if not payload.amounts_confirmed:
        raise HTTPException(422, "Confirm the selected records and coverage before comparing.")
    return job_response(enqueue(db, user, workspace, "performance",
        {**payload.model_dump(mode="json"), "reporting_timezone": reporting_timezone()},
        sources(db, payload, user, workspace), request.headers.get("Idempotency-Key")))


@router.get("/jobs/{job_id}")
def status(job_id: str, request: Request, db=Depends(database)):
    return job_response(performance_job(db, job_id, *identity(request)), include_result=True)


@router.delete("/jobs/{job_id}")
def cancel(job_id: str, request: Request, db=Depends(database)):
    return cancel_job(db, performance_job(db, job_id, *identity(request), for_update=True))


@router.post("/jobs/{job_id}/save", status_code=201)
def save(job_id: str, request: Request, payload: ReportName | None = None, db=Depends(database)):
    return save_preview(job_id, request, db, name=payload.name if payload else None)


@router.put("/jobs/{job_id}/save/{analysis_id}")
def update(job_id: str, analysis_id: str, request: Request, payload: ReportName | None = None, db=Depends(database)):
    return save_preview(job_id, request, db, analysis_id, name=payload.name if payload else None)


def save_preview(job_id, request, db, analysis_id=None, *, name=None):
    require_report_writer(request)
    user, workspace = identity(request)
    lock_workspace_queue(db, "performance:" + workspace)
    job = performance_job(db, job_id, user, workspace, for_update=True)
    if job.saved_report_id:
        if analysis_id and analysis_id != job.saved_report_id:
            raise HTTPException(409, "This preview was already saved to a different comparison.")
        analysis = db.query(PerformanceAnalysis).filter_by(id=job.saved_report_id, workspace_id=workspace).first()
        if not analysis:
            raise HTTPException(410, "This comparison was deleted. Preview again before saving.")
        sources(db, definition_adapter.validate_json(analysis.definition), user, workspace)
        return response(analysis)
    result = read_payload(job.result) if job.result else {}
    # A valid cohort may still be inside its return window. Save the setup,
    # without counting pending customers as a measured retention outcome.
    rows = result.get("rows", [])
    waiting = (result.get("definition", {}).get("kind") == "retention" and result.get("status") == "needs_data"
               and any(row.get("waiting", 0) > 0 for row in rows))
    if job.status != "succeeded" or not (waiting or any(row.get("ready") for row in rows)):
        raise HTTPException(409, "Preview at least one complete result before saving.")
    definition = definition_adapter.validate_python(result["definition"])
    if snapshot(sources(db, definition, user, workspace)) != json.loads(job.sources):
        raise HTTPException(409, "The data changed. Preview again before saving.")
    if analysis_id:
        analysis = allowed_analysis(db, analysis_id, user, workspace, for_update=True)
        if analysis.kind != definition.kind:
            raise HTTPException(409, "This preview belongs to a different analysis tool.")
        analysis.name = result["name"] = name or analysis.name
    else:
        result["name"] = name or result["name"]
        analysis = PerformanceAnalysis(workspace_id=workspace, user_id=user, kind=definition.kind, name=result["name"])
        db.add(analysis)
    analysis.job_id = job.id
    analysis.definition = encode(definition.model_dump(mode="json"))
    analysis.snapshot = store_payload(db, result)
    db.flush()
    job.saved_report_id = analysis.id
    db.commit()
    return response(analysis)


@router.get("")
def history(request: Request, kind: Literal["return", "profit", "product_sales", "retention", "conversion", "cashflow"], offset: int = Query(0, ge=0), db=Depends(database)):
    user, workspace = identity(request)
    query = db.query(PerformanceAnalysis).filter_by(workspace_id=workspace, kind=kind).order_by(PerformanceAnalysis.created_at.desc(), PerformanceAnalysis.id.desc())
    records, next_offset = saved_history_page(query, offset, "analysis_id",
        lambda record: check_analysis_sources(db, record, user, workspace))
    return {"analyses": records, "next_offset": next_offset}


@router.get("/{analysis_id}")
def detail(analysis_id: str, request: Request, db=Depends(database)):
    return response(allowed_analysis(db, analysis_id, *identity(request)))


@router.patch("/{analysis_id}/name")
def rename(analysis_id: str, request: Request, payload: ReportName, db=Depends(database)):
    require_report_writer(request)
    analysis = allowed_analysis(db, analysis_id, *identity(request), for_update=True)
    analysis.name = payload.name
    db.commit()
    return response(analysis)


@router.get("/linked-products/{dataset_id}/coverage")
def linked_product_coverage(dataset_id: int, request: Request, db=Depends(database)):
    from app.modules.datasets.services.dataset_loader import load_dataframe_from_dataset
    from .linked_analysis import product_date_coverage

    dataset = authorize_datasets(db, *identity(request), [dataset_id])[dataset_id]
    if dataset.source_type != "entity_matching":
        raise HTTPException(422, "Choose a saved linked product dataset.")
    frame = load_dataframe_from_dataset(dataset, apply_metric_selection=False, include_linked_lineage=True)
    return product_date_coverage(dataset, frame)


@router.delete("/{analysis_id}")
def delete(analysis_id: str, request: Request, db=Depends(database)):
    require_report_writer(request)
    db.delete(allowed_analysis(db, analysis_id, *identity(request)))
    db.commit()
    return {"deleted": True}


@router.post("/{analysis_id}/decision", status_code=201)
async def create_performance_decision(analysis_id: str, payload: PerformanceDecision, request: Request, db=Depends(database)):
    from app.modules.decisions.financial_outcomes import choices, is_combined, require_choice, review_windows
    from app.modules.decisions.router import create_decision, require_decision_manager
    from app.modules.decisions.schemas import DecisionCreate
    from app.modules.decisions.models import Decision

    require_decision_manager(request)
    require_report_writer(request)
    user, workspace = identity(request)
    lock_workspace_queue(db, "performance-decision:" + workspace)
    analysis = allowed_analysis(db, analysis_id, user, workspace)
    if analysis.decision_id:
        if not db.get(Decision, analysis.decision_id):
            raise HTTPException(410, "The linked decision was deleted.")
        return {"decision_id": analysis.decision_id}
    definition = definition_adapter.validate_json(analysis.definition)
    datasets = sources(db, definition, user, workspace)
    evidence = {(item.dataset_id, item.metric_key): {"dataset_id": item.dataset_id,
        "file_name": datasets[item.dataset_id].file_name, "metric_column": item.metric_key, "label": item.metric_key}
        for item in references(definition) if getattr(item, "metric_key", None)}
    result = read_named_report(analysis)
    if definition.kind == "retention" and result.get("status") == "needs_data":
        raise HTTPException(409, "Wait for a complete return window before creating a decision from this report.")
    if definition.kind == "product_sales":
        # The source rows and trends stay in the saved comparison payload, not on the decision record.
        result.pop("product_sales", None)
    outcome = (definition.items[0].revenue if isinstance(definition, PerformanceDefinition)
               and not definition.items[0].additional_revenue else None)
    outcome_id, outcome_key = (outcome.dataset_id, outcome.metric_key) if outcome else (None, None)
    if "outcome_metric_key" in payload.model_fields_set:
        outcome_id, outcome_key = payload.outcome_dataset_id, payload.outcome_metric_key
        if is_combined(outcome_key):
            require_choice(definition, outcome_key, payload.cash_actual_confirmed)
            _, sides = choices(definition)[outcome_key]
            try:
                review_windows(payload.planned_start_date, payload.review_date, [*sides[0], *sides[1]])
            except ValueError as exc:
                raise HTTPException(422, str(exc)) from exc
            outcome_id = next(iter(datasets))
        elif outcome_key and (outcome_id, outcome_key) not in evidence:
            raise HTTPException(422, "Choose an outcome metric used in this analysis.")
        if not outcome_key:
            outcome_id = None
    decision = await create_decision(DecisionCreate(dataset_id=next(iter(datasets)),
        outcome_dataset_id=outcome_id, metric_column=outcome_key,
        evidence_dataset_ids=list(datasets), evidence_metrics=list(evidence.values()),
        title=payload.title, action=payload.action, expected_outcome=payload.expected_outcome,
        planned_start_date=payload.planned_start_date,
        review_date=datetime.combine(payload.review_date, time.min), recommendation_source="rules",
        recommendation_text=result["headline"] + " " + result["next_action"],
        recommendation_context=encode({"evidence_kind": "performance", **result, "analysis_id": analysis.id,
                                       "cash_actual_confirmed": payload.cash_actual_confirmed})),
        x_user_id=user, x_workspace_id=workspace, idempotency_key="performance:" + analysis.id)
    analysis.decision_id = decision.id
    db.commit()
    return {"decision_id": decision.id}
