"""Small, budget-neutral tests from the validated Performance Insights model."""

import math
import re
from itertools import permutations

import numpy as np

from app.modules.datasets.services.metric_registry import get_metric_definition, normalize_metric_column_name


def is_expense_total(metric, policy=None):
    key = metric["metric_key"]
    name = normalize_metric_column_name(key)
    meaning = get_metric_definition(key, metric.get("connector"))
    aggregation = metric["aggregation"]
    if aggregation == "policy":
        aggregation = (policy or {}).get("descriptors", {}).get(key, {}).get("aggregation", "").lower()
    # Uploaded files can call a unit cost or an amount in micros a "cost".
    # Neither can be transferred dollar for dollar with an ordinary expense.
    return bool(meaning and meaning.canonical_name == "spend" and aggregation == "sum"
                and metric.get("unit") == "currency" and not metric.get("components")
                and re.search(r"(?:^|_)(spend|cost|expenses?|amount_spent)(?:_amount)?$", name)
                and not set(name.split("_")).intersection({
                    "per", "unit", "average", "avg", "micros", "cents", "rate", "ratio",
                    "percent", "budget", "planned", "expected", "target", "forecast", "cumulative",
                }))

def overlapping_expenses(left, right):
    a, b = left.get("dimension_filter"), right.get("dimension_filter")
    if (left.get("metric_key") == right.get("metric_key") and a and b and a["column"] == b["column"]
            and not set(a["values"]).intersection(b["values"])):
        return False
    return (left.get("dataset_id") == right.get("dataset_id") and left.get("dataset_id") is not None
            and any(item["metric_key"].lower() in {"cost", "spend", "expense", "expenses", "amount_spent"}
                    or "total" in normalize_metric_column_name(item["metric_key"]).split("_")
                    for item in (left, right)))


def spending_shift(inputs, metadata, aligned, joint, horizon, gains, slopes, lags, covariance):
    expenses = [i for i, key in enumerate(inputs) if metadata.get(key, {}).get("expense_total")]
    if len(expenses) < 2:
        return None
    supported = {}
    for i in expenses:
        key = inputs[i]
        currency = metadata[key].get("currency")
        recent = aligned[key].iloc[-horizon:]
        baseline = float(recent.mean())
        low, high = float(joint[key].min()), float(joint[key].max())
        if (currency and currency not in {"XXX", "XTS"} and re.fullmatch("[A-Z]{3}", currency) and recent.notna().all()
                and low >= 0 and recent.min() >= 0 and low <= baseline <= high and baseline > 0
                and np.isfinite([baseline, low, high]).all()):
            supported[i] = currency, baseline, low, high

    best = None
    for donor, receiver in permutations(supported, 2):
        currency, before_d, low, _ = supported[donor]
        other_currency, before_r, _, high = supported[receiver]
        if currency != other_currency or not gains[receiver] > gains[donor] > 0:
            continue
        pair = [metadata[inputs[index]] for index in (donor, receiver)]
        if overlapping_expenses(*pair):
            continue  # Do not fund a component by cutting its own source total.
        # Compare outcome per currency unit, not standardized coefficients. The
        # ordering must hold in both earlier fits as well as the final model.
        if not all(s[receiver] > max(0., s[donor]) for s in slopes):
            continue
        difference = slopes[-1][receiver] - slopes[-1][donor]
        variance = covariance[receiver, receiver] + covariance[donor, donor] - 2 * covariance[receiver, donor]
        if not math.isfinite(variance) or difference <= max(2 * math.sqrt(max(0., variance)), 1e-12):
            continue
        # Round down to whole currency units; neither side moves more than 5%
        # of its own recent level or outside its observed spending range.
        amount = math.floor(min(.05 * min(before_d, before_r), before_d - low, high - before_r))
        effect = float(amount * difference)
        if amount <= 0 or not math.isfinite(effect) or (best and best["outcome_change"] >= effect):
            continue

        def side(index, before, change):
            return {"id": inputs[index], "before": before, "after": before + change,
                    "percent": 100 * abs(change) / before, "lag": lags[inputs[index]]}

        best = {"status": "ready", "currency": currency, "amount": amount,
                "decrease": side(donor, before_d, -amount), "increase": side(receiver, before_r, amount),
                "outcome_change": effect}

    return best or {"status": "unavailable", "reason": (
        "No same-budget shift qualified. Both expenses need a known shared currency, separate predictive evidence "
        "and room within their spending histories. The higher-share expense must also consistently have a better modeled return per unit of spending.")}
