"""Saved forecast snapshots, including an optional completed spending test."""

import json

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import Field, field_validator

from app.infrastructure.ingestion_jobs import lock_workspace_queue
from app.modules.budget_planner.router import budget_job
from app.modules.budget_planner.schemas import BudgetDefinition, selections
from app.modules.correlation.schemas import StrictModel
from app.modules.correlation.service import authorize_datasets, encode
from app.modules.reports.history import saved_history_page
from app.modules.reports.payloads import read_payload, store_payload
from app.modules.reports.router import database, identity, require_report_writer
from app.modules.reports.schemas import ReportName

from .models import SavedForecast
from .preview_token import MAX_PREVIEW_TOKEN, read_preview_token

router = APIRouter(prefix="/api/v2/saved-forecasts", tags=["forecasting"])
MAX_SAVED_FORECASTS = 100


class SaveForecast(StrictModel):
    name: str = Field(min_length=1, max_length=120)
    preview_token: str = Field(min_length=1, max_length=MAX_PREVIEW_TOKEN)
    spending_job_id: str | None = Field(default=None, max_length=36)

    @field_validator("name", mode="before")
    @classmethod
    def strip_name(cls, value):
        return value.strip() if isinstance(value, str) else value


def _dimension(value):
    return (value.get("column"), frozenset(value.get("values", []))) if value else None


def _spending_preview(db, job_id, user, workspace, preview):
    job = budget_job(db, job_id, user, workspace)
    if job.status != "succeeded" or not job.result:
        raise HTTPException(409, "Finish the spending test before saving it with the forecast.")
    result = read_payload(job.result)
    definition = BudgetDefinition.model_validate(result["definition"])
    outcome = definition.outcome
    forecast, setup = preview["forecast"], preview["setup"]
    series = forecast["forecast"]
    if (setup["aggregation"] != "weekly" or setup["aggregation_type"] != "sum"
            or outcome.dataset_id != forecast["dataset_id"] or outcome.metric_key != series["value_column"]
            or outcome.date_column != series["date_column"]
            or _dimension(outcome.dimension_filter.model_dump() if outcome.dimension_filter else None) != _dimension(forecast["dimension_filter"])):
        raise HTTPException(422, "The spending test must use the same outcome as the forecast.")
    return result, {item.dataset_id for item in selections(definition)}


def _check_sources(db, row, user, workspace):
    authorize_datasets(db, user, workspace, json.loads(row.source_ids))


def _find(db, forecast_id, workspace, *, for_update=False):
    query = db.query(SavedForecast).filter_by(id=forecast_id, workspace_id=workspace)
    row = (query.with_for_update() if for_update else query).first()
    if row is None:
        raise HTTPException(404, "Saved forecast not found")
    return row


def weekly_setup(db, forecast_id, user, workspace):
    row = _find(db, forecast_id, workspace)
    _check_sources(db, row, user, workspace)
    snapshot = read_payload(row.snapshot)
    source = snapshot["forecast"]
    series = source["forecast"]
    # Never replay a projection, recommendation or attached spending test.
    return {**snapshot["setup"], "dataset_id": source["dataset_id"], "metric": series["value_column"],
            "date_column": series["date_column"], "dimension_filter": source.get("dimension_filter")}


def _metadata(row):
    return {"forecast_id": row.id, "name": row.name, "created_at": row.created_at.isoformat() + "Z"}


@router.post("", status_code=201)
def save(payload: SaveForecast, request: Request, db=Depends(database)):
    require_report_writer(request)
    user, workspace = identity(request)
    preview = read_preview_token(payload.preview_token, user, workspace)
    sources = {preview["forecast"]["dataset_id"]}
    spending = None
    lock_workspace_queue(db, "saved-forecasts:" + workspace)
    if db.query(SavedForecast).filter_by(workspace_id=workspace).count() >= MAX_SAVED_FORECASTS:
        raise HTTPException(409, "This workspace has 100 saved forecasts. Delete one before saving another.")
    if payload.spending_job_id:
        spending, spending_sources = _spending_preview(db, payload.spending_job_id, user, workspace, preview)
        sources.update(spending_sources)
    datasets = authorize_datasets(db, user, workspace, sources)
    row = SavedForecast(name=payload.name, user_id=user, workspace_id=workspace, source_ids=encode(sorted(sources)),
                        snapshot=store_payload(db, {**preview, "spending_test": spending,
                                                    "source_names": {str(key): item.file_name for key, item in datasets.items()}}))
    db.add(row)
    db.commit()
    return _metadata(row)


@router.get("")
def list_forecasts(request: Request, offset: int = Query(0, ge=0, le=100), db=Depends(database)):
    user, workspace = identity(request)
    query = db.query(SavedForecast).filter_by(workspace_id=workspace).order_by(SavedForecast.created_at.desc(), SavedForecast.id.desc())
    rows, next_offset = saved_history_page(query, offset, "forecast_id", lambda row: _check_sources(db, row, user, workspace))
    return {"forecasts": rows, "next_offset": next_offset}


@router.get("/{forecast_id}")
def detail(forecast_id: str, request: Request, db=Depends(database)):
    user, workspace = identity(request)
    row = _find(db, forecast_id, workspace)
    _check_sources(db, row, user, workspace)
    return {**_metadata(row), **read_payload(row.snapshot)}


@router.patch("/{forecast_id}/name")
def rename(forecast_id: str, request: Request, payload: ReportName, db=Depends(database)):
    require_report_writer(request)
    user, workspace = identity(request)
    row = _find(db, forecast_id, workspace, for_update=True)
    _check_sources(db, row, user, workspace)
    row.name = payload.name
    db.commit()
    return _metadata(row)


@router.delete("/{forecast_id}")
def delete(forecast_id: str, request: Request, db=Depends(database)):
    require_report_writer(request)
    _, workspace = identity(request)
    db.delete(_find(db, forecast_id, workspace))
    db.commit()
    return {"deleted": True}
