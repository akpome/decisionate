"""Decompose predictions from the spending plan's own additive exposure model."""

import numpy as np
import pandas as pd

from app.modules.reports.revenue_breakdown import observed_spend_reference


def spending_result_breakdown(definition, spend, project, current, proposed=None, *, scenarios=()):
    """Each projection contains the fitted total followed by paired bootstrap totals."""
    def unavailable(reason):
        return {"status": "unavailable", "reason": reason}

    weeks = definition.weeks
    try:
        weekly_reference, basis = observed_spend_reference(pd.DataFrame(spend[4:]), len(spend) - 36, weeks)
    except ValueError as error:
        return unavailable(str(error))
    reference = weekly_reference.to_numpy() * weeks
    reference_results = project(reference)
    low, high = spend.min(axis=0) * weeks, spend.max(axis=0) * weeks
    if not np.isfinite(reference_results).all() or reference_results[0] < 0:
        return unavailable("The model's estimate at reference spending is not a usable non-negative result.")

    def component(values, total):
        lower, upper = np.quantile(values[1:], [.05, .95])
        return {"amount": float(values[0]), "percent": float(values[0] / total * 100),
                "lower": float(lower), "upper": float(upper)}

    def components(allocation):
        if (allocation < low - .011).any() or (allocation > high + .011).any():
            return None
        totals = project(allocation)
        total = float(totals[0])
        if not np.isfinite(totals).all() or total <= 0:
            return None
        values = []
        for i in range(len(definition.options)):
            changed = reference.copy()
            changed[i] = allocation[i]
            values.append(project(changed) - reference_results)
        allocated = sum(values)
        if not np.isfinite(values).all() or not np.allclose(reference_results + allocated, totals, rtol=1e-9, atol=1e-7):
            return None
        if not np.isfinite(np.asarray([reference_results, allocated, *values])[:, 0] / total * 100).all():
            return None
        return {"total": total, "unallocated": component(reference_results, total),
                "allocated": component(allocated, total),
                "expenses": [{"name": option.name, "spend": float(allocation[i]), "reference_spend": float(reference[i]),
                              **component(value, total)}
                             for i, (option, value) in enumerate(zip(definition.options, values))]}

    usual = components(current)
    if not usual:
        return unavailable("Usual spending or the reference projection is outside the supported range for this breakdown.")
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
    return {"status": "ready", "basis": basis, "weeks": weeks, "usual": usual,
            **({"suggested": suggested, "additional_result": suggested["total"] - usual["total"]} if suggested else {}),
            **({"scenario_projections": projections} if scenarios else {})}
