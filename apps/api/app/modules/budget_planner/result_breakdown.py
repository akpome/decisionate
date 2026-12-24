"""Decompose predictions from the spending plan's own additive exposure model."""

import numpy as np


def spending_result_breakdown(definition, spend, project_components, current, proposed=None, *, scenarios=()):
    """Columns contain non-expense and individual expense model terms; rows are paired fits."""
    def unavailable(reason):
        return {"status": "unavailable", "reason": reason}

    weeks = definition.weeks
    low, high = spend.min(axis=0) * weeks, spend.max(axis=0) * weeks

    def component(values, total):
        lower, upper = np.quantile(values[1:], [.05, .95])
        return {"amount": float(values[0]), "percent": float(values[0] / total * 100),
                "lower": float(lower), "upper": float(upper)}

    def components(allocation):
        if (allocation < low - .011).any() or (allocation > high + .011).any():
            return None
        parts = project_components(allocation)
        if parts.ndim != 2 or parts.shape[1] != len(definition.options) + 1 or len(parts) < 2 or not np.isfinite(parts).all():
            return None
        totals = parts.sum(axis=1)
        total = float(totals[0])
        if not np.isfinite(totals).all() or total <= 0:
            return None
        non_expense, values = parts[:, 0], parts[:, 1:]
        allocated = values.sum(axis=1)
        if not np.isfinite(allocated).all() or not np.isfinite(np.r_[parts[0], allocated[0]] / total * 100).all():
            return None
        return {"total": total, "unallocated": component(non_expense, total),
                "allocated": component(allocated, total),
                "expenses": [{"name": option.name, "spend": float(allocation[i]),
                              **component(values[:, i], total)}
                             for i, option in enumerate(definition.options)]}

    usual = components(current)
    if not usual:
        return unavailable("Usual spending is outside the supported range or the model did not produce a usable result breakdown.")
    suggested = components(proposed) if proposed is not None else None
    # Every extra-spending row is a separate full-plan prediction. Retain its
    # actual model decomposition, rather than inferring it from rounded gains.
    projections = []
    option_indices = {option.name: i for i, option in enumerate(definition.options)}
    for scenario in scenarios:
        if scenario["suggested_result"] is None:
            continue
        allocation = current.copy()
        allocation[option_indices[scenario["name"]]] = scenario["suggested"]
        projection = components(allocation)
        if projection:
            projections.append({"name": scenario["name"], "increase_pct": scenario.get("increase_pct"),
                                "projection": projection})
    return {"status": "ready", "basis": "modeled_components", "weeks": weeks, "usual": usual,
            **({"suggested": suggested, "additional_result": suggested["total"] - usual["total"]} if suggested else {}),
            **({"scenario_projections": projections} if scenarios else {})}
