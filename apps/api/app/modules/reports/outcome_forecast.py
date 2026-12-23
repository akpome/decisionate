"""Calendar forecasts and held-out tests of multiple lagged report inputs."""

from datetime import date, timedelta

import numpy as np
import pandas as pd
from statsmodels.regression.linear_model import OLS

from app.modules.forecasting.services import build_calendar_forecast
from app.modules.datasets.services.seasonal_baseline import historical_start
from .spending_shift import spending_shift
from .revenue_breakdown import revenue_breakdown


HORIZONS = {"daily": 7, "weekly": 4}
FREQUENCIES = {"daily": "D", "weekly": "W-MON"}
MIN_HISTORY = {"daily": 28, "weekly": 16}
MAX_INPUTS = 8


def forecast_window(report_end, grain, today):
    end = min(date.fromisoformat(report_end), today - timedelta(days=1))
    start = date.fromisoformat(str(historical_start(end)))
    if grain == "weekly":
        # Only closed Monday-Sunday buckets can train a weekly forecast.
        end -= timedelta(days=(end.weekday() + 1) % 7)
        start += timedelta(days=(-start.weekday()) % 7)
    return {"start": str(start), "end": str(end)}


def metric_summary(identity, metadata):
    item = metadata.get(identity, {})
    return {"id": identity, "label": item.get("label", identity.split(":", 1)[-1]),
            "dataset_label": item.get("dataset_label"), "currency": item.get("currency"), "unit": item.get("unit")}


def build_outcome_forecast(series, outcome_id, input_ids, metadata, definition, window, *, require_complete_weeks=False):
    grain = definition["grain"]
    result = {"metric": metric_summary(outcome_id, metadata), "grain": grain, "status": "unavailable"}
    if grain not in HORIZONS:
        return {**result, "reason": "Choose daily or weekly grouping to forecast the outcome."}
    if outcome_id not in series:
        return {**result, "reason": "The selected outcome is not available for forecasting."}
    dates = pd.date_range(window["start"], window["end"], freq=FREQUENCIES[grain])
    aligned = pd.DataFrame({key: pd.to_numeric(points.set_index("period").value, errors="coerce")
                            for key, points in series.items()}).reindex(dates).replace([np.inf, -np.inf], np.nan)
    horizon, minimum = HORIZONS[grain], MIN_HISTORY[grain]
    if aligned.empty or pd.isna(aligned[outcome_id].iloc[-1]):
        if require_complete_weeks:
            return {**result, "reason": "The report week needs seven days of usable outcome measurements. Update the dataset and preview again."}
        return {**result, "reason": "The last completed period has no outcome measurement. Update the data or choose an earlier report end date."}
    # Do not join disconnected runs or turn missing observations into zeros.
    observed = aligned[outcome_id]
    start = np.flatnonzero(observed.isna())
    history = observed.iloc[start[-1] + 1:] if len(start) else observed
    if len(history) < minimum:
        if require_complete_weeks:
            return {**result, "reason": f"The forecast needs {minimum} consecutive weeks with usable measurements on all seven days. Include recorded zero-activity days where applicable."}
        return {**result, "reason": f"The forecast needs at least {minimum} consecutive completed {('days' if grain == 'daily' else 'weeks')} with outcome measurements."}
    try:
        forecasts, periods, quality, _ = build_calendar_forecast(
            history.rename("value").rename_axis("period").reset_index(), "period", "value", grain,
            definition.get("seasonal_business", False), horizon=horizon,
        )
        if len(forecasts) != horizon or not np.isfinite(forecasts).all():
            return {**result, "reason": "A usable forecast could not be calculated for this outcome."}
    except (ValueError, np.linalg.LinAlgError, FloatingPointError, OverflowError):
        return {**result, "reason": "A usable forecast could not be calculated for this outcome."}

    result.update(status="ready", history_end=str(history.index[-1].date()), observations=len(history),
                  validation_periods=quality["validation_periods"],
                  history=[{"period": str(period.date()), "value": float(value)} for period, value in history.iloc[-horizon * 4:].items()],
                  points=[{"period": period, "value": value} for period, value in zip(periods, forecasts)],
                  recent_average=float(np.mean(history.iloc[-horizon:])), forecast_average=float(np.mean(forecasts)))
    expenses = [key for key in input_ids if metadata.get(key, {}).get("expense_total")]
    revenue_window = definition.get("date_range") if metadata.get(outcome_id, {}).get("revenue_total") and expenses else None
    if len(input_ids) >= 2 or revenue_window:
        result["regression"] = assess_inputs(aligned, outcome_id, input_ids, metadata, grain, horizon,
                                             definition["lag"]["maximum"], definition["filters"]["minimum_observations"],
                                             revenue_window=revenue_window)
    return result


def _controls(index, outcome, grain):
    time = np.asarray((index - index[0]).days, dtype=float)
    controls = {"trend": time, "previous_outcome": outcome.shift(1)}
    if grain == "daily":
        controls.update({f"weekday_{i}": (index.dayofweek == i).astype(float) for i in range(1, 7)})
    if len(outcome.dropna()) >= (730 if grain == "daily" else 104):
        angle = time * (2 * np.pi / 365.2425)
        controls.update(annual_sin=np.sin(angle), annual_cos=np.cos(angle))
    return pd.DataFrame(controls, index=index)


def _fit(frame, outcome, features):
    x = frame[features]
    center, spread = x.mean(), x.std(ddof=0)
    if (spread <= 0).any():
        raise ValueError("A predictor lacks variation")
    design = np.column_stack([np.ones(len(frame)), (x - center) / spread])
    if np.linalg.cond(design) > 30:
        raise ValueError("Predictors are too similar to separate reliably")
    return OLS(frame[outcome].to_numpy(), design).fit(), center, spread


def _errors(fit, frame, outcome, features):
    model, center, spread = fit
    design = np.column_stack([np.ones(len(frame)), (frame[features] - center) / spread])
    return np.abs(frame[outcome].to_numpy() - model.predict(design))


def _screen_lags(aligned, controls, outcome, inputs, before, maximum, minimum):
    # Screen positive lags using only early history. Remove common time and
    # previous-outcome patterns before comparing the strength of each lag.
    target = aligned[outcome]
    features = list(controls)
    lags = {}
    for key in inputs:
        correlations = []
        for lag in range(1, maximum + 1):
            sample = controls.assign(target=target, driver=aligned[key].shift(lag)).loc[lambda frame: frame.index < before].dropna()
            if len(sample) < minimum or sample.driver.nunique() < 2:
                continue
            residuals = [_fit(sample, column, features)[0].resid for column in ("target", "driver")]
            if any(np.std(error) <= np.finfo(float).eps * max(1, sample[column].abs().max())
                   for error, column in zip(residuals, ("target", "driver"))):
                continue
            strength = abs(float(np.corrcoef(*residuals)[0, 1]))
            if np.isfinite(strength):
                correlations.append((strength, -lag))
        if not correlations:
            raise ValueError("Missing or constant input history")
        lags[key] = -max(correlations)[1]
    return lags


def assess_inputs(aligned, outcome, inputs, metadata, grain, horizon, maximum, configured_minimum, *, revenue_window=None):
    def limited(reason):
        return {"status": "insufficient", "reason": reason,
                **({"revenue_breakdown": {"status": "unavailable", "reason": reason}} if revenue_window else {})}

    if len(inputs) > MAX_INPUTS:
        return limited(f"Choose no more than {MAX_INPUTS} inputs to compare them together.")
    if any(key not in aligned for key in inputs):
        return limited("One or more selected inputs had no usable data.")
    minimum = max(48, 10 * len(inputs), configured_minimum)
    controls = _controls(aligned.index, aligned[outcome], grain)
    features = list(controls)
    # Base the holdout cutoffs on usable dates, then validate on dates on which
    # every selected lagged input is observable. The lag search never sees either holdout.
    available = controls.assign(target=aligned[outcome]).dropna()
    if len(available) < minimum + horizon * 2:
        return limited("More shared outcome and input history is needed to test predictions on later dates.")
    size = max(2 * horizon, len(available) // 5)
    first, second = available.index[-size], available.index[-(size // 2)]
    try:
        lags = _screen_lags(aligned, controls, outcome, inputs, first, maximum, minimum)
        joint = controls.assign(**{outcome: aligned[outcome], **{key: aligned[key].shift(lags[key]) for key in inputs}}).dropna()
        early, later = joint.loc[joint.index < first], joint.loc[joint.index >= first]
        folds = (later.loc[later.index < second], later.loc[later.index >= second])
        if len(early) < minimum or any(len(fold) < horizon for fold in folds):
            return limited("Not enough matched periods for every input, its delay and the later-date validation.")
        if not joint.tail(horizon).index.equals(available.tail(horizon).index):
            return limited("Recent outcome and lagged input records do not cover the same periods. Update the input data and preview again.")
        baseline_loss, model_loss = 0., 0.
        fold_gains = []
        fold_slopes = []
        for holdout in folds:
            train = joint.loc[joint.index < holdout.index[0]]
            base = _errors(_fit(train, outcome, features), holdout, outcome, features).sum()
            all_features = features + inputs
            fit = _fit(train, outcome, all_features)
            full = _errors(fit, holdout, outcome, all_features).sum()
            if not np.isfinite([base, full]).all() or full >= base:
                return limited("The inputs did not improve predictions over the outcome-only benchmark in both later periods.")
            fold_slopes.append(fit[0].params[-len(inputs):] / fit[2][inputs].to_numpy())
            baseline_loss += base
            model_loss += full
            gains = []
            for i, key in enumerate(inputs):
                fewer = features + [item for item in inputs if item != key]
                removed = _errors(_fit(train, outcome, fewer), holdout, outcome, fewer).sum()
                gains.append(removed - full)
            fold_gains.append(gains)
        # One very good window must not mask a predictor that hurt the other.
        gains = np.where(np.min(fold_gains, axis=0) > 0, np.sum(fold_gains, axis=0), 0.)
        improvement = (baseline_loss - model_loss) / baseline_loss
        if improvement < .05 or not np.isfinite(gains).all() or not gains.sum():
            return limited("The inputs did not add enough independently measurable predictive value to report shares.")
        model, center, spread = _fit(joint, outcome, features + inputs)
        scale = spread[inputs].to_numpy()
        coefficients = model.params[-len(inputs):] / scale
        # Undo standardization for both individual slopes and joint contrasts.
        robust = model.get_robustcov_results(cov_type="HAC", maxlags=max(horizon, *lags.values()), use_correction=True)
        cov = robust.cov_params()[-len(inputs):, -len(inputs):] / np.outer(scale, scale)
        if not np.isfinite(cov).all():
            return limited("The input model's uncertainty could not be estimated reliably.")
    except (ValueError, np.linalg.LinAlgError, FloatingPointError, OverflowError):
        return limited("Some inputs have too little variation or move too closely together to separate their contributions reliably.")

    shares = []
    for i, key in enumerate(inputs):
        share = {"metric": metric_summary(key, metadata), "lag": lags[key], "share": float(100 * gains[i] / gains.sum())}
        coefficient = float(coefficients[i])
        recent_values = aligned[key].iloc[-horizon:]
        if (gains[i] > 0 and abs(coefficient) > 2 * np.sqrt(max(0., cov[i, i])) and recent_values.notna().all()
                and all(np.sign(coefficient) == np.sign(slopes[i]) for slopes in fold_slopes)):
            recent = float(recent_values.mean())
            change = abs(recent) * .05 * np.sign(coefficient)
            effect = change * coefficient
            low, high = joint[key].min(), joint[key].max()
            if np.isfinite(effect) and effect > 0 and low <= min(recent, recent + change) <= max(recent, recent + change) <= high:
                share.update(scenario={"input_change": float(change), "input_reference": recent, "outcome_change": float(effect)})
        shares.append(share)
    shift = None
    if sum(bool(metadata.get(key, {}).get("expense_total")) for key in inputs) >= 2:
        shift = spending_shift(inputs, metadata, aligned, joint, horizon, gains, [*fold_slopes, coefficients], lags, cov)
    breakdown = None
    if revenue_window:
        expenses = [key for key in inputs if metadata.get(key, {}).get("expense_total")]
        if expenses:
            breakdown = revenue_breakdown(joint, outcome, inputs, expenses, model, center, spread, features + inputs,
                                          gains, [*fold_slopes, coefficients], lags, metadata, grain, revenue_window, first, cov)
    return {"status": "ready", **({"spending_shift": shift} if shift else {}),
            **({"revenue_breakdown": breakdown} if breakdown else {}), "observations": len(joint), "validation_periods": len(later),
            "error_reduction_percent": float(100 * improvement), "inputs": sorted(shares, key=lambda item: -item["share"])}
