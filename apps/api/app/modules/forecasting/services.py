import warnings
from datetime import date, datetime, timedelta

import pandas as pd
import numpy as np
from dateutil.parser import parse as parse_date
from statsmodels.regression.linear_model import OLS

from app.modules.decisions.schemas import (
    DecisionConfidenceScore,
    HIGH_DECISION_CONFIDENCE,
    LOW_DECISION_CONFIDENCE,
    MEDIUM_DECISION_CONFIDENCE,
    VALID_DECISION_CONFIDENCE_SCORES,
)
from app.modules.ai.service import (
    generate_structured_analysis,
)
from app.modules.datasets.services.numeric import (
    get_numeric_columns,
    is_identifier_column,
)
from app.modules.datasets.services.charts import (
    find_date_column,
)
from app.modules.datasets.services.joins import infer_date_columns
from app.modules.datasets.services.serialization import (
    dataframe_to_json_records,
)
from app.modules.datasets.services.summary_query import (
    aggregate_summary_aware_dataframe,
)
from app.modules.datasets.services.seasonal_baseline import (
    FREQUENCIES, LOOKBACK_YEARS, historical_start, _baseline, _fit_predict, _supports,
)


def to_finite_forecast_number(
    value,
):
    try:
        numeric_value = float(
            value
        )
    except (TypeError, ValueError, OverflowError):
        return None

    if not np.isfinite(
        numeric_value
    ):
        return None

    return numeric_value


def format_forecast_period_label(
    value,
):
    if pd.isna(
        value
    ):
        return None

    if hasattr(
        value,
        "strftime",
    ):
        return value.strftime(
            "%Y-%m-%d"
        )

    clean_value = str(
        value
    ).strip()

    return clean_value or None


def build_forecast_period_labels(
    period_values,
    forecast_count: int,
):
    fallback_labels = [
        f"F{index + 1}"
        for index in range(
            forecast_count
        )
    ]

    if forecast_count <= 0:
        return []

    with warnings.catch_warnings():
        warnings.simplefilter(
            "ignore",
            UserWarning,
        )
        parsed_dates = pd.to_datetime(
            pd.Series(
                period_values
            ),
            errors="coerce",
        ).dropna()

    if len(parsed_dates) < 2:
        return fallback_labels

    frequency = None

    if len(parsed_dates) >= 3:
        frequency = pd.infer_freq(
            parsed_dates
        )

    if frequency:
        projected_dates = pd.date_range(
            start=parsed_dates.iloc[-1],
            periods=forecast_count + 1,
            freq=frequency,
        )[1:]
    else:
        interval = (
            parsed_dates.iloc[-1]
            - parsed_dates.iloc[-2]
        )

        if interval <= pd.Timedelta(0):
            return fallback_labels

        projected_dates = [
            parsed_dates.iloc[-1]
            + (interval * period)
            for period in range(
                1,
                forecast_count + 1,
            )
        ]

    labels = [
        format_forecast_period_label(
            projected_date
        )
        for projected_date in projected_dates
    ]

    return [
        label
        if label is not None
        else fallback_labels[index]
        for index, label in enumerate(
            labels
        )
    ]


def build_forecast_summary(
    values: list[float],
    forecasts: list[float],
    forecast_periods: list[str],
):
    current_value = (
        to_finite_forecast_number(
            values[-1]
        )
        if values
        else None
    )
    forecast_value = (
        to_finite_forecast_number(
            forecasts[-1]
        )
        if forecasts
        else None
    )

    if (
        current_value is None
        or forecast_value is None
    ):
        absolute_change = 0.0
        percent_change = 0.0
    else:
        absolute_change = (
            forecast_value
            - current_value
        )
        percent_change = (
            0.0
            if current_value == 0
            else (
                absolute_change
                / current_value
            ) * 100
        )

    if percent_change > 0:
        direction = "increase"
    elif percent_change < 0:
        direction = "decrease"
    else:
        direction = "stable"

    return {
        "current_value": round(
            current_value or 0.0,
            2,
        ),
        "forecast_value": round(
            forecast_value or 0.0,
            2,
        ),
        "absolute_change": round(
            absolute_change,
            2,
        ),
        "percent_change": round(
            percent_change,
            2,
        ),
        "direction": direction,
        "forecast_period": (
            forecast_periods[-1]
            if forecast_periods
            else None
        ),
    }


def forecast_date_columns(dataframe: pd.DataFrame) -> list[str]:
    default = find_date_column(dataframe, list(dataframe.columns))
    return list(dict.fromkeys([
        *([str(default)] if default is not None else []),
        *infer_date_columns(dataframe),
    ]))


def identify_forecast_columns(
    dataframe: pd.DataFrame,
):
    if not isinstance(
        dataframe,
        pd.DataFrame,
    ):
        return (
            None,
            None,
        )

    date_column = find_date_column(
        dataframe,
        list(dataframe.columns),
    )
    value_column = None

    numeric_columns = [
        column
        for column, _ in get_numeric_columns(
            dataframe
        )
        if not is_identifier_column(column)
    ]

    if numeric_columns:
        value_column = numeric_columns[0]

    return (
        date_column,
        value_column,
    )


def forecast_dates_need_year(values: pd.Series) -> bool:
    if pd.api.types.is_datetime64_any_dtype(values):
        return bool(values.dt.year.le(LOOKBACK_YEARS).any())

    # Changing the default year must not change a date's year. Both defaults
    # are leap years so a yearless February 29 is also detected.
    default = datetime(2000, 1, 1)
    for value in values.dropna().unique():
        if isinstance(value, str):
            try:
                parsed = datetime.fromisoformat(value)
            except ValueError:
                try:
                    parsed = parse_date(value, default=default)
                    if (
                        parsed.year == default.year
                        and parse_date(value, default=default.replace(year=2004)).year != parsed.year
                    ):
                        return True
                except (ValueError, OverflowError):
                    continue
        elif isinstance(value, (date, np.datetime64)):
            parsed = pd.Timestamp(value)
        else:
            continue
        if parsed.year <= LOOKBACK_YEARS:
            return True
    return False


def prepare_forecast_dataframe(
    dataframe: pd.DataFrame,
    date_column,
    start_date: str | None = None,
    period_filter: str | None = None,
    aggregation: str | None = None,
    aggregation_type: str | None = None,
):
    """Apply the selected forecast window and calendar grain before modeling."""
    if not date_column:
        return dataframe

    with warnings.catch_warnings():
        warnings.simplefilter(
            "ignore",
            UserWarning,
        )
        parsed_dates = pd.to_datetime(
            dataframe[date_column],
            errors="coerce",
            utc=True,
        )

    valid_dates = parsed_dates.notna()
    scoped_dataframe = dataframe.loc[valid_dates].copy()

    if scoped_dataframe.empty:
        return scoped_dataframe

    scoped_dates = parsed_dates.loc[
        scoped_dataframe.index
    ]
    scoped_dataframe[date_column] = scoped_dates

    parsed_start_date = None
    if str(start_date or "").strip():
        with warnings.catch_warnings():
            warnings.simplefilter(
                "ignore",
                UserWarning,
            )
            parsed_start_date = pd.to_datetime(
                str(start_date).strip(),
                errors="coerce",
                utc=True,
            )

        if pd.isna(parsed_start_date):
            parsed_start_date = None

    period_months = {
        "1m": 1,
        "1q": 3,
        "6m": 6,
        "1y": 12,
        "2y": 24,
        "3y": 36,
        "5y": 60,
    }
    clean_period_filter = str(
        period_filter or "all"
    ).strip().lower()
    window_start = parsed_start_date

    if window_start is None and clean_period_filter in period_months:
        window_start = scoped_dataframe[
            date_column
        ].min()

    if window_start is not None:
        scoped_dataframe = scoped_dataframe.loc[
            scoped_dataframe[date_column] >= window_start
        ]

    window_months = period_months.get(
        clean_period_filter
    )
    if window_start is not None and window_months:
        window_end = window_start + pd.DateOffset(
            months=window_months
        )
        scoped_dataframe = scoped_dataframe.loc[
            scoped_dataframe[date_column] < window_end
        ]

    if not aggregation or scoped_dataframe.empty:
        return scoped_dataframe

    clean_aggregation = str(
        aggregation
    ).strip().lower()
    from app.modules.datasets.services.curated_metric_analytics import aggregate_curated_dataframe
    curated_dataframe = aggregate_curated_dataframe(scoped_dataframe, date_column, clean_aggregation)
    if curated_dataframe is not None:
        return curated_dataframe

    summary_aware_dataframe = aggregate_summary_aware_dataframe(
        scoped_dataframe,
        date_column,
        clean_aggregation,
        str(aggregation_type or "sum").strip().lower(),
    )
    if summary_aware_dataframe is not None:
        return summary_aware_dataframe

    aggregation_map = {
        "sum": "sum",
        "count": "count",
        "avg": "mean",
        "min": "min",
        "max": "max",
    }
    aggregation_function = aggregation_map.get(
        str(aggregation_type or "sum")
            .strip()
            .lower(),
        "sum",
    )

    if clean_aggregation == "daily":
        buckets = scoped_dataframe[
            date_column
        ].dt.normalize()
    elif clean_aggregation == "weekly":
        # Parsing above already normalized UTC; calendar periods have no timezone.
        buckets = (
            scoped_dataframe[date_column]
            .dt.tz_localize(None)
            .dt.to_period("W-SUN")
            .dt.start_time
        )
    elif clean_aggregation == "quarterly":
        buckets = (
            scoped_dataframe[date_column]
            .dt.tz_localize(None)
            .dt.to_period("Q")
            .dt.start_time
        )
    else:
        buckets = (
            scoped_dataframe[date_column]
            .dt.tz_localize(None)
            .dt.to_period("M")
            .dt.start_time
        )

    numeric_columns = get_numeric_columns(
        scoped_dataframe
    )
    numeric_columns = [
        (column, series)
        for column, series in numeric_columns
        if not is_identifier_column(column)
    ]
    if not numeric_columns:
        return scoped_dataframe

    grouped_dataframe = pd.DataFrame(
        {
            date_column: buckets.groupby(
                buckets,
                sort=True,
            ).first().index,
        }
    )

    for column, numeric_series in numeric_columns:
        grouped_values = (
            numeric_series.loc[
                scoped_dataframe.index
            ]
            .groupby(
                buckets,
                sort=True,
            )
        )
        grouped_series = (
            grouped_values.sum(min_count=1)
            if aggregation_function == "sum"
            else grouped_values.agg(aggregation_function)
        )
        grouped_dataframe[column] = (
            grouped_series.reindex(
                grouped_dataframe[date_column]
            )
            .to_numpy()
        )

    return grouped_dataframe.sort_values(
        date_column
    ).reset_index(drop=True)


def build_model_forecast(
    values: list[float],
    method: str,
    forecast_count: int,
    dates=None,
    target_dates=None,
):
    if not values or forecast_count <= 0:
        return []

    numeric_values = np.array(
        values,
        dtype=float,
    )

    if method == "last_value":
        forecast_values = np.repeat(
            numeric_values[-1],
            forecast_count,
        )
    elif method == "moving_average":
        window = min(3, len(numeric_values))
        forecast_values = np.repeat(
            np.mean(numeric_values[-window:]),
            forecast_count,
        )
    elif dates is not None and target_dates is not None:
        # Missing calendar periods must not compress the regression's time axis.
        elapsed = np.asarray((dates - dates[0]).days, dtype=float)
        future = np.asarray((target_dates - dates[0]).days, dtype=float)
        scale = max(float(np.max(np.abs(numeric_values))), 1e-12)
        result = OLS(numeric_values / scale, np.column_stack([np.ones(len(dates)), elapsed])).fit()
        forecast_values = result.predict(np.column_stack([np.ones(len(future)), future])) * scale
    else:
        train_x = np.arange(len(numeric_values))
        slope, intercept = np.polyfit(
            train_x,
            numeric_values,
            1,
        )
        future_x = np.arange(
            len(numeric_values),
            len(numeric_values) + forecast_count,
        )
        forecast_values = slope * future_x + intercept

    return [
        float(f"{to_finite_forecast_number(value) or 0.0:.12g}")
        for value in forecast_values
    ]


def build_calendar_forecast(frame, date_column, value_column, grain, seasonal, *, horizon=3):
    dates = pd.DatetimeIndex(pd.to_datetime(frame[date_column], utc=True)).tz_localize(None)
    values = frame[value_column].tolist()
    quality = evaluate_forecast_model(values, dates if grain in FREQUENCIES else None)
    periods = build_forecast_period_labels(dates.tolist(), horizon)
    forecasts = build_model_forecast(values, quality["method"], horizon)
    details = {
        "requested": seasonal, "status": "not_requested" if not seasonal else "insufficient_history",
        "seasonalities": [], "lookback_years": LOOKBACK_YEARS,
        "history_start": str(dates.min().date()), "history_end": str(dates.max().date()),
        "observations": len(values), "validation_method": "holdout", "validation_horizon": quality["validation_periods"],
        "warnings": [],
    }
    if grain not in FREQUENCIES or dates.has_duplicates:
        if seasonal:
            details["warnings"].append("Seasonal forecasting requires unique daily, weekly, monthly or quarterly periods. A non-seasonal forecast was used.")
        quality["reliability"] = "limited"
        return forecasts, periods, quality, details

    history = pd.Series(values, index=dates)
    future = pd.date_range(dates.max(), periods=horizon + 1, freq=FREQUENCIES[grain])[1:]
    if grain == "daily" and len(history) >= 56 and len(dates.dayofweek.unique()) < 7:
        future = pd.date_range(dates.max() + pd.Timedelta(days=1), periods=7 * horizon, freq="D")
        future = future[future.dayofweek.isin(dates.dayofweek.unique())][:horizon]
        details["warnings"].append("Daily projections follow observed weekdays; unobserved weekdays are not assumed to have zero activity.")
    periods = [str(value.date()) for value in future]
    expected_dates = pd.date_range(dates.min(), dates.max(), freq=FREQUENCIES[grain])
    missing = len(expected_dates.difference(dates))
    if missing:
        details["warnings"].append(f"{missing} calendar periods have no usable measurement. Missing periods were not filled with zeros.")
    floor = pd.Timestamp(historical_start(dates.max()))
    baseline = _baseline(history, future[0], grain, seasonal, 1 if grain == "quarterly" else 3, floor)
    if baseline is None:
        if seasonal:
            details["warnings"].append("Not enough history or calendar coverage to validate seasonal patterns. Annual patterns need at least two annual cycles plus validation observations. A non-seasonal forecast was used.")
        quality["reliability"] = "limited"
        forecasts = build_model_forecast(values, quality["method"], horizon, dates, future)
        return forecasts, periods, quality, details

    # All candidate models see exactly the same two chronological validation folds.
    size = baseline["calibration_observations"]
    calibration = history.iloc[-size:]
    folds = np.array_split(np.arange(size), 2)
    candidates = []
    for method in ("linear_regression", "last_value", "moving_average"):
        errors = []
        for fold in folds:
            held_out = calibration.iloc[fold]
            train = history.loc[history.index < held_out.index.min()]
            prediction = build_model_forecast(train.tolist(), method, len(held_out), train.index, held_out.index)
            errors.extend(held_out.to_numpy() - prediction)
        errors = np.asarray(errors)
        loss = float(np.median(np.abs(errors)) + .2 * np.quantile(np.abs(errors), .9))
        candidates.append((loss, method, errors))
    best = min(candidates, key=lambda candidate: candidate[0])
    errors = baseline["validation_errors"]
    loss = float(np.median(np.abs(errors)) + .2 * np.quantile(np.abs(errors), .9))
    use_baseline = loss < best[0] * (.9 if baseline["seasonalities"] else 1.)
    if use_baseline:
        try:
            prediction = _fit_predict(baseline["train"], future, baseline["seasonalities"], grain)
            forecasts = [float(f"{value:.12g}") for value in prediction]
            method = "seasonal_calendar_regression" if baseline["seasonalities"] else "robust_calendar_trend"
            details["seasonalities"] = list(baseline["seasonalities"])
            details["history_start"] = str(baseline["train"].index.min().date())
            details["observations"] = len(baseline["train"])
        except (ValueError, np.linalg.LinAlgError, ZeroDivisionError, FloatingPointError):
            use_baseline = False
            details["warnings"].append("The validated calendar model could not project these periods. A non-seasonal forecast was used.")
    if not use_baseline:
        _, method, errors = best
        forecasts = build_model_forecast(values, method, horizon, dates, future)
    score = score_forecast_predictions((calibration.to_numpy() - errors).tolist(), calibration.tolist())
    horizon = max(len(fold) for fold in folds)
    quality = {"method": method, "candidate_count": 3 + baseline["candidate_count"],
               "validation_periods": size, **score,
               "reliability": get_forecast_model_reliability(size, score["mape"])}
    details.update(validation_method="rolling_origin", validation_horizon=horizon)
    if seasonal:
        details["status"] = "applied" if details["seasonalities"] else "not_supported"
        if not baseline["annual_validated"]:
            details["warnings"].append("Annual seasonality requires at least two annual cycles plus validation observations and adequate calendar coverage within the three-year window.")
        if not details["seasonalities"]:
            details["warnings"].append("Seasonal patterns did not improve past-only validation enough; a non-seasonal model was retained.")
        details["warnings"].append("Recurring calendar patterns do not model changing holidays, promotions or structural business changes. Projections are not guaranteed outcomes.")
    if horizon < len(future):
        quality["reliability"] = "limited"
        details["warnings"].append(f"Validation covered up to {horizon} future periods, shorter than the three-period forecast.")
    if not _supports(history, future[0], grain, ()):
        quality["reliability"] = "limited"
    return forecasts, periods, quality, details


def score_forecast_predictions(
    predictions: list[float],
    actual_values: list[float],
):
    prediction_values = np.array(
        predictions,
        dtype=float,
    )
    actual_numeric_values = np.array(
        actual_values,
        dtype=float,
    )
    absolute_errors = np.abs(
        prediction_values - actual_numeric_values
    )
    nonzero_values = np.abs(
        actual_numeric_values
    ) > np.finfo(float).eps

    mape = None

    if np.any(nonzero_values):
        mape = float(
            np.mean(
                absolute_errors[nonzero_values]
                / np.abs(
                    actual_numeric_values[nonzero_values]
                )
                * 100
            )
        )

    rounded_mape = (
        round(mape, 2)
        if mape is not None
        else None
    )

    return {
        "mae": round(
            float(np.mean(absolute_errors)),
            2,
        ),
        "mape": rounded_mape,
    }


def evaluate_forecast_model(
    values: list[float],
    dates=None,
):
    holdout_periods = min(
        3,
        max(
            1,
            len(values) // 4,
        ),
    )
    train_count = len(values) - holdout_periods

    if train_count < 2:
        return {
            "method": "linear_regression",
            "candidate_count": 1,
            "validation_periods": 0,
            "mae": None,
            "mape": None,
            "reliability": "limited",
        }

    train_values = values[:train_count]
    holdout_values = values[train_count:]
    candidate_methods = [
        "linear_regression",
        "last_value",
        "moving_average",
    ]
    scored_methods = []

    for method_index, method in enumerate(candidate_methods):
        predictions = build_model_forecast(
            train_values,
            method,
            holdout_periods,
            dates[:train_count] if dates is not None else None,
            dates[train_count:] if dates is not None else None,
        )
        score = score_forecast_predictions(
            predictions,
            holdout_values,
        )
        scored_methods.append({
            "method": method,
            "method_index": method_index,
            **score,
        })

    selected_method = min(
        scored_methods,
        key=lambda item: (
            item["mae"],
            item["method_index"],
        ),
    )

    return {
        "method": selected_method["method"],
        "candidate_count": len(scored_methods),
        "validation_periods": holdout_periods,
        "mae": selected_method["mae"],
        "mape": selected_method["mape"],
        "reliability": get_forecast_model_reliability(
            holdout_periods,
            selected_method["mape"],
        ),
    }


def get_forecast_model_reliability(
    validation_periods: int,
    mape: float | None,
):
    if validation_periods < 2:
        return "limited"

    if mape is not None and mape >= 50:
        return "low"

    if mape is not None and mape >= 25:
        return "moderate"

    return "good"


def generate_forecast(
    dataframe: pd.DataFrame,
    metric: str | None = None,
    learning_context: dict | None = None,
    workspace_id: str | None = None,
    start_date: str | None = None,
    period_filter: str | None = None,
    aggregation: str | None = None,
    aggregation_type: str | None = None,
    actor_user_id: str | None = None,
    seasonal_business: bool = False,
    date_column: str | None = None,
    *,
    projection_only: bool = False,
):
    if not isinstance(
        dataframe,
        pd.DataFrame,
    ):
        return {
            "error": "Forecast data must be tabular"
        }

    dimension_filter = dataframe.attrs.get("dimension_filter")
    requested_date_column = date_column
    date_column, value_column = identify_forecast_columns(dataframe)
    if requested_date_column is not None:
        matching_columns = [column for column in dataframe.columns if str(column) == requested_date_column]
        if not matching_columns:
            return {"error": "The selected date column is unavailable or does not contain usable dates."}
        date_column = matching_columns[0]

    if not date_column:
        return {"error": "No date column found"}

    if forecast_dates_need_year(dataframe[date_column]):
        return {"error": "This date column needs a year, for example 2025-01. Choose a date column with years or update the dataset with the actual dates."}

    if requested_date_column is not None and requested_date_column not in forecast_date_columns(dataframe):
        return {"error": "The selected date column is unavailable or does not contain usable dates."}

    dataframe = prepare_forecast_dataframe(
        dataframe,
        date_column,
        start_date,
        period_filter,
    )

    if dataframe.empty:
        return {"error": "Not enough data"}

    # The selected range defines the forecast origin; old observations expire on
    # each run, before aggregation so a bucket cannot pull in out-of-window rows.
    anchor = dataframe[date_column].max()
    floor = pd.Timestamp(historical_start(anchor), tz="UTC")
    dataframe = dataframe.loc[dataframe[date_column] >= floor]
    partial_buckets = set()
    period_code = {"weekly": "W-SUN", "monthly": "M", "quarterly": "Q"}.get(aggregation)
    if period_code:
        raw_dates = dataframe[date_column].dt.tz_localize(None).dt.normalize()
        buckets = raw_dates.dt.to_period(period_code)
        # Period-labelled exports (e.g. monthly totals on the first) are already
        # comparable. Transaction-level edge buckets may cover only part of a period.
        if not raw_dates.eq(buckets.dt.start_time).all():
            if raw_dates.min() > buckets.min().start_time:
                partial_buckets.add(buckets.min().start_time)
            if raw_dates.max() < buckets.max().end_time.normalize():
                partial_buckets.add(buckets.max().start_time)
    dataframe = prepare_forecast_dataframe(
        dataframe, date_column, aggregation=aggregation, aggregation_type=aggregation_type,
    )
    grouped_dates = pd.to_datetime(dataframe[date_column], utc=True)
    dataframe = dataframe.loc[(grouped_dates >= floor) & ~grouped_dates.dt.tz_localize(None).isin(partial_buckets)]
    if dataframe.empty:
        return {"error": "Not enough data"}

    _, value_column = identify_forecast_columns(
        dataframe
    )

    numeric_column_pairs = get_numeric_columns(
        dataframe
    )
    numeric_column_pairs = [
        (column, series)
        for column, series in numeric_column_pairs
        if not is_identifier_column(column)
    ]
    numeric_columns = [
        column
        for column, _ in numeric_column_pairs
    ]
    numeric_series_by_column = dict(
        numeric_column_pairs
    )
    dataframe_columns_by_label = {
        str(column): column
        for column in dataframe.columns
    }
    numeric_columns_by_label = {
        str(column): column
        for column in numeric_columns
    }
    clean_metric = (
        str(metric).strip()
        if metric is not None
        else None
    )

    if clean_metric:
        if clean_metric not in dataframe_columns_by_label:
            return {"error": f"Metric '{clean_metric}' not found"}

        if clean_metric not in numeric_columns_by_label:
            return {"error": f"Metric '{clean_metric}' is not numeric"}

        value_column = numeric_columns_by_label[
            clean_metric
        ]

    if not value_column:
        return {"error": "No numeric column found"}

    working_dataframe = dataframe[[date_column, value_column]].copy()

    working_dataframe[value_column] = numeric_series_by_column[
        value_column
    ].loc[working_dataframe.index]

    working_dataframe = working_dataframe.replace(
        [
            np.inf,
            -np.inf,
        ],
        np.nan,
    ).dropna(
        subset=[
            date_column,
            value_column,
        ]
    )

    # Forecasts must follow calendar order even when an uploaded file does not.
    with warnings.catch_warnings():
        warnings.simplefilter(
            "ignore",
            UserWarning,
        )
        parsed_dates = pd.to_datetime(
            working_dataframe[date_column],
            errors="coerce",
        )

    if parsed_dates.notna().sum() >= 2:
        sorted_indexes = (
            parsed_dates.dropna()
            .sort_values(kind="stable")
            .index
        )
        working_dataframe = working_dataframe.loc[
            sorted_indexes
        ]

    values = working_dataframe[value_column].tolist()

    if len(values) < 2:
        return {"error": "Not enough data"}

    forecasts, forecast_periods, model_quality, seasonality = build_calendar_forecast(
        working_dataframe, date_column, value_column, aggregation, seasonal_business,
        horizon={"daily": 7, "weekly": 4}.get(aggregation, 3) if projection_only else 3,
    )
    if partial_buckets:
        seasonality["warnings"].append("Edge periods not fully spanned by the observed date range were excluded from training. Projections start after the last retained historical period.")
    if projection_only:
        return {"forecast": forecasts, "forecast_periods": forecast_periods, "model_quality": model_quality,
                "seasonality": seasonality, "historical": working_dataframe[[date_column, value_column]].tail(12)}
    summary = build_forecast_summary(
        values,
        forecasts,
        forecast_periods,
    )
    recommendation = apply_model_quality_to_recommendation(
        build_recommendation(
            title="Plan for seasonal variation",
            message="The projection includes validated recurring calendar patterns.",
            reason="Compare the forecast with the recorded result when the period ends.",
            confidence=MEDIUM_DECISION_CONFIDENCE,
        ) if seasonality["seasonalities"] else generate_recommendation(forecasts, latest_actual=values[-1]),
        model_quality,
    )
    if forecasts and forecast_periods:
        recommendation["reason"] = forecast_follow_up(value_column, forecast_periods[0], forecasts[0], aggregation)
    ai_facts = {
        "dimension_filter": dimension_filter,
        "date_column": str(date_column),
        "value_column": str(value_column),
        "recent_values": [
            round(float(value), 4)
            for value in values[-12:]
        ],
        "forecast_values": forecasts,
        "forecast_periods": forecast_periods,
        "summary": summary,
        "model_quality": model_quality,
        "seasonality": seasonality,
        "interpretation_constraints": "A recurring calendar peak or trough alone is not evidence of a structural trend, anomaly, causal effect or investment return.",
    }

    if learning_context:
        ai_facts["historical_decision_learning"] = learning_context

    ai_analysis = generate_structured_analysis(
        context="dataset metric forecast and decision recommendation",
        approved_statements={
            "summary": {"finding0": recommendation["message"],
                        "caution": "A projection alone does not show which spending change would help."},
            "recommendations": {"action0": recommendation["reason"]},
            "risks": {f"risk{i}": warning for i, warning in enumerate(seasonality["warnings"])},
        },
        facts=ai_facts,
        fallback_summary=recommendation["message"],
        fallback_recommendations=[
            recommendation["reason"],
        ],
        fallback_risks=(
            ["The projection is below the latest observation; recurring calendar effects may explain the difference."]
            if summary["direction"] == "decrease" and seasonality["seasonalities"]
            else []
        ) + seasonality["warnings"],
        workspace_id=workspace_id,
        actor_user_id=actor_user_id,
    )
    ai_analysis = apply_model_quality_to_analysis(
        ai_analysis,
        model_quality,
    )

    historical = working_dataframe[[date_column, value_column]].tail(12).copy()
    historical[date_column] = pd.to_datetime(historical[date_column], utc=True).dt.strftime("%Y-%m-%d")
    return {
        "date_column": date_column,
        "value_column": value_column,
        "historical": dataframe_to_json_records(historical),
        "available_metrics": numeric_columns,
        "forecast": forecasts,
        "forecast_periods": forecast_periods,
        "summary": summary,
        "model_quality": model_quality,
        "seasonality": seasonality,
        "recommendation": recommendation,
        "ai_analysis": ai_analysis,
    }


def forecast_follow_up(metric, period, value, grain):
    label = " ".join(str(metric).replace("_", " ").split())
    when = "When the first forecast period ends"
    try:
        start = date.fromisoformat(period)
    except (ValueError, TypeError):
        pass
    else:
        def display(day, *, year=True):
            return f"{day:%b} {day.day}" + (f", {day.year}" if year else "")

        if grain == "weekly":
            end = start + timedelta(days=6)
            if start.month == end.month:
                dates = f"{display(start, year=False)} to {end.day}, {end.year}"
            else:
                dates = f"{display(start, year=start.year != end.year)} to {display(end)}"
            when = f"When the week of {dates} ends"
        elif grain == "monthly":
            when = f"After {start:%B %Y} ends"
        elif grain == "quarterly":
            when = f"When the quarter starting {display(start)} ends"
        elif grain == "daily":
            when = f"After {display(start)} ends"
        else:
            when = f"When the period starting {display(start)} ends"
    number = to_finite_forecast_number(value)
    if number is None:
        return f"{when}, compare the actual {label} with the forecast."
    formatted = f"{number:,.2f}".rstrip("0").rstrip(".")
    return f"{when}, compare the actual {label} with the forecast of {formatted}."


def generate_recommendation(forecasts: list[float], *, latest_actual: float | None = None):
    finite_forecasts = [
        forecast
        for forecast in (
            to_finite_forecast_number(
                forecast
            )
            for forecast in forecasts
        )
        if forecast is not None
    ]

    actual = to_finite_forecast_number(latest_actual)
    if not finite_forecasts or (actual is None and len(finite_forecasts) < 2):
        return build_recommendation(
            title="Insufficient Data",
            message="Not enough data to generate a recommendation.",
            reason="More historical data is required before recommending an action.",
            confidence=LOW_DECISION_CONFIDENCE,
        )

    baseline = actual if actual is not None else finite_forecasts[0]
    comparison = "the latest actual result" if actual is not None else "the first forecast period"
    last_value = finite_forecasts[-1]
    first_value = finite_forecasts[0]
    confidence = LOW_DECISION_CONFIDENCE
    if last_value > first_value:
        confidence = MEDIUM_DECISION_CONFIDENCE
    elif first_value > 0 and last_value < .9 * first_value:
        confidence = HIGH_DECISION_CONFIDENCE

    if last_value > baseline:
        description = "higher than"
    elif last_value < baseline:
        description = "lower than"
    else:
        description = "the same as"

    return build_recommendation(
        title="Check the forecast against actual results",
        message=f"The estimate for the last forecast period is {description} {comparison}.",
        reason="Compare the forecast with the recorded result when the period ends.",
        confidence=confidence,
    )


def apply_model_quality_to_recommendation(
    recommendation: dict,
    model_quality: dict,
):
    adjusted_recommendation = dict(
        recommendation
    )
    adjusted_recommendation[
        "confidence"
    ] = cap_confidence_for_model_quality(
        recommendation.get(
            "confidence",
            LOW_DECISION_CONFIDENCE,
        ),
        model_quality,
    )

    return adjusted_recommendation


def apply_model_quality_to_analysis(
    analysis: dict,
    model_quality: dict,
):
    adjusted_analysis = dict(analysis)
    adjusted_analysis[
        "confidence"
    ] = cap_confidence_for_model_quality(
        analysis.get(
            "confidence",
            LOW_DECISION_CONFIDENCE,
        ),
        model_quality,
    )

    return adjusted_analysis


def cap_confidence_for_model_quality(
    confidence: str,
    model_quality: dict,
):
    validation_periods = model_quality.get(
        "validation_periods",
        0,
    )
    mape = model_quality.get("mape")

    reliability = model_quality.get("reliability")

    if reliability is None:
        reliability = get_forecast_model_reliability(
            validation_periods,
            mape if isinstance(mape, (int, float)) else None,
        )

    if reliability in {"limited", "low"}:
        return LOW_DECISION_CONFIDENCE

    if reliability == "moderate":
        return (
            MEDIUM_DECISION_CONFIDENCE
            if confidence == HIGH_DECISION_CONFIDENCE
            else LOW_DECISION_CONFIDENCE
        )

    return confidence


def build_recommendation(
    title: str,
    message: str,
    reason: str,
    confidence: DecisionConfidenceScore,
):
    if confidence not in VALID_DECISION_CONFIDENCE_SCORES:
        raise ValueError(
            "Invalid recommendation confidence"
        )

    return {
        "title": title,
        "message": message,
        "reason": reason,
        "confidence": confidence,
    }
