"""Recorded channel reconciliation and separately labeled modeled combined revenue."""

from datetime import datetime
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd

from app.modules.correlation.catalog import reporting_timezone
from app.modules.reports.outcome_forecast import assess_inputs, forecast_window
from .service import amount, amount_source


def unavailable(reason, kind):
    return {"status": "unavailable", "kind": kind, "reason": reason}


def recorded_breakdown(frames, definition, catalogs, result):
    if definition.revenue_basis != "assigned_sales":
        return unavailable("Platform-reported sales can overlap. A business-wide remainder requires non-overlapping credited sales.", "recorded")
    source = definition.business_revenue
    if not source:
        return unavailable("Add a business-wide revenue total to calculate revenue not credited to the selected channels.", "recorded")
    # Using a channel as its own denominator gives a spurious 100% share.
    # Grouping or filtering a common sales ledger is valid when the total
    # includes the full ledger (or a strictly wider set of the same groups).
    for item in definition.items:
        for channel in item.revenue_sources:
            if (source.dataset_id, source.metric_key) != (channel.dataset_id, channel.metric_key):
                continue
            if source.date_column != channel.date_column:
                return unavailable("Use the same sales date column for the channels and the business-wide total.", "recorded")
            subset, scope = channel.dimension_filter, source.dimension_filter
            if scope:
                if (not subset or scope.column != subset.column or not set(subset.values) <= set(scope.values)
                        or (not definition.group_column and set(subset.values) == set(scope.values))):
                    return unavailable("Use a business-wide total that includes all selected channels, without a channel filter.", "recorded")
            elif not subset and not definition.group_column:
                return unavailable("The business-wide total is also a channel's sales. Filter sales by channel or choose a separate business-wide total.", "recorded")
    total, issue = amount(frames, source, definition, catalogs[source.dataset_id])
    if issue:
        return unavailable(f"Business-wide revenue: {issue}", "recorded")
    rows = result["rows"]
    if not rows or any(row["revenue"] is None for row in rows):
        return unavailable("Complete revenue records for every selected channel before calculating the remainder.", "recorded")
    if any(row["revenue"] < 0 for row in rows):
        return unavailable("A channel has negative net sales. Check refunds and the reporting period before calculating credited shares.", "recorded")
    credited = sum(row["revenue"] for row in rows)
    if total <= 0 or not np.isfinite([total, credited]).all():
        return unavailable("A positive business-wide revenue total is needed for percentage reconciliation.", "recorded")
    if credited - total > 8 * np.finfo(float).eps * max(abs(total), abs(credited)):
        return unavailable("Credited channel sales exceed business-wide revenue. Check overlapping sales, filters, dates and refunds.", "recorded")
    remaining = max(0., total - credited)
    if not np.isfinite([100 * remaining / total, *[100 * row["revenue"] / total for row in rows]]).all():
        return unavailable("The total is too small to calculate usable revenue percentages.", "recorded")
    return {"status": "ready", "kind": "recorded", "observed": total,
            "unallocated": {"amount": remaining, "percent": 100 * remaining / total},
            "channels": [{"name": row["name"], "amount": row["revenue"], "percent": 100 * row["revenue"] / total} for row in rows]}


def daily_amount(frames, selection, definition, catalogs, history):
    source, issue = amount_source(frames, selection, definition, catalogs[selection.dataset_id])
    if issue:
        raise ValueError(issue)
    _, frame, _, dates = source
    if selection.records == "monthly":
        raise ValueError("Monthly totals cannot support this daily spending model. Select dated daily totals or transaction records.")
    mask = dates.between(pd.Timestamp(history["start"]), pd.Timestamp(history["end"]) + pd.Timedelta(days=1), inclusive="left")
    values = pd.to_numeric(frame.loc[mask, selection.metric_key], errors="coerce")
    # An invalid amount invalidates its day, and days without records are missing.
    values = values.replace([np.inf, -np.inf], np.nan)
    grouped = values.groupby(dates.loc[mask].dt.normalize())
    totals = grouped.sum(min_count=1)
    return totals.where(grouped.count() == grouped.size())


def modeled_breakdown(frames, definition, catalogs, result):
    if result["status"] != "ready":
        return unavailable("Complete the recorded sales and spending comparison before estimating modeled contributions.", "modeled")
    window = definition.date_range.model_dump(mode="json")
    history = forecast_window(window["end"], "daily", datetime.now(ZoneInfo(reporting_timezone())).date())
    index = pd.date_range(history["start"], history["end"], freq="D")
    item = definition.items[0]
    try:
        revenue_sources = [daily_amount(frames, source, definition, catalogs, history).reindex(index)
                           for source in item.revenue_sources]
        revenue = pd.concat(revenue_sources, axis=1).sum(axis=1, min_count=len(revenue_sources))
        aligned = pd.DataFrame({"revenue": revenue}, index=index)
        keys, metadata = [], {}
        for number, source in enumerate(item.costs):
            key = f"expense:{number + 1}"
            keys.append(key)
            aligned[key] = daily_amount(frames, source, definition, catalogs, history).reindex(index)
            label = source.metric_key
            if source.dimension_filter:
                label += " (" + ", ".join(str(value) for value in source.dimension_filter.values) + ")"
            metadata[key] = {"expense_total": True, "dataset_id": source.dataset_id, "metric_key": source.metric_key,
                             "label": label, "dataset_label": frames[source.dataset_id][0].file_name, "currency": definition.currency,
                             "dimension_filter": source.dimension_filter.model_dump() if source.dimension_filter else None}
        grain = "daily"
        model = assess_inputs(aligned, "revenue", keys, metadata, grain, 7, 7, 30, revenue_window=window)
        if not model.get("timing_issue") and model.get("revenue_breakdown", {}).get("status") != "ready":
            # Complete weekly buckets can support a slower relationship even
            # when day-to-day movements do not. No partial week is filled in.
            weekly = aligned.resample("W-MON", label="left", closed="left").sum(min_count=7)
            alternative = assess_inputs(weekly, "revenue", keys, metadata, "weekly", 4, 4, 30, revenue_window=window)
            if alternative.get("revenue_breakdown", {}).get("status") == "ready":
                model, grain = alternative, "weekly"
        breakdown = model.get("revenue_breakdown") or {"status": "unavailable", "reason": model.get("reason", "No reliable model was available.")}
        return {**breakdown, "kind": "modeled", "grain": grain, "metrics": [row["metric"] for row in model.get("inputs", [])],
                **({"validation_periods": model["validation_periods"], "error_reduction_percent": model["error_reduction_percent"]}
                   if model.get("status") == "ready" else {})}
    except (ValueError, np.linalg.LinAlgError, FloatingPointError, OverflowError):
        # The recorded return remains usable even if the separate model is not.
        return unavailable("The dated records do not support a reliable expense model. Check dates, totals and shared history.", "modeled")


def return_breakdown(frames, definition, catalogs, result):
    if definition.return_view == "by_channel":
        return recorded_breakdown(frames, definition, catalogs, result)
    return modeled_breakdown(frames, definition, catalogs, result)
