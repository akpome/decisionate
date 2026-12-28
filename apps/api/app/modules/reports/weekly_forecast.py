"""Refresh a saved forecast from the records available at the weekly cutoff."""

import math

import pandas as pd
from fastapi import HTTPException

from app.modules.correlation.service import authorize_datasets
from app.modules.datasets.services.dimension_filters import apply_dimension_filter
from app.modules.datasets.services.metric_selection import build_metric_selection_profile, filter_dataframe_to_selected_metrics
from app.modules.forecasting.services import generate_forecast
from .weekly_tools import unavailable


def project(db, user, workspace, setup, end, *, source_loader=None):
    from app.modules.forecasting.router import load_forecast_dataframe

    dataset = authorize_datasets(db, user, workspace, [setup["dataset_id"]])[setup["dataset_id"]]
    metric, column = setup["metric"], setup["date_column"]
    grain = setup["aggregation"]
    dimension = setup.get("dimension_filter")
    frame = (source_loader or load_forecast_dataframe)(dataset, apply_metric_selection=not dimension)
    if dimension:
        try:
            profile = build_metric_selection_profile(dataset, frame)
            frame = apply_dimension_filter(dataset, frame, dimension, metrics=[metric])
            frame = filter_dataframe_to_selected_metrics(dataset, frame, profile)
        except ValueError as error:
            raise HTTPException(422, "Check the saved forecast filter and selected metric.") from error
    if column not in frame or metric not in frame:
        return unavailable("Check the date and metric columns in the saved forecast.")

    # Use the same UTC calendar as Forecasts. Even period-labelled exports must
    # not train on the current, unfinished month or quarter.
    cutoff = pd.Timestamp(end) + pd.Timedelta(days=1)
    if grain in ("monthly", "quarterly"):
        cutoff = cutoff.to_period("M" if grain == "monthly" else "Q").start_time
    dates = pd.to_datetime(frame[column], errors="coerce", utc=True)
    closed = frame.loc[dates < cutoff.tz_localize("UTC")]
    if closed.empty:
        return unavailable(f"No {metric} records are available before {cutoff.date()}. Check the dates and filters.")
    result = generate_forecast(closed, metric=metric, date_column=column, projection_only=True,
                               **{key: setup[key] for key in ("start_date", "period_filter", "aggregation",
                                                            "aggregation_type", "seasonal_business")})
    if "error" in result:
        return unavailable("Check the saved forecast and its history. " + result["error"])
    periods, values = result["forecast_periods"], result["forecast"]
    if not periods or len(periods) != len(values) or not all(value is not None and math.isfinite(value) for value in values):
        return unavailable("There is not enough usable history for a forecast.")
    if periods[0] < str(cutoff.date()):
        return unavailable(f"Update {metric} through the last completed period or check the saved forecast date range.")
    series = result["historical"]
    history = [{"period": str(day.date()), "value": float(amount)} for day, amount in series.itertuples(index=False, name=None)]
    label = metric.replace("_", " ")
    calculation = {"sum": "Total", "avg": "Average", "count": "Count", "min": "Minimum", "max": "Maximum"}
    notes = [f"{dataset.file_name}: {calculation[setup['aggregation_type']]} by period. Last recorded period "
             f"starts {history[-1]['period']}. Estimates exclude spending tests."]
    if dimension:
        notes.append(f"{dimension['column']}: " + ", ".join(dimension["values"]))
    if result["model_quality"].get("reliability") == "limited":
        notes.append("Limited history or validation. Check these estimates against actual results.")
    notes.extend(result["seasonality"]["warnings"])
    return {"ready": True, "headline": f"{label.capitalize()}: {grain} estimate for {periods[0]} is {values[0]:,.2f}.",
            "values": [{"label": period, "current": f"{value:,.2f}"} for period, value in zip(periods, values)],
            "chart": {"history": history, "weekly": grain == "weekly",
                      "points": [{"period": period, "value": value} for period, value in zip(periods, values)]},
            "notes": notes, "action": f"Compare actual {label} with the estimate for {periods[0]} when that period closes."}
