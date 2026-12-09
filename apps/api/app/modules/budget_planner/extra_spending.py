"""One expense at a time, measured against unchanged recent spending."""

import numpy as np


def extra_spending_scenarios(result, definition, recent, spend, predict, x, y, coef, candidates, fit):
    count = len(recent)
    current = np.round(recent, 2)
    usual = predict(current)
    rows = []
    result.update(usual_result=round(usual, 2), scenarios=rows)
    if usual < 0:
        result["checks"].append("The model projected a negative starting result. It cannot support a spending test.")
        return result
    if usual >= definition.outcome_goal:
        result["checks"].append("At your usual spending, the spending model already estimates that you will reach your goal. No increase is suggested.")
        return result

    fitted = x @ coef
    residuals = y - fitted
    rng = np.random.default_rng(20261031)
    slopes = []
    for _ in range(80):
        starts = rng.integers(4, len(y) - 3, size=(len(y) + 3) // 4)
        sample = np.concatenate([residuals[start:start + 4] for start in starts])[:len(y)]
        slopes.append(fit(x[4:], (fitted + sample)[4:], count, signed=True)[-count:])
    alternatives = [(fit(matrix[4:], y[4:], count, signed=True), decay)
                    for error, _, decay, matrix in candidates if error <= max(candidates[0][0] * 1.15, 1e-9)]

    for i, option in enumerate(definition.options):
        # The cap is on extra money, not a target to spend. Do not extrapolate
        # beyond an observed weekly amount or 120% of the recent weekly level.
        upper = min(spend[:, i].max() * definition.weeks, recent[i] * 1.2)
        cap = max(0, min(round(definition.budget * 100), int(np.floor(upper * 100 + 1e-6)) - round(current[i] * 100)))
        def allocation(cents):
            proposed = current.copy()
            proposed[i] += cents / 100
            return proposed

        reaches = cap > 0 and predict(allocation(cap)) >= definition.outcome_goal
        cents = cap
        if reaches:
            # With other expenses fixed, a positive log-response slope is monotone.
            left = 0
            while left < cents:
                mid = (left + cents) // 2
                if predict(allocation(mid)) >= definition.outcome_goal:
                    cents = mid
                else:
                    left = mid + 1

        proposed = allocation(cents)
        projected = predict(proposed)
        gain = projected - usual
        # Only this expense's transformed exposure differs, so the paired
        # resampled gain depends on its slope, not on unrelated sales noise.
        unit = np.zeros_like(coef)
        unit[len(coef) - count + i] = 1
        response = predict(proposed, unit) - predict(current, unit)
        low, high = np.quantile(np.asarray(slopes)[:, i] * response, [.05, .95])
        margin = definition.contribution_margin_pct
        net = gain * margin / 100 - cents / 100 if margin is not None else None
        reason = None
        if not reaches:
            reason = "The goal is out of reach within the tested spending limit."
        elif low <= 0 or any(predict(proposed, co, d) <= predict(current, co, d) for co, d in alternatives):
            reason = "The evidence does not consistently support a gain."
        elif margin is not None and low * margin / 100 <= cents / 100:
            reason = "The estimated gain does not reliably cover the extra cost at your margin."
        rows.append({"name": option.name, "current": float(current[i]), "extra": cents / 100,
                     "suggested": round(float(proposed[i]), 2), "suggested_result": round(projected, 2),
                     "additional_result": round(gain, 2), "lower": round(float(low), 2), "upper": round(float(high), 2),
                     "contribution_after_cost": None if net is None else round(net, 2), "reason": reason})

    eligible = [row for row in rows if row["reason"] is None]
    if not eligible:
        result["checks"].append("No single expense has a supported increase that meets this goal within your limit. No extra spending is recommended.")
        return result
    best = min(eligible, key=lambda row: row["extra"])
    result.update(status="ready", recommended_option=best["name"],
                  estimate={"usual_result": round(usual, 2), **{key: best[key] for key in
                            ("suggested_result", "additional_result", "lower", "upper")}})
    result["checks"].append("This is the lowest extra cost among the supported options tested. Only one expense changes; the others stay at their usual levels.")
    return result
