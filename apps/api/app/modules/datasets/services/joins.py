"""Date-normalized joins for cross-dataset dashboard evidence."""

from __future__ import annotations

import math
import re
import warnings
from collections import Counter

import pandas as pd

from app.modules.datasets.services.numeric import (
    coerce_numeric_series,
    get_numeric_columns,
    is_identifier_column,
)
from app.modules.datasets.services.dimension_filters import DimensionFilter, apply_dimension_filter, dimension_tokens
from app.modules.datasets.services.summary_query import is_summary_dataframe


JOIN_PERIOD_MONTHS = {
    "1m": 1,
    "1q": 3,
    "6m": 6,
    "1y": 12,
    "2y": 24,
    "3y": 36,
    "5y": 60,
}

# Bump when join semantics change so persisted dashboard results are rebuilt.
JOIN_RESULT_VERSION = 8

JOIN_AGGREGATIONS = {
    "sum": "sum",
    "count": "count",
    "avg": "mean",
    "min": "min",
    "max": "max",
}

DATE_COLUMN_KEYWORDS = (
    "date",
    "month",
    "year",
    "time",
    "period",
    "quarter",
)

MONTH_ONLY_REFERENCE_YEAR = 2000
MONTH_ONLY_PATTERN = re.compile(
    r"^(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|"
    r"apr(?:il)?|may|jun(?:e)?|jul(?:y)?|"
    r"aug(?:ust)?|sep(?:t(?:ember)?)?|"
    r"oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?$",
    re.IGNORECASE,
)
DAY_FIRST_DATE_PATTERN = re.compile(
    r"(?<!\d)\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}(?!\d)"
)
MONTH_NUMBERS = {
    "jan": 1,
    "january": 1,
    "feb": 2,
    "february": 2,
    "mar": 3,
    "march": 3,
    "apr": 4,
    "april": 4,
    "may": 5,
    "jun": 6,
    "june": 6,
    "jul": 7,
    "july": 7,
    "aug": 8,
    "august": 8,
    "sep": 9,
    "sept": 9,
    "september": 9,
    "oct": 10,
    "october": 10,
    "nov": 11,
    "november": 11,
    "dec": 12,
    "december": 12,
}


def _parse_dates(
    series: pd.Series,
    reference_year: int | None = None,
) -> pd.Series:
    text_values = series.astype("string").str.strip()
    month_names = text_values.str.extract(
        MONTH_ONLY_PATTERN,
        expand=False,
    ).str.lower()
    month_only = month_names.notna()
    parsed = pd.Series(
        pd.NaT,
        index=series.index,
        dtype="datetime64[ns]",
    )

    if month_only.any():
        month_numbers = month_names.loc[month_only].map(
            MONTH_NUMBERS
        )
        month_year = int(
            reference_year or MONTH_ONLY_REFERENCE_YEAR
        )
        month_dates = pd.to_datetime(
            pd.DataFrame(
                {
                    "year": month_year,
                    "month": month_numbers,
                    "day": 1,
                },
                index=month_numbers.index,
            ),
            errors="coerce",
        )
        parsed.loc[month_dates.index] = month_dates

    remaining = ~month_only
    if remaining.any():
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", UserWarning)
            values = series.loc[remaining]
            try:
                parsed_values = pd.to_datetime(
                    values,
                    errors="coerce",
                    format="mixed",
                    utc=True,
                )
            except TypeError:
                parsed_values = pd.to_datetime(
                    values,
                    errors="coerce",
                    utc=True,
                )

            day_first_mask = values.astype("string").str.contains(
                DAY_FIRST_DATE_PATTERN,
                na=False,
            )
            if day_first_mask.any():
                day_first_values = pd.to_datetime(
                    values.loc[day_first_mask],
                    errors="coerce",
                    format="mixed",
                    dayfirst=True,
                    utc=True,
                )
                parsed_values.loc[day_first_values.index] = (
                    day_first_values
                )

        parsed.loc[parsed_values.index] = (
            parsed_values.dt.tz_convert(None).dt.normalize()
        )

    return parsed


def _safe_parse_dates(
    series: pd.Series,
    reference_year: int | None = None,
) -> pd.Series:
    try:
        return _parse_dates(
            series,
            reference_year=reference_year,
        )
    except (
        AssertionError,
        AttributeError,
        IndexError,
        OverflowError,
        TypeError,
        ValueError,
    ):
        return pd.Series(
            pd.NaT,
            index=series.index,
            dtype="datetime64[ns]",
        )


def infer_date_columns(dataframe: pd.DataFrame) -> list[str]:
    candidates: list[tuple[str, float, bool]] = []

    for column in dataframe.columns:
        try:
            series = dataframe[column]
            if pd.api.types.is_numeric_dtype(series):
                continue

            parsed = _safe_parse_dates(series)
            valid_ratio = float(parsed.notna().mean())
            if valid_ratio < 0.6:
                continue

            column_name = str(column).lower()
            keyword_match = any(
                keyword in column_name
                for keyword in DATE_COLUMN_KEYWORDS
            )
            if keyword_match or valid_ratio >= 0.8:
                candidates.append(
                    (str(column), valid_ratio, keyword_match)
                )
        except (
            AssertionError,
            AttributeError,
            IndexError,
            OverflowError,
            TypeError,
            ValueError,
        ):
            continue

    candidates.sort(
        key=lambda item: (
            not item[2],
            -item[1],
            item[0].lower(),
        )
    )
    return [column for column, _ratio, _keyword in candidates]


def _infer_explicit_year(series: pd.Series) -> int | None:
    text_values = series.astype("string").str.strip()
    month_only = text_values.str.extract(
        MONTH_ONLY_PATTERN,
        expand=False,
    ).notna()
    explicit_values = series.loc[~month_only]
    if explicit_values.empty:
        return None

    parsed = _safe_parse_dates(explicit_values).dropna()
    if parsed.empty:
        return None

    years = parsed.dt.year
    return int(years.mode().iloc[0])


def _column_lookup(dataframe: pd.DataFrame) -> dict[str, object]:
    return {
        str(column): column
        for column in dataframe.columns
    }


def resolve_column(
    dataframe: pd.DataFrame,
    requested: str | None,
    label: str,
) -> object:
    lookup = _column_lookup(dataframe)
    clean_requested = str(requested or "").strip()
    if clean_requested and clean_requested in lookup:
        return lookup[clean_requested]

    raise ValueError(
        f"{label} '{clean_requested or 'not selected'}' was not found"
    )


def _date_precision(values: pd.Series, column: str, parsed: pd.Series) -> str:
    # Parsing "2026-01" supplies a synthetic first day. Never match that
    # monthly amount to January 1, even when the other source has that date.
    if parsed.empty or re.search(r"(?:^|[^a-z])(?:month|monthly|week|weekly|quarter|year)(?:$|[^a-z])", column.lower()):
        return "monthly"
    if not pd.api.types.is_datetime64_any_dtype(values):
        text = values.loc[parsed.index].astype("string").str.strip()
        if text.str.fullmatch(r"(?i)(?:\d{4}(?:[-/. ](?:\d{1,2}|[a-z]+))?|(?:\d{1,2}|[a-z]+)[-/. ,]+\d{4}|[a-z]+\.?)").any():
            return "monthly"
    # Exports often label month totals with a full start/end date.
    if (parsed.dt.is_month_start.all() or parsed.dt.is_month_end.all()) and parsed.dt.to_period("M").nunique() > 1:
        return "monthly"
    return "daily"


def build_join_dataset_metadata(
    dataset,
    dataframe: pd.DataFrame,
) -> dict:
    date_columns = infer_date_columns(dataframe)
    numeric_columns = [
        str(column)
        for column, _series in get_numeric_columns(dataframe)
        if not is_identifier_column(column)
    ]

    date_ranges = {}
    date_periods = {}
    for column in date_columns:
        parsed = _safe_parse_dates(dataframe[column]).dropna()
        date_periods[column] = ("monthly" if is_summary_dataframe(dataframe)
                                else _date_precision(dataframe[column], column, parsed))
        if not parsed.empty:
            date_ranges[column] = {
                "start": parsed.min().date().isoformat(),
                "end": parsed.max().date().isoformat(),
            }

    return {
        "dataset_id": dataset.id,
        "file_name": dataset.file_name,
        "row_count": dataset.row_count,
        "columns": [str(column) for column in dataframe.columns],
        "date_columns": date_columns,
        "date_periods": date_periods,
        "numeric_columns": numeric_columns,
        "default_date_column": date_columns[0]
        if date_columns
        else None,
        "date_ranges": date_ranges,
        "date_range": date_ranges[date_columns[0]] if date_columns and date_columns[0] in date_ranges else {"start": None, "end": None},
    }


def _bucket_dates(
    dates: pd.Series,
    aggregation: str,
) -> pd.Series:
    if aggregation == "daily":
        return dates.dt.normalize()

    if aggregation == "weekly":
        return dates.dt.to_period("W-SUN").dt.start_time

    if aggregation == "quarterly":
        return dates.dt.to_period("Q").dt.start_time

    return dates.dt.to_period("M").dt.start_time


def _period_label(value: pd.Timestamp) -> str:
    return value.date().isoformat()


def _safe_number(value) -> float | None:
    if pd.isna(value):
        return None

    numeric_value = float(value)
    return numeric_value if math.isfinite(numeric_value) else None


def _safe_join_value(value):
    if pd.isna(value):
        return None
    if isinstance(value, str):
        return value
    return _safe_number(value)


def _aggregate_text_values(values: pd.Series) -> str | None:
    clean_values = (
        values.dropna()
        .astype("string")
        .str.strip()
    )
    clean_values = clean_values[clean_values.ne("")]
    if clean_values.empty:
        return None

    return " | ".join(
        dict.fromkeys(clean_values.tolist())
    )


def _apply_window(
    dataframe: pd.DataFrame,
    start_date: str | None,
    period_filter: str | None,
    end_date: str | None = None,
) -> pd.DataFrame:
    if dataframe.empty:
        return dataframe

    if end_date:
        parsed_end = pd.to_datetime(end_date, errors="coerce")
        if pd.isna(parsed_end):
            raise ValueError("End date is invalid")
        dataframe = dataframe.loc[dataframe["join_date"] < parsed_end.normalize() + pd.Timedelta(days=1)]

    clean_period = str(period_filter or "all").strip().lower()
    parsed_start = None
    if str(start_date or "").strip():
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", UserWarning)
            parsed_start = pd.to_datetime(
                str(start_date).strip(),
                errors="coerce",
            )
        if pd.isna(parsed_start):
            parsed_start = None

    if parsed_start is None and clean_period in JOIN_PERIOD_MONTHS:
        parsed_start = dataframe["join_date"].min()

    if parsed_start is None:
        return dataframe

    scoped = dataframe.loc[
        dataframe["join_date"] >= parsed_start
    ]
    months = JOIN_PERIOD_MONTHS.get(clean_period)
    if months:
        scoped = scoped.loc[
            scoped["join_date"]
            < parsed_start + pd.DateOffset(months=months)
        ]
    return scoped


def _matching_values(values: pd.Series) -> pd.Series:
    # Float IDs from nullable CSV columns should match integer IDs. Never
    # strip leading zeros or change case in text identifiers.
    if pd.api.types.is_float_dtype(values):
        values = values.map(lambda v: str(int(v)) if pd.notna(v) and float(v).is_integer() else v)
    return values.astype("string").str.strip().fillna("")


def build_joined_dataset(
    dataset_frames: list[tuple[object, pd.DataFrame, dict]],
    selections: list[dict],
    start_date: str | None = None,
    period_filter: str | None = "all",
    aggregation: str = "auto",
    aggregation_type: str = "sum",
    end_date: str | None = None,
    *,
    join_type: str = "inner",
    group_comparison: tuple[str, DimensionFilter, int | None] | None = None,
) -> dict:
    clean_aggregation = str(aggregation).strip().lower()
    if clean_aggregation not in {"auto", "daily", "monthly", "columns"} or join_type not in {"inner", "left", "outer"}:
        raise ValueError("Choose a supported join and matching method.")
    has_date = clean_aggregation != "columns"
    if not 2 <= len(selections) <= 5:
        raise ValueError("Select two to five datasets.")
    keys = selections[0].get("key_columns") or []
    filter_by_date = has_date or bool(start_date or end_date)
    if (not has_date and (not keys or period_filter not in (None, "all")
                          or (filter_by_date and not (start_date and end_date and all(s.get("date_column") for s in selections))))
            or len(keys) > 3 or any(len(item.get("key_columns") or []) != len(keys) for item in selections)):
        raise ValueError("Choose corresponding fields in each dataset. For a date range, choose both dates and a date column in every dataset.")
    if keys and group_comparison:
        raise ValueError("Use saved columns to compare groups in a column join.")
    key_fields = [f"key_{i}" for i in range(len(keys))]
    key_labels = [f"Key · {name}" for name in keys]
    identifiers = (["period"] if has_date else []) + key_fields
    group_fields = identifiers + (["incomplete_key"] if keys else [])
    # Resolve once against the original columns, before filters or a date
    # window can obscure their precision. Never fall back on zero overlap.
    period = "monthly" if clean_aggregation == "monthly" else "daily"
    if not has_date:
        period = "columns"
    by_id = {int(selection["dataset_id"]): selection for selection in selections}
    for dataset, frame, metadata in dataset_frames:
        if period != "daily":
            break
        selection = by_id.get(int(dataset.id))
        if not selection:
            continue
        column = selection.get("date_column") or metadata.get("default_date_column")
        if not column or column not in frame:
            continue  # The normal selection validation below reports missing fields.
        precision = metadata.get("date_periods", {}).get(column)
        if not precision:
            precision = _date_precision(frame[column], column, _safe_parse_dates(frame[column]).dropna())
        if precision == "monthly" or is_summary_dataframe(frame):
            if clean_aggregation == "daily":
                raise ValueError(f"{dataset.file_name}: choose a date column with daily records or join by month.")
            period = "monthly"
    clean_period = str(period_filter or "all").strip().lower()

    clean_aggregation_type = str(
        aggregation_type or "sum"
    ).strip().lower()
    aggregation_function = JOIN_AGGREGATIONS.get(
        clean_aggregation_type
    )
    if not aggregation_function:
        raise ValueError("Unsupported join aggregation")

    frame_by_id = {
        int(dataset.id): (dataset, dataframe, metadata)
        for dataset, dataframe, metadata in dataset_frames
    }
    # A left join must start from the first selected source, not the lowest ID.
    ordered_selections = selections
    for selection in ordered_selections:
        identity = int(selection["dataset_id"])
        if selection.get("dimension_filter") is not None and identity in frame_by_id:
            dataset, dataframe, metadata = frame_by_id[identity]
            selected = selection.get("metric_columns") or ([selection["metric_column"]] if selection.get("metric_column") else ())
            frame_by_id[identity] = dataset, apply_dimension_filter(dataset, dataframe, selection["dimension_filter"], metrics=selected), metadata
    canonical_primary_dataset_id = int(
        ordered_selections[0]["dataset_id"]
    )
    grouped_frames: list[pd.DataFrame] = []
    details: list[dict] = []
    used_labels = set(key_labels)
    available_periods = set()
    shared_periods = None
    group_series = None
    group_period_values = {}
    reference_year = None
    if str(start_date or "").strip():
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", UserWarning)
            parsed_start = pd.to_datetime(
                str(start_date).strip(),
                errors="coerce",
            )
        if not pd.isna(parsed_start):
            reference_year = int(parsed_start.year)

    if reference_year == MONTH_ONLY_REFERENCE_YEAR:
        reference_year = None

    if filter_by_date and reference_year is None:
        explicit_years: list[int] = []
        for selection in ordered_selections:
            dataset_id = int(selection["dataset_id"])
            frame = frame_by_id.get(dataset_id)
            if frame is None:
                continue

            _dataset, dataframe, metadata = frame
            date_column = selection.get("date_column") or metadata.get(
                "default_date_column"
            )
            if not date_column:
                continue

            try:
                date_column = resolve_column(
                    dataframe,
                    date_column,
                    "Join date column",
                )
            except ValueError:
                continue

            explicit_year = _infer_explicit_year(
                dataframe[date_column]
            )
            if explicit_year is not None:
                explicit_years.append(explicit_year)

        if explicit_years:
            reference_year = max(
                Counter(explicit_years).items(),
                key=lambda item: (item[1], item[0]),
            )[0]

    effective_start_date = start_date
    if (
        reference_year is not None
        and str(start_date or "").strip()
    ):
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", UserWarning)
            parsed_start = pd.to_datetime(
                str(start_date).strip(),
                errors="coerce",
            )
        if (
            not pd.isna(parsed_start)
            and parsed_start.year == MONTH_ONLY_REFERENCE_YEAR
        ):
            effective_start_date = parsed_start.replace(
                year=reference_year
            ).date().isoformat()

    # A month can overlap even when the first transaction dates differ.
    # Clip each source only to the requested dates; the inner join itself
    # intersects the actual buckets, including gaps in the middle of history.
    if join_type == "inner" and clean_period in JOIN_PERIOD_MONTHS:
        dataset_starts: list[pd.Timestamp] = []
        for selection in ordered_selections:
            dataset_id = int(selection["dataset_id"])
            frame = frame_by_id.get(dataset_id)
            if frame is None:
                continue

            _dataset, dataframe, metadata = frame
            date_column = selection.get("date_column") or metadata.get(
                "default_date_column"
            )
            if not date_column:
                continue

            date_column = resolve_column(
                dataframe,
                date_column,
                f"Join date column for {getattr(_dataset, 'file_name', dataset_id)}",
            )
            parsed_dates = _safe_parse_dates(
                dataframe[date_column],
                reference_year=reference_year,
            ).dropna()
            if not parsed_dates.empty:
                dataset_starts.append(parsed_dates.min())

        if dataset_starts:
            common_start = max(dataset_starts)
            requested_start = None
            if str(effective_start_date or "").strip():
                with warnings.catch_warnings():
                    warnings.simplefilter("ignore", UserWarning)
                    requested_start = pd.to_datetime(
                        str(effective_start_date).strip(),
                        errors="coerce",
                    )
                if pd.isna(requested_start):
                    requested_start = None

            effective_start_date = max(
                value
                for value in (common_start, requested_start)
                if value is not None
            ).date().isoformat()

    for selection in ordered_selections:
        dataset_id = int(selection["dataset_id"])
        if dataset_id not in frame_by_id:
            raise ValueError("One of the selected datasets is unavailable")

        dataset, dataframe, metadata = frame_by_id[dataset_id]
        date_column = None
        if filter_by_date:
            date_column = resolve_column(dataframe, selection.get("date_column") or metadata.get("default_date_column"),
                                         f"Date column for {dataset.file_name}")
        source_keys = [resolve_column(dataframe, key, f"Match column for {dataset.file_name}")
                       for key in selection.get("key_columns", [])]
        if len(set(source_keys)) != len(source_keys) or date_column in source_keys:
            raise ValueError("Use each matching column only once, separate from the join date.")
        reserved = set(source_keys) | {date_column}
        requested_metric_columns = selection.get("metric_columns")
        if requested_metric_columns is None:
            legacy_metric_column = selection.get("metric_column")
            requested_metric_columns = (
                [legacy_metric_column]
                if legacy_metric_column
                else None
            )

        if requested_metric_columns is None:
            columns_to_join = [
                column
                for column in dataframe.columns
                if column not in reserved
            ]
        else:
            if not requested_metric_columns:
                raise ValueError(
                    f"Choose at least one metric or column for {dataset.file_name}"
                )
            columns_to_join = []
            for requested_column in requested_metric_columns:
                resolved_column = resolve_column(
                    dataframe,
                    requested_column,
                    f"Metric or column for {dataset.file_name}",
                )
                if resolved_column in reserved:
                    raise ValueError(
                        f"A matching column cannot also be selected as a metric for {dataset.file_name}"
                    )
                if resolved_column not in columns_to_join:
                    columns_to_join.append(resolved_column)
        if not columns_to_join:
            raise ValueError(
                f"{dataset.file_name} needs a column besides the matching fields"
            )
        numeric_columns = {
            str(column)
            for column, _series in get_numeric_columns(dataframe)
        }
        policy = dataframe.attrs.get("decisionate_metric_policy")
        if policy:
            for column in columns_to_join:
                entry = policy["descriptors"].get(str(column))
                if entry and (entry.get("operation") or entry["aggregation"] != "SUM"):
                    raise ValueError(
                        f"'{column}' is non-additive. Use relationship or multi-metric analysis instead of a physical dataset join."
                    )

        working = pd.DataFrame(index=dataframe.index)
        if filter_by_date:
            working["join_date"] = _safe_parse_dates(dataframe[date_column], reference_year=reference_year)
            working = _apply_window(working.dropna(subset=["join_date"]), effective_start_date, period_filter, end_date)
        if has_date:
            working["period"] = _bucket_dates(working["join_date"], period)
        if keys:
            for field, column in zip(key_fields, source_keys):
                working[field] = _matching_values(dataframe[column]).reindex(working.index)
            # Incomplete IDs never identify one another. Keep each such
            # row separately on preserved sides, without exposing a fake ID.
            missing = working[key_fields].eq("").any(axis=1)
            working["incomplete_key"] = ""
            if missing.any():
                if join_type == "outer" or (join_type == "left" and dataset_id == canonical_primary_dataset_id):
                    working.loc[missing, "incomplete_key"] = [f"{dataset_id}:{i}" for i in range(int(missing.sum()))]
                else:
                    working = working.loc[~missing]

        dataset_grouped = None
        for column in columns_to_join:
            column_name = str(column)
            is_numeric = column_name in numeric_columns
            values = (
                coerce_numeric_series(dataframe[column])
                if is_numeric
                else dataframe[column]
            )
            metric_working = working.copy()
            metric_working["value"] = values.loc[
                metric_working.index
            ]
            base_label = f"{dataset.file_name} · {column_name}"
            label = base_label
            label_suffix = 2
            while label in used_labels:
                label = (
                    f"{base_label} · dataset {dataset.id}"
                    if label_suffix == 2
                    else (
                        f"{base_label} · dataset {dataset.id} "
                        f"({label_suffix})"
                    )
                )
                label_suffix += 1
            used_labels.add(label)
            grouped_metric = (
                metric_working.groupby(group_fields, sort=True)[
                    "value"
                ]
                .agg(
                    aggregation_function
                    if is_numeric
                    else _aggregate_text_values
                )
                .rename(label)
                .reset_index()
            )
            if (group_comparison and label == group_comparison[0] and is_numeric
                    and group_comparison[2] in (None, dataset_id)):
                _, group_filter, _ = group_comparison
                tokens = dimension_tokens(dataset, dataframe, group_filter.column)
                group_series = []
                for value in group_filter.values:
                    scoped = apply_dimension_filter(dataset, dataframe, {"column": group_filter.column, "values": [value]},
                                                    metrics=[column_name], normalized=tokens)
                    totals = metric_working.loc[metric_working.index.isin(scoped.index)].groupby("period")["value"].agg(aggregation_function)
                    group_series.append({"value": value, "points": [
                        {"period": _period_label(period), "amount": amount}
                        for period, raw in totals.items() if (amount := _safe_number(raw)) is not None
                    ]})
            dataset_grouped = (
                grouped_metric
                if dataset_grouped is None
                else dataset_grouped.merge(
                    grouped_metric,
                    on=group_fields,
                    how="outer",
                    validate="one_to_one",
                )
            )
            details.append(
                {
                    "dataset_id": dataset.id,
                    "file_name": dataset.file_name,
                    "date_column": str(date_column) if filter_by_date else None,
                    "metric_column": column_name,
                    "label": label,
                    "column_type": "numeric"
                    if is_numeric
                    else "categorical",
                    "source_rows": int(len(dataframe)),
                    "usable_rows": int(len(working)),
                    "period_count": len(grouped_metric),
                }
            )

        if group_comparison and group_comparison[2] == dataset_id and group_series is None:
            tokens = dimension_tokens(dataset, dataframe, group_comparison[1].column)
            labels = working[["period"]].assign(value=tokens).drop_duplicates()
            # A period total cannot be split using rows from a different dataset.
            labels = labels.drop_duplicates(subset="period", keep=False).dropna(subset=["value"])
            group_period_values = {
                _period_label(period): value for period, value in labels.itertuples(index=False, name=None) if value.strip()
            }

        if dataset_grouped is None:
            continue

        grouped_frames.append(dataset_grouped)
        period_labels = set(dataset_grouped[group_fields].itertuples(index=False, name=None))
        available_periods.update(period_labels)
        shared_periods = period_labels if shared_periods is None else shared_periods & period_labels

    if not grouped_frames:
        raise ValueError(
            "The selected datasets do not contain usable rows for the chosen date columns"
        )

    joined = grouped_frames[0]
    for grouped in grouped_frames[1:]:
        joined = joined.merge(
            grouped,
            on=group_fields,
            how=join_type,
            validate="one_to_one",
        )

    joined = joined.sort_values(group_fields).reset_index(drop=True)
    rows = []
    for _, row in joined.iterrows():
        item = {"period": _period_label(row["period"])} if has_date else {}
        item.update({label: row[field] or None for field, label in zip(key_fields, key_labels)})
        for detail in details:
            item[detail["label"]] = _safe_join_value(
                row[detail["label"]]
            )
        rows.append(item)

    matched_period_count = len(shared_periods or ())
    available_period_count = len(available_periods)
    coverage = (
        round(
            matched_period_count
            / available_period_count
            * 100,
            1,
        )
        if available_period_count
        else 0.0
    )
    if not rows:
        if keys:
            raise ValueError("No matching rows. Check column order, case and filters, or keep unmatched records.")
        if period == "daily":
            raise ValueError("No shared dates match all selected datasets. Check the date columns and filters, or choose Monthly to compare whole months.")
        raise ValueError(
            "The selected datasets have no shared month-year periods after "
            "date normalization. Choose datasets with overlapping dates or "
            "use a wider date range."
        )

    if keys or join_type != "inner":
        labels = ([period] if has_date else []) + key_labels
        decision_context = (
            f"Joined {len(dataset_frames)} datasets ({join_type}) by {', '.join(labels)} using {clean_aggregation_type} aggregation. "
            f"{matched_period_count} of {available_period_count} groups shared by all sources. Saved {len(rows)} rows."
        )
    else:
        latest = rows[-1]
        latest_values = "; ".join(f"{detail['label']}: {latest.get(detail['label'])}" for detail in details)
        column_summary = ", ".join(detail["label"] for detail in details)
        decision_context = (
            f"Joined evidence from {len(dataset_frames)} datasets on normalized "
            f"{'calendar dates' if period == 'daily' else 'month-year periods'} using {clean_aggregation_type} "
            f"aggregation. Shared periods: {matched_period_count} of "
            f"{available_period_count} available ({coverage}%). Columns: "
            f"{column_summary}. Latest shared period ({latest['period']}): "
            f"{latest_values}."
        )

    return {
        "join_version": JOIN_RESULT_VERSION,
        "dimension_filters": [{"dataset_id": int(selection["dataset_id"]), **selection["dimension_filter"]}
                              for selection in ordered_selections if selection.get("dimension_filter") is not None],
        "primary_dataset_id": canonical_primary_dataset_id,
        "dataset_ids": [
            int(selection["dataset_id"])
            for selection in ordered_selections
        ],
        "join_key": "columns" if not has_date else "date_and_columns" if keys else "normalized_date",
        "join_type": join_type,
        **({"key_columns": key_labels} if keys else {}),
        "period": period,
        "aggregation_type": clean_aggregation_type,
        "start_date": effective_start_date,
        **({"end_date": end_date} if end_date else {}),
        "period_filter": period_filter or "all",
        "matched_period_count": matched_period_count,
        "available_period_count": available_period_count,
        "coverage_percent": coverage,
        "datasets": details,
        "rows": rows,
        "decision_context": decision_context,
        **({"group_series": group_series, "group_period_values": group_period_values} if group_comparison else {}),
    }
