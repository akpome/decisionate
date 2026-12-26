"""Reconcile full modeled expense contributions with recorded revenue."""

from itertools import combinations

import numpy as np
import pandas as pd
from scipy.stats import t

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

def revenue_breakdown(joint, outcome, inputs, expenses, model, center, spread, features,
                      gains, slopes, windows, correlations, metadata, grain, window, covariance):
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
            return unavailable("Each expense must improve predictions in both later periods and have a consistent direction across fits.")

    design = np.column_stack([np.ones(len(sample)), (sample[features] - center) / spread])
    observed = float(sample[outcome].sum())
    fitted = float(model.predict(design).sum())
    indices = [inputs.index(key) for key in expenses]
    # The fitted terms use actual lagged expense amounts and unstandardized
    # slopes. Do not subtract an arbitrary low-spending reference or predict
    # a new zero-spend counterfactual. Previous revenue remains a control.
    matched_spend = sample[expenses].sum().to_numpy()
    contributions = matched_spend * slopes[-1][indices]
    allocated = float(contributions.sum())
    # Conditional on the observed revenue, matched spending and selected delays,
    # include cross-expense covariance in the total, not a sum of intervals.
    cov = covariance[np.ix_(indices, indices)]
    critical = t.ppf(.975, model.df_resid)
    margins = critical * np.sqrt(np.maximum(0., np.diag(cov))) * np.abs(matched_spend)
    joint_margin = float(critical * np.sqrt(max(0., matched_spend @ cov @ matched_spend)))
    if abs(observed - fitted) <= 8 * np.finfo(float).eps * max(abs(observed), abs(fitted)):
        fitted = observed  # Ignore floating-point reconciliation noise, not model error.
    baseline = fitted - allocated
    unexplained = observed - fitted
    remaining = observed - allocated
    values = [baseline, unexplained, remaining, *contributions, *margins, joint_margin]
    if min(observed, fitted) <= 0 or not np.isfinite([observed, fitted, *values, *matched_spend]).all():
        return unavailable("The model did not produce a usable positive revenue total and finite contributions for these periods.")
    if not np.isfinite(np.asarray(values) / observed * 100).all():
        return unavailable("The recorded revenue total is too small to express the modeled breakdown as percentages.")

    def share(value, margin=None):
        return {"amount": float(value), "percent": float(value / observed * 100),
                **({"lower": float(value - margin), "upper": float(value + margin)} if margin is not None else {})}

    return {"status": "ready", "basis": "modeled_components", "matched_periods": len(sample), "expected_periods": len(expected),
            "window": {"start": str(sample.index[0].date()),
                       "end": str((sample.index[-1] + pd.Timedelta(days=6 if grain == "weekly" else 0)).date())},
            "observed": observed, "baseline": share(baseline), "unexplained": share(unexplained),
            "allocated": share(allocated, joint_margin), "unallocated": share(remaining, joint_margin),
            "expenses": [{"metric_id": key, "matched_spend": float(matched_spend[i]), "lag": windows[key][1],
                          "lag_start": windows[key][0], "adjusted_correlation": correlations[key],
                          **share(contributions[i], margins[i])} for i, key in enumerate(expenses)]}
