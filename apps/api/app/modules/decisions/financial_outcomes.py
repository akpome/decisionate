"""Recheck a financial result using the original decision evidence and fresh records."""

import json
import math
from datetime import datetime, time, timedelta, timezone
from types import SimpleNamespace
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from app.modules.correlation.catalog import metric_catalog, reporting_timezone
from app.modules.correlation.schemas import DateRange
from app.modules.correlation.service import authorize_datasets
from app.modules.datasets.services.dataset_loader import load_dataframe_from_dataset
from app.modules.performance.growth_schemas import CashFlowDefinition, cash_flow_sources, definition_adapter
from app.modules.performance.schemas import PerformanceDefinition
from app.modules.reports.catalog import prepare_report_source

PREFIX = "__decisionate_financial_outcome_"
LABELS = {"return": "Revenue per dollar spent", "profit": "Money left after selected costs", "cashflow": "Actual net cash flow"}


def is_combined(key):
    return bool(key and key.startswith(PREFIX))


def evidence(context):
    try:
        value = json.loads(context or "{}")
        if isinstance(value, dict) and value.get("evidence_kind") == "performance":
            return value, definition_adapter.validate_python(value["definition"])
    except (ValueError, TypeError, KeyError):
        pass
    return {}, None


def choices(definition):
    if isinstance(definition, CashFlowDefinition):
        return {PREFIX + "0": (LABELS["cashflow"], cash_flow_sources(definition))}
    if not isinstance(definition, PerformanceDefinition) or definition.group_column:
        return {}
    return {f"{PREFIX}{index}": (
        f"{item.name}: {LABELS[definition.kind]}" if len(definition.items) > 1 else LABELS[definition.kind],
        (item.revenue_sources, item.costs),
    ) for index, item in enumerate(definition.items)}


def require_choice(definition, key, cash_confirmed):
    if key not in choices(definition):
        raise HTTPException(422, "Choose a combined result from this decision's analysis.")
    if isinstance(definition, CashFlowDefinition) and not cash_confirmed:
        raise HTTPException(422, "Confirm that these sources record completed payments, not expected payments.")


def review_windows(start, review, sources):
    if not start or not review or not 1 <= (review - start).days <= 366:
        raise ValueError("Set a start date and a later review date within one year.")
    before = start - (review - start)
    if any(source.records == "monthly" for source in sources):
        if start.day != 1 or review.day != 1:
            raise ValueError("For monthly totals, set the start and review dates to the first of a month.")
        month = start.year * 12 + start.month - 1
        previous = 2 * month - (review.year * 12 + review.month - 1)
        before = start.replace(year=previous // 12, month=previous % 12 + 1)
    return (DateRange(start=before, end=start - timedelta(days=1)), DateRange(start=start, end=review - timedelta(days=1)))


def measured_value(frames, catalogs, definition, sides, period):
    from app.modules.performance.service import amount

    scope = SimpleNamespace(date_range=period, currency=definition.currency)
    totals = []
    for side in sides:
        total = 0.0
        for source in side:
            value, issue = amount(frames, source, scope, catalogs[source.dataset_id])
            if issue or value is None:
                raise ValueError(issue or "Some of the original figures are unavailable.")
            total += value
        totals.append(total)
    incoming, outgoing = totals
    if outgoing < 0 or (definition.kind == "return" and outgoing == 0):
        raise ValueError("Check the recorded spending. Return on spend needs spending greater than zero.")
    value = incoming / outgoing if definition.kind == "return" else incoming - outgoing
    if not math.isfinite(value):
        raise ValueError("The combined result could not be calculated.")
    return value


def set_schedule(decision, *, reset=False):
    if decision.metric_review_json:
        return
    if reset and is_combined(decision.metric_column):
        decision.outcome_baseline_value = decision.outcome_measured_value = decision.outcome_delta_percent = decision.outcome_measured_at = None
    decision.next_metric_check = None
    if is_combined(decision.metric_column) and decision.planned_start_date and decision.review_date:
        zone = ZoneInfo(reporting_timezone())
        decision.next_metric_check = datetime.combine(decision.review_date.date(), time.min, zone).astimezone(timezone.utc).replace(tzinfo=None)


def measure(db, decision, user, workspace):
    context, definition = evidence(decision.recommendation_context)
    require_choice(definition, decision.metric_column, context.get("cash_actual_confirmed") is True)
    label, sides = choices(definition)[decision.metric_column]
    review = decision.review_date.date() if decision.review_date else None
    selected = [*sides[0], *sides[1]]
    evidence_ids = {decision.dataset_id, *(decision.evidence_dataset_ids or [])}
    saved = {(item["dataset_id"], item["metric_column"]) for item in (decision.evidence_metrics or [])}
    if any(item.dataset_id not in evidence_ids or (item.dataset_id, item.metric_key) not in saved for item in selected):
        raise ValueError("The original evidence for this result is unavailable.")
    periods = review_windows(decision.planned_start_date, review, selected)
    if datetime.now(ZoneInfo(reporting_timezone())).date() < review:
        raise ValueError("Check this result on or after the review date, once all records are in.")
    datasets = authorize_datasets(db, user, workspace, [ref.dataset_id for ref in selected])
    if any((dataset.workspace_id or dataset.user_id) != workspace for dataset in datasets.values()):
        raise HTTPException(404, "An original dataset is unavailable in this workspace.")
    if sum((dataset.row_count or 0) * (dataset.column_count or 0) for dataset in datasets.values()) > 2_000_000:
        raise ValueError("These datasets are too large for this review. Use smaller summaries or record the result manually.")
    frames = {key: prepare_report_source(dataset, load_dataframe_from_dataset(dataset, apply_metric_selection=False))
              for key, dataset in datasets.items()}
    catalogs = {identity: metric_catalog(*frame) for identity, frame in frames.items()}
    baseline, after = (measured_value(frames, catalogs, definition, sides, period) for period in periods)
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    decision.outcome_baseline_value = baseline
    decision.outcome_measured_value = after
    decision.outcome_delta_percent = (after - baseline) / abs(baseline) * 100 if baseline else None
    decision.outcome_measured_at = now
    decision.next_metric_check = now + timedelta(days=1)
    return label


def refresh(db, decision):
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    if decision.status not in ("planned", "in_progress") or not decision.next_metric_check or decision.next_metric_check > now:
        return
    try:
        measure(db, decision, decision.clerk_user_id, decision.workspace_id)
    except (HTTPException, ValueError, KeyError, OSError):
        decision.next_metric_check = now + timedelta(minutes=15)
