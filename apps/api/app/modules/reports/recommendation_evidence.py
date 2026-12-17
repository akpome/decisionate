"""Sensitivity checks for actions; never change the reported evidence or forecasts."""

import pandas as pd

from app.modules.correlation.engine import adjust_bh, compute_pair
from .outcome_forecast import FREQUENCIES, HORIZONS, assess_inputs
from .timing_validation import validate_timing


def anomaly_groups(report):
    for block, fallback in (("anomaly_analysis", report.get("grain", "daily")), ("weekly_anomaly_analysis", "weekly")):
        for row in report.get(block, {}).get("metrics", []):
            if row.get("anomalies"):
                yield row["metric_id"], row.get("grain") or fallback, row["anomalies"]


def flagged_periods(groups, keys, grain):
    periods = set()
    for key, group_grain, points in groups:
        if key not in keys:
            continue
        for point in points:
            day = pd.Timestamp(point["period"])
            if grain == "weekly":
                periods.add(day - pd.Timedelta(days=day.dayofweek))
            elif group_grain == "weekly":
                periods.update(pd.date_range(day, periods=7))
            else:
                periods.add(day)
    return periods


def retains_positive_timing(finding, history, definition, excluded):
    left, right = finding["metric_a"], finding["metric_b"]
    sources = {key: history[key] for key in (left["id"], right["id"]) if key in history}
    if len(sources) != 2:
        return False
    policy = {**definition, "lag": {**definition["lag"], "direction": "a_leads_b"}}
    # This test may confirm the original lag, but cannot choose a new lag after exclusions.
    masked = {key: frame.assign(value=frame.value.mask(frame.period.isin(excluded))) for key, frame in sources.items()}
    candidates = compute_pair(left, right, masked, policy, include_zero=False)
    threshold = max(.7, policy["filters"]["minimum_abs_coefficient"])
    retained = next((row for row, adjusted in zip(candidates, adjust_bh([row["p_value"] for row in candidates]))
                     if row["selected"] and row["eligible"] and row["lag"] == finding["lag"] and
                     row["coefficient"] >= threshold and adjusted is not None and adjusted <= .05), None)
    return bool(retained and validate_timing(left, right, sources, policy, retained, "a_leads_b",
                                             excluded_periods=excluded)["status"] == "supported")


def refit_input_model(forecast, inputs, metadata, series, definition, excluded):
    outcome, grain = forecast["metric"]["id"], forecast["grain"]
    keys = [outcome, *inputs]
    if any(key not in series or series[key].empty for key in keys):
        return {}
    dates = pd.date_range(min(series[key].period.min() for key in keys), forecast["history_end"], freq=FREQUENCIES[grain])
    aligned = pd.DataFrame({key: series[key].set_index("period").value for key in keys}).reindex(dates)
    aligned.loc[aligned.index.isin(excluded)] = float("nan")
    return assess_inputs(aligned, outcome, inputs, metadata, grain, HORIZONS[grain],
                         definition["lag"]["maximum"], definition["filters"]["minimum_observations"])
