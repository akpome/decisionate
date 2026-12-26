"""Bounded observational scenarios, using SciPy's constrained estimators/optimizer.

No attribution or causal effects are claimed. Time-based validation, residual
block resampling and sensitivity checks can withhold an allocation entirely.
"""
import numpy as np
from scipy.optimize import lsq_linear, minimize
from scipy.signal import lfilter
from app.modules.reports.expense_timing import TimingIssue, select_timing
from .extra_spending import extra_spending_scenarios, recommended_scenario
from .result_breakdown import spending_result_breakdown

VERSION = "budget-scenarios-v6"
DECAYS = (0.0, 0.3, 0.6)


def baseline(periods, controls):
    time = np.asarray(periods, dtype=float)
    return np.column_stack([np.ones(len(time)), time / 156,
                            np.sin(2 * np.pi * time / 52.18), np.cos(2 * np.pi * time / 52.18), controls])


def exposure(spend, decay):
    if isinstance(decay, tuple):
        return np.column_stack([exposure(np.pad(spend[:, i], (lag, 0))[:len(spend)], rate)
                                for i, (lag, rate) in enumerate(decay)])
    return lfilter([1 - decay], [1, -decay], spend, axis=0)


def _expense_profiles(spend, y, base):
    # Only the prefix before both validation windows is available here. As
    # in fitting, drop the first four weeks to initialise delayed exposures.
    candidates, reverse = {}, {}
    for i, amounts in enumerate(spend.T):
        scale = max(amounts.mean(), 1e-9)
        candidates[i] = {(lag, rate): np.log1p(exposure(amounts, rate)[4-lag:len(y)-lag] / scale)
                         for lag in range(5) for rate in DECAYS}
        reverse[i] = [np.pad(np.log1p(amounts[4+lag:] / scale), (0, lag), constant_values=np.nan)
                      for lag in range(1, 5)]
    profiles, correlations = select_timing(y[4:], base[4:, 1:], candidates, reverse, 48)
    return tuple(profiles.values()), correlations


def design(base, spend, scale, decay):
    return np.column_stack([base, np.log1p(exposure(spend, decay) / scale)])


def fit(x, y, count, *, signed=False):
    # Leave spending slopes unrestricted when testing an increase: an expense
    # with no benefit or a negative relationship must not qualify by construction.
    penalty = np.eye(x.shape[1]) * 0.01
    penalty[0, 0] = 0
    if signed:
        return np.linalg.lstsq(np.vstack([x, penalty]), np.r_[y, np.zeros(x.shape[1])], rcond=None)[0]
    fitted = lsq_linear(np.vstack([x, penalty]), np.r_[y, np.zeros(x.shape[1])],
                        bounds=(np.r_[np.full(x.shape[1] - count, -np.inf), np.zeros(count)], np.inf))
    if not fitted.success:
        raise ValueError("The spending model could not be fitted reliably")
    return fitted.x


def resample_fits(x, y, coef, count, signed):
    # Reuse the same four-week error blocks for the plan, every scenario
    # and its expense components, so comparisons remain paired.
    fitted = x @ coef
    residuals = y - fitted
    rng = np.random.default_rng(20261031)
    draws = []
    for _ in range(80):
        starts = rng.integers(4, len(y) - 3, size=(len(y) + 3) // 4)
        sampled = np.concatenate([residuals[start:start + 4] for start in starts])[:len(y)]
        draws.append(fit(x[4:], (fitted + sampled)[4:], count, signed=signed))
    return np.asarray(draws)


def cent_bounds(lower, upper):
    return np.ceil(lower * 100 - 1e-6).astype(np.int64), np.floor(upper * 100 + 1e-6).astype(np.int64)


def allocate_cents(values, lower, upper, total):
    low, high = cent_bounds(lower, upper)
    cents = np.clip(np.floor(values * 100).astype(np.int64), low, high)
    target = round(total * 100)
    if np.any(low > high) or low.sum() > target or high.sum() < target:
        raise ValueError("The spending limits cannot be satisfied to the nearest cent")
    for _ in range(len(values) * 3):
        difference = target - int(cents.sum())
        if not difference:
            return cents / 100
        candidates = np.flatnonzero(cents < high) if difference > 0 else np.flatnonzero(cents > low)
        if not len(candidates):
            break
        index = candidates[np.argmax(values[candidates] * 100 - cents[candidates]) if difference > 0
                           else np.argmin(values[candidates] * 100 - cents[candidates])]
        cents[index] += min(difference, int(high[index] - cents[index])) if difference > 0 else max(difference, int(low[index] - cents[index]))
    raise ValueError("The budget cannot be allocated within these limits to the nearest cent")


def plan_matrix(spend, outcome, controls, periods, definition, *, gap_weeks=0):
    count, n = spend.shape[1], len(outcome)
    extra = definition.mode == "extra_spending"
    result = {"status": "needs_evidence", "checks": [], "allocations": [], "estimate": None,
              "engine_version": VERSION, "observations": n}
    def stop(message):
        result["checks"].append(message)
        return result
    if n < 104:
        return stop("At least 104 complete, matching weeks are needed. Add history; missing weeks are not treated as zero spending.")
    if np.any(spend < 0) or np.any(outcome < 0) or np.mean(outcome) <= 0:
        return stop("Use non-negative spending and a positive additive result such as sales or orders.")
    if np.any(np.mean(spend, axis=0) <= 0) or np.any(np.std(spend, axis=0) / np.maximum(np.mean(spend, axis=0), 1e-9) < .1):
        return stop("Each option needs a meaningful history of changing spend. Constant spending cannot reveal a spending response.")
    if count > 1 and np.any(np.abs(np.corrcoef(spend.T) - np.eye(count)) > .9):
        return stop("Some options move together too closely to separate their effects. Run a controlled test with independent changes.")

    if not all(np.isfinite(values).all() for values in (spend, outcome, controls)):
        return stop("Some records are missing or invalid. Complete the history before comparing budgets.")
    control_mean = controls.mean(axis=0)
    control_scale = np.maximum(controls.std(axis=0), 1e-9)
    base = baseline(periods, (controls - control_mean) / control_scale)
    scale = np.maximum(np.mean(spend, axis=0), 1e-9)
    yscale = np.mean(outcome[:n - 32])
    if yscale <= 0:
        return stop("The earlier records need positive results to estimate a spending response.")
    y = outcome / yscale
    try:
        timing_controls = controls[:-32]
        timing_base = baseline(periods[:-32], (timing_controls - timing_controls.mean(axis=0))
                               / np.maximum(timing_controls.std(axis=0), 1e-9))
        profile, correlations = _expense_profiles(spend[:-32], y[:-32], timing_base)
    except TimingIssue as error:
        return stop(str(error))
    candidates = []
    validations = {}
    # Retain common-rate models for comparison and sensitivity checks. Never
    # choose a new timing profile by looking at validation outcomes.
    for decay in (profile, *DECAYS):
        x = design(base, spend, scale, decay)
        errors, baseline_errors = [], []
        validations[decay] = []
        for split in (n - 32, n - 16):
            fold_base = baseline(periods, (controls - controls[:split].mean(axis=0)) / np.maximum(controls[:split].std(axis=0), 1e-9))
            fold_x = design(fold_base, spend, np.maximum(spend[:split].mean(axis=0), 1e-9), decay)
            coefficient = fit(fold_x[4:split], y[4:split], count, signed=extra)
            ordinary = np.linalg.lstsq(fold_base[4:split], y[4:split], rcond=None)[0]
            test = slice(split, split + 16)
            loss = np.mean((y[test] - fold_x[test] @ coefficient) ** 2)
            errors.append(loss)
            baseline_errors.append(np.mean((y[test] - fold_base[test] @ ordinary) ** 2))
            validations[decay].append((split, fold_x, coefficient[-count:], loss, baseline_errors[-1]))
        candidates.append((float(np.mean(errors)), float(np.mean(baseline_errors)), decay, x))
    error, base_error, decay, x = candidates[0]
    result["validation"] = {"held_out_weeks": 32, "relative_error": float(np.sqrt(error)),
                            "improvement_over_baseline": float(1 - error / max(base_error, 1e-12))}
    if (np.sqrt(error) > .25 or error >= .9 * base_error
            or any(loss >= benchmark for _, _, _, loss, benchmark in validations[decay])):
        return stop("Spending does not explain later results reliably enough beyond normal trends and seasons. Collect better evidence or test a change.")
    if (len(set(profile)) > 1 or profile[0][0] > 0) and error >= min(item[0] for item in candidates[1:]):
        return stop("Separate expense timing did not predict later results better than a shared spending pattern. Check the timing before changing spending.")
    if np.linalg.cond(x[4:]) > 1000:
        return stop("The spending and business-context data are too similar to separate reliably.")
    coef = fit(x[4:], y[4:], count, signed=extra)
    # A strong expense can carry an otherwise uninformative model. Check
    # each one against the same fit without that expense on both holdouts.
    supported = np.ones(count, dtype=bool)
    for split, fold_x, slopes, loss, benchmark in validations[decay]:
        for i in range(count):
            reduced_loss = benchmark
            if count > 1:
                reduced = np.delete(fold_x, i - count, axis=1)
                partial = fit(reduced[4:split], y[4:split], count - 1, signed=extra)
                reduced_loss = np.mean((y[split:split + 16] - reduced[split:split + 16] @ partial) ** 2)
            supported[i] &= (reduced_loss > loss and slopes[i] * coef[i - count] > 0
                             and correlations[i] * coef[i - count] > 0)
    unsupported = [option.name for i, option in enumerate(definition.options) if not supported[i]]
    result["validation"]["unsupported_expenses"] = unsupported
    if unsupported:
        names = ", ".join(unsupported)
        reason = f"Cannot separate every expense. {names}: inconsistent direction or no independent improvement in one or both later periods."
        result["result_breakdown"] = {"status": "unavailable", "reason": reason}
        if not extra:
            return stop(reason)
    weeks, total = definition.weeks, definition.budget
    recent = np.mean(spend[-8:], axis=0) * weeks
    future_base = baseline(np.arange(periods[-1] + 1 + gap_weeks, periods[-1] + 1 + gap_weeks + weeks),
                           np.tile((controls[-8:].mean(axis=0) - control_mean) / control_scale, (weeks, 1)))
    def prediction_terms(allocation, carryover=decay):
        future = np.tile(allocation / weeks, (weeks, 1))
        bridge = np.tile(spend[-8:].mean(axis=0), (gap_weeks, 1))
        transformed = np.log1p(exposure(np.vstack([spend, bridge, future]), carryover)[-weeks:] / scale)
        return np.column_stack([future_base, transformed]).sum(axis=0) * yscale

    def prediction(allocation, coefficient=coef, carryover=decay):
        return float(prediction_terms(allocation, carryover) @ coefficient)

    def breakdown(draws, current, proposed=None, scenarios=()):
        fits = np.vstack([coef, draws])

        def project_components(allocation):
            # Use the fitted terms at the plan's actual spending; do not
            # interpret the non-expense term as a zero-spending counterfactual.
            terms = fits * prediction_terms(allocation)
            return np.column_stack([terms[:, :-count].sum(axis=1), terms[:, -count:]])

        components = spending_result_breakdown(definition, spend, project_components,
                                              current, proposed, scenarios=scenarios)
        if components["status"] == "ready":
            components["timing"] = [{"name": option.name, "lag": profile[i][0], "decay": profile[i][1],
                                     "adjusted_correlation": correlations[i]}
                                    for i, option in enumerate(definition.options)]
        return components

    if extra:
        if not definition.comparable_spend_confirmed or not definition.business_context_confirmed:
            return stop("Confirm the currency, non-overlapping spending and other business influences before testing extra spending.")
        draws = resample_fits(x, y, coef, count, signed=True)
        calculated = extra_spending_scenarios(result, definition, recent, spend, prediction, draws, y, coef, candidates, fit)
        usual = np.round(recent, 2)
        chosen = recommended_scenario(calculated)
        proposed = None
        if chosen:
            proposed = usual.copy()
            proposed[next(i for i, option in enumerate(definition.options) if option.name == chosen["name"])] = chosen["suggested"]
        if not unsupported:
            calculated["result_breakdown"] = breakdown(draws, usual, proposed, calculated.get("scenarios", []))
        return calculated
    current = total * recent / recent.sum()
    lower = np.maximum(.8 * recent, [item.minimum or 0 for item in definition.options])
    upper = np.minimum(1.2 * recent, [item.maximum if item.maximum is not None else np.inf for item in definition.options])
    observed_low, observed_high = spend.min(axis=0) * weeks, spend.max(axis=0) * weeks
    if (current < observed_low - .005).any() or (current > observed_high + .005).any():
        return stop("This budget puts the recent mix outside observed weekly spending. Try a budget closer to recent spending.")
    lower, upper = np.maximum(lower, observed_low), np.minimum(upper, observed_high)
    if any(lag >= weeks for lag, _ in profile):
        return stop("The estimated response for an expense starts after this plan ends. Choose a longer plan before comparing splits.")
    if np.any(lower > upper) or lower.sum() > total or upper.sum() < total:
        return stop("This budget or its limits fall outside the supported range. Keep spending within 20% of each option's recent weekly level, or collect evidence at the new level.")
    solution = minimize(lambda fractions: -prediction(fractions * total) / yscale, np.clip(current, lower, upper) / total,
                        method="SLSQP", bounds=list(zip(lower / total, upper / total)),
                        constraints=[{"type": "eq", "fun": lambda fractions: fractions.sum() - 1}],
                        options={"maxiter": 200, "ftol": 1e-10})
    if not solution.success:
        return stop("No feasible allocation was found within the spending limits.")
    try:
        proposed = allocate_cents(solution.x * total, lower, upper, total)
    except ValueError as error:
        return stop(str(error))
    current = allocate_cents(current, np.zeros(count), np.full(count, total), total)
    # Compare two full-period predictions from the same fit. A goal is a
    # benchmark, not an input to the fit or a reason to relax spending limits.
    usual_result, suggested_result = prediction(current), prediction(proposed)
    gain = suggested_result - usual_result
    draws = resample_fits(x, y, coef, count, signed=False)
    gains = draws @ (prediction_terms(proposed) - prediction_terms(current))
    low, high = np.quantile(gains, [.05, .95])
    sensitivity = []
    for alternative_error, _, alternative_decay, alternative_x in candidates:
        if alternative_error <= max(error * 1.15, 1e-9):
            alternative_coef = fit(alternative_x[4:], y[4:], count)
            sensitivity.append(prediction(proposed, alternative_coef, alternative_decay) - prediction(current, alternative_coef, alternative_decay))
    if gain <= 0 or low <= 0 or min(sensitivity) <= 0:
        if definition.comparable_spend_confirmed and definition.business_context_confirmed:
            result["result_breakdown"] = breakdown(draws, current)
        return stop("The possible improvement is too uncertain to recommend moving money. Keep the current mix or run a measured test.")
    if not definition.comparable_spend_confirmed or not definition.business_context_confirmed:
        return stop("Confirm that spending options do not overlap, use the same currency, and that important business influences have been considered.")
    minimum_cents, maximum_cents = cent_bounds(lower, upper)
    result.update(status="ready", allocations=[{"name": option.name, "current": float(current[i]),
                  "suggested": float(proposed[i]), "recent_spend": float(recent[i]),
                  "minimum": float(minimum_cents[i] / 100), "maximum": float(maximum_cents[i] / 100),
                  "reason": ("The model favors increasing this option within the budget and spending limits."
                             if proposed[i] > current[i] else "The model favors moving some of this budget to other options."
                             if proposed[i] < current[i] else "Keep this option at its current share of the budget.")}
                  for i, option in enumerate(definition.options)],
                  estimate={"usual_result": round(usual_result, 2), "suggested_result": round(suggested_result, 2),
                            "additional_result": round(gain, 2), "lower": round(float(low), 2), "upper": round(float(high), 2)},
                  carryover=profile[0][1] if len(set(profile)) == 1 else None)
    result["result_breakdown"] = breakdown(draws, current, proposed)
    result["checks"].append("The suggested mix improved the model estimate and passed the history, held-out accuracy and uncertainty checks.")
    return result
