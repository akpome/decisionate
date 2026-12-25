"""One expense at a time, measured against unchanged recent spending."""

from bisect import bisect_left

import numpy as np

INCREASES = (5, 10, 20)


def _percentage_tests(usual_cents, observed_maximum, goal, project):
    """Keep comparison rows and find the first target crossing at 0.01% precision."""
    def cost(points):
        return (usual_cents * points + 5000) // 10000

    tests = {pct * 100 for pct in INCREASES}
    crossing = None
    if goal is not None and usual_cents > 0:
        # A one-expense response is monotone. Search the actual, cent-rounded
        # allocations and never extrapolate past the highest recorded spend.
        points = range(min(tests), max(tests) + 1)
        end = bisect_left(points, observed_maximum - usual_cents + 1, key=cost)
        index = bisect_left(points, goal, hi=end, key=lambda bp: project(cost(bp)))
        if index < end:
            crossing = points[index]
            tests.add(crossing)
        elif end:
            tests.add(points[end - 1])
    return [(bp // 100 if bp % 100 == 0 else bp / 100, cost(bp), bp == crossing) for bp in sorted(tests)]


def _minimum_cents(cap, target, project):
    # The fitted response is monotone when only one expense changes.
    if cap <= 0 or project(cap) < target:
        return cap, False
    left, right = 0, cap
    while left < right:
        mid = (left + right) // 2
        if project(mid) >= target:
            right = mid
        else:
            left = mid + 1
    return left, True


def recommended_scenario(result):
    """A modern scenario is identified by its expense and increase, not its name alone."""
    return next((row for row in result.get("scenarios", [])
                 if row["name"] == result.get("recommended_option")
                 and row.get("increase_pct") == result.get("recommended_increase_pct")
                 and row.get("reason") is None and row.get("suggested_result") is not None), None)


def extra_spending_scenarios(result, definition, recent, spend, predict, draws, y, coef, candidates, fit):
    count = len(recent)
    current = np.round(recent, 2)
    usual = predict(current)
    rows = []
    legacy = definition.budget is not None
    result.update(usual_result=round(usual, 2), scenarios=rows)
    if usual < 0:
        result["checks"].append("The model projected a negative starting result. It cannot support a spending test.")
        return result
    goal = definition.outcome_goal
    if goal is not None and usual >= goal:
        if not legacy:
            result["goal_status"] = "already_met"
        result["checks"].append("At your usual spending, the spending model already estimates that you will reach your goal. No increase is suggested.")
        return result

    slopes = draws[:, -count:]
    alternatives = [(fit(matrix[4:], y[4:], count, signed=True), decay)
                    for error, _, decay, matrix in candidates if error <= max(candidates[0][0] * 1.15, 1e-9)]
    alternative_baselines = [predict(current, co, decay) for co, decay in alternatives]

    for i, option in enumerate(definition.options):
        usual_cents = round(current[i] * 100)
        observed_maximum = int(np.floor(spend[:, i].max() * definition.weeks * 100 + 1e-6))

        def allocation(cents):
            proposed = current.copy()
            proposed[i] = (usual_cents + cents) / 100
            return proposed

        limit_reason = None
        if legacy:
            upper = min(observed_maximum, int(np.floor(recent[i] * 120 + 1e-6)))
            cap = max(0, min(round(definition.budget * 100), upper - usual_cents))
            cents, reaches = _minimum_cents(cap, definition.outcome_goal, lambda value: predict(allocation(value)))
            increases = [(None, cents, False)]
            if not reaches:
                limit_reason = "The goal is out of reach within the tested spending limit."
        else:
            increases = _percentage_tests(usual_cents, observed_maximum, goal, lambda value: predict(allocation(value)))

        unit = np.zeros_like(coef)
        unit[len(coef) - count + i] = 1
        unit_baseline = predict(current, unit)
        for pct, cents, first_hit in increases:
            reason = limit_reason
            row = {"name": option.name, "current": float(current[i]), "extra": cents / 100,
                   "suggested": (usual_cents + cents) / 100, "suggested_result": None,
                   "additional_result": None, "lower": None, "upper": None,
                   "contribution_after_cost": None}
            if pct is not None:
                row["increase_pct"] = pct
            if not legacy and (cents <= 0 or usual_cents + cents > observed_maximum):
                row["reason"] = ("This increase rounds to zero at usual spending." if cents <= 0 else
                                 "Not supported: above the highest observed weekly spend.")
                rows.append(row)
                continue
            proposed = allocation(cents)
            projected = predict(proposed)
            if not legacy and projected < 0:
                row["reason"] = "Not supported: the model projects a negative result."
                rows.append(row)
                continue
            gain = projected - usual
            if not legacy and goal is not None:
                row["meets_goal"] = projected >= goal
                row["first_goal_hit"] = first_hit
            # Only this expense changes, so paired resampled gains depend on
            # its slope rather than on unrelated outcome noise.
            response = predict(proposed, unit) - unit_baseline
            low, high = np.quantile(slopes[:, i] * response, [.05, .95])
            margin = definition.contribution_margin_pct
            net = gain * margin / 100 - cents / 100 if margin is not None else None
            if reason is None:
                if gain <= 0 or low <= 0 or any(predict(proposed, co, d) <= base
                        for (co, d), base in zip(alternatives, alternative_baselines)):
                    reason = "The evidence does not consistently support a gain."
                elif option.name in result["validation"]["unsupported_expenses"]:
                    reason = "This expense did not consistently improve predictions in both later periods."
                elif margin is not None and low * margin / 100 <= cents / 100:
                    reason = "The estimated gain does not reliably cover the extra cost at your margin."
            row.update(suggested_result=round(projected, 2), additional_result=round(gain, 2),
                       lower=round(float(low), 2), upper=round(float(high), 2),
                       contribution_after_cost=None if net is None else round(net, 2), reason=reason)
            rows.append(row)

    eligible = [row for row in rows if row["reason"] is None]
    if not legacy and goal is not None:
        eligible = [row for row in eligible if row.get("meets_goal")]
        if not eligible:
            modeled = any(row.get("meets_goal") for row in rows)
            result["goal_status"] = "unsupported" if modeled else "not_reached"
            result["checks"].append(
                "An estimate reaches your goal, but no increase that reaches it passed the evidence and cost checks."
                if modeled else "No single expense is estimated to reach your goal within 5% to 20% and past spending levels."
            )
            return result
        result["goal_status"] = "reached"
    if not eligible:
        result["checks"].append("No single expense has a supported increase that meets this goal within your limit. No extra spending is recommended."
                                if legacy else "None of the tested increases met the evidence checks. Keep spending unchanged for now.")
        return result
    best = min(eligible, key=lambda row: row["extra"])
    result.update(status="ready", recommended_option=best["name"],
                  estimate={"usual_result": round(usual, 2), **{key: best[key] for key in
                            ("suggested_result", "additional_result", "lower", "upper")}})
    if not legacy:
        result["recommended_increase_pct"] = best["increase_pct"]
    if goal is not None and not legacy:
        result["checks"].append("This is the lowest extra cost among supported tests estimated to reach your goal. Other expenses stay at their usual levels.")
    else:
        result["checks"].append("This is the lowest extra cost among the supported options tested. Only one expense changes; the others stay at their usual levels.")
    return result
