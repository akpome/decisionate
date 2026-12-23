"""Retrospective revenue accounting relative to an observed expense reference."""

from itertools import combinations

import numpy as np
import pandas as pd

from app.modules.datasets.services.metric_registry import get_metric_definition, normalize_metric_column_name
from .spending_shift import overlapping_expenses


def is_revenue_total(metric, policy=None):
    key = metric["metric_key"]
    meaning = get_metric_definition(key, metric.get("connector"))
    aggregation = metric["aggregation"]
    if aggregation == "policy":
        aggregation = (policy or {}).get("descriptors", {}).get(key, {}).get("aggregation", "").lower()
    return bool(meaning and meaning.canonical_name == "revenue" and aggregation == "sum"
                and metric.get("unit") == "currency" and not metric.get("components")
                and not metric.get("currency_unresolved")
                and not set(normalize_metric_column_name(key).split("_")).intersection({
                    "forecast", "predicted", "expected", "projected", "target", "planned", "budget", "estimated", "cumulative",
                }))

def observed_spend_reference(amounts, validation_start, sustained_periods=1):
    """Use repeated observed zero spending, or an actual low-ranked spending mix."""
    zero = amounts.eq(0).all(axis=1)
    sustained = zero.rolling(sustained_periods).sum().eq(sustained_periods).any()
    supported_zero = (sustained and zero.sum() >= 3 and zero.loc[zero.index < validation_start].any()
                      and zero.loc[zero.index >= validation_start].any())
    if supported_zero:
        return amounts.loc[zero].iloc[0], "zero_spend"
    ranks = amounts.rank(pct=True).mean(axis=1).loc[~zero].sort_values(kind="stable")
    if ranks.empty:
        raise ValueError("No supported observed spending mix is available.")
    return amounts.loc[ranks.index[int(.1 * (len(ranks) - 1))]], "observed_low_spend"


def revenue_breakdown(joint, outcome, inputs, expenses, model, center, spread, features,
                      gains, slopes, lags, metadata, grain, window, validation_start):
    def unavailable(reason):
        return {"status": "unavailable", "reason": reason}

    # Use only whole reporting periods with an observed outcome and every
    # required lagged input. Never equate missing records with zero spending.
    end = pd.Timestamp(window["end"]) - pd.Timedelta(days=6 if grain == "weekly" else 0)
    expected = pd.date_range(window["start"], end, freq="W-MON" if grain == "weekly" else "D")
    sample = joint.reindex(expected).dropna()
    if sample.empty:
        return unavailable("No complete matched periods in the report dates have the required revenue and lagged input records.")
    if any(metadata[key].get("currency_unresolved") for key in expenses):
        return unavailable("Resolve the selected expenses' currency coverage before estimating revenue contributions.")
    if any(overlapping_expenses(metadata[a], metadata[b]) for a, b in combinations(expenses, 2)):
        return unavailable("Select separate expenses without including both a spending total and its possible components.")
    amounts = joint[expenses]
    if (amounts < 0).any().any():
        return unavailable("Selected expenses include negative amounts. Separate refunds or credits before estimating expense contributions.")
    for key in expenses:
        i = inputs.index(key)
        if gains[i] <= 0 or not all(np.sign(row[i]) == np.sign(slopes[-1][i]) != 0 for row in slopes):
            return unavailable("The model could not separate every selected expense with consistent predictive evidence.")

    # A simultaneous zero-spend mix is only used when repeatedly observed,
    # including in both earlier and validation history. Otherwise use a
    # genuinely observed low-spend mix, ranked without adding currencies.
    try:
        reference, basis = observed_spend_reference(amounts, validation_start)
    except ValueError as error:
        return unavailable(str(error))

    design = np.column_stack([np.ones(len(sample)), (sample[features] - center) / spread])
    observed = float(sample[outcome].sum())
    fitted = float(model.predict(design).sum())
    contributions = {key: float((sample[key] - reference[key]).sum() * slopes[-1][inputs.index(key)])
                     for key in expenses}
    allocated = sum(contributions.values())
    if abs(observed - fitted) <= 8 * np.finfo(float).eps * max(abs(observed), abs(fitted)):
        fitted = observed  # Ignore floating-point reconciliation noise, not model error.
    baseline = fitted - allocated
    unexplained = observed - fitted
    remaining = observed - allocated
    values = [baseline, unexplained, remaining, *contributions.values()]
    if min(observed, fitted, baseline) <= 0 or not np.isfinite([observed, fitted, *values]).all():
        return unavailable("The model did not produce a usable positive revenue total and reference baseline for these periods.")
    if not np.isfinite(np.asarray(values) / observed * 100).all():
        return unavailable("The recorded revenue total is too small to express the modeled breakdown as percentages.")

    def share(value):
        return {"amount": value, "percent": 100 * value / observed}

    return {"status": "ready", "basis": basis, "matched_periods": len(sample), "expected_periods": len(expected),
            "window": {"start": str(sample.index[0].date()),
                       "end": str((sample.index[-1] + pd.Timedelta(days=6 if grain == "weekly" else 0)).date())},
            "observed": observed, "baseline": share(baseline), "unexplained": share(unexplained),
            "unallocated": share(remaining),
            "expenses": [{"metric_id": key, "reference_spend": float(reference[key]), "lag": lags[key],
                          **share(contributions[key])} for key in expenses]}
