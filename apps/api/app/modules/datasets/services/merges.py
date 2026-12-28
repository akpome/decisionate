"""Stack explicitly paired dataset columns without aggregating or dropping rows."""

import re

import numpy as np
import pandas as pd
from pandas.api.types import is_bool_dtype, is_numeric_dtype

from app.infrastructure.ingestion_limits import check_dataframe_size, check_table_shape
from app.modules.datasets.schemas import DatasetMergeRequest, DatasetMergeSource, DatasetMergeValueMapping, DatasetMergeValuePair
from app.modules.datasets.services.dimension_filters import dimension_value

SOURCE_DATASET = "source_dataset"
TIME_SUFFIX = r"(?:[ T](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?"
YEAR_FIRST = r"(?P<year>\d{4})(?P<sep>[-/])(?P<month>\d{1,2})(?P=sep)(?P<day>\d{1,2})" + TIME_SUFFIX
NUMERIC_DATE = r"(?P<first>\d{1,2})(?P<sep>[-/.])(?P<second>\d{1,2})(?P=sep)(?P<year>\d{4})" + TIME_SUFFIX


def normalize_merge_dates(series: pd.Series, date_order: str, label: str) -> pd.Series:
    text = series.astype("string").str.strip().str.replace(
        r"^(\d{4})(\d{2})(\d{2})(?=$|[ T])", r"\1-\2-\3", regex=True,
    )
    first = text.where(text.str.fullmatch(YEAR_FIRST, na=False)).str.extract(YEAR_FIRST)
    second = text.where(text.str.fullmatch(NUMERIC_DATE, na=False)).str.extract(NUMERIC_DATE)
    month, day = ("second", "first") if date_order == "day_first" else ("first", "second")
    iso = first["year"] + "-" + first["month"].str.zfill(2) + "-" + first["day"].str.zfill(2)
    formatted = second["year"] + "-" + second[month].str.zfill(2) + "-" + second[day].str.zfill(2)
    # Use the calendar date written in the source, even when a timestamp has a UTC offset.
    dates = pd.to_datetime(iso.fillna(formatted), format="%Y-%m-%d", errors="coerce")
    invalid = int((text.notna() & text.ne("") & dates.isna()).sum())
    if invalid:
        raise ValueError(f"{label} has {invalid} unreadable date(s). Check the date column and numeric date order.")
    if len(series) and not dates.notna().any():
        raise ValueError(f"{label} has no dates in the selected column. Choose another date column.")
    return dates.dt.strftime("%Y-%m-%d").astype("string[pyarrow]")


def _selected_columns(frame: pd.DataFrame, source: DatasetMergeSource, columns: list[str], label: str) -> None:
    selected = [source.date_column, *columns]
    if len(set(selected)) != len(selected):
        raise ValueError(f"Use each selected column from {label} only once, including its date column.")
    for name in selected:
        if name not in frame.columns:
            raise ValueError(f"A selected column is missing from {label}. Reopen the merge setup.")
        if not isinstance(frame[name], pd.Series):
            raise ValueError(f"{label} has duplicate selected column names. Rename them in the source file before merging.")


def _pair_types(left: pd.Series, right: pd.Series) -> tuple[pd.Series, pd.Series]:
    # All-null data can adopt the other side's type. For mixed types, text
    # preserves values such as product codes instead of guessing how to coerce them.
    left_empty, right_empty = not left.notna().any(), not right.notna().any()
    left_type = right.dtype if left_empty else left.dtype
    right_type = left.dtype if right_empty else right.dtype
    if is_bool_dtype(left_type) and is_bool_dtype(right_type):
        return left.astype("boolean"), right.astype("boolean")
    if all(is_numeric_dtype(dtype) and not is_bool_dtype(dtype) for dtype in (left_type, right_type)):
        if left_empty:
            left = pd.Series(index=left.index, dtype=right.convert_dtypes().dtype)
        if right_empty:
            right = pd.Series(index=right.index, dtype=left.convert_dtypes().dtype)
        return left, right
    return left.astype("string"), right.astype("string")


def _dimension_tokens(series: pd.Series) -> pd.Series:
    values = series.astype(object).map(dimension_value).astype(object)
    return values.where(values.notna(), None)


def _replace_tokens(values: pd.Series, replacements: dict[str | None, str]) -> pd.Series:
    # Apply each rule to the original token once, so labels cannot cascade.
    return values.map(replacements).where(lambda mapped: mapped.notna(), values).astype("string")


def _map_equivalent_values(
    left: pd.Series, right: pd.Series, mappings: list[DatasetMergeValuePair],
) -> tuple[pd.Series, pd.Series]:
    left_values, right_values = _dimension_tokens(left), _dimension_tokens(right)
    left_names = {item.left_value: item.output_value for item in mappings}
    right_names = {item.right_value: item.output_value for item in mappings}
    left_unique, right_unique = set(left_values.unique()), set(right_values.unique())
    if not left_names.keys() <= left_unique or not right_names.keys() <= right_unique:
        raise ValueError("A paired value is no longer present in its dataset. Check the value mapping.")
    _check_unmatched_values(left_unique, right_unique, left_names.keys(), right_names.keys())
    return _replace_tokens(left_values, left_names), _replace_tokens(right_values, right_names)


def _check_unmatched_values(left, right, left_selected, right_selected):
    if not right.isdisjoint(left_selected) or not left.isdisjoint(right_selected):
        raise ValueError("Values already present in both columns are kept unchanged and cannot be mapped.")


def _map_legacy_values(
    left: pd.Series, right: pd.Series, mappings: list[DatasetMergeValueMapping],
) -> tuple[pd.Series, pd.Series]:
    from_left = mappings[0].side == "left"
    source, target = (left, right) if from_left else (right, left)
    source_values, target_values = _dimension_tokens(source), _dimension_tokens(target)
    replacements = {item.source_value: item.output_value for item in mappings}
    source_unique, target_unique = set(source_values.unique()), set(target_values.unique())
    if not replacements.keys() <= source_unique:
        raise ValueError("A mapped source value is no longer present. Check the value mapping.")
    if not set(replacements.values()) <= target_unique:
        raise ValueError("Choose a target value that exists in the other dataset.")
    _check_unmatched_values(source_unique, target_unique, replacements.keys(), replacements.values())

    # Only rewrite the source side; matching rows keep the target's original label.
    mapped = _replace_tokens(source_values, replacements)
    unchanged = target_values.astype("string")
    return (mapped, unchanged) if from_left else (unchanged, mapped)


def build_merged_dataset(
    left: pd.DataFrame, right: pd.DataFrame, left_name: str, right_name: str, payload: DatasetMergeRequest,
) -> tuple[pd.DataFrame, int]:
    rows = len(left) + len(right)
    check_table_shape(rows, len(payload.columns) + 2)
    if not rows:
        raise ValueError("The selected datasets have no rows to merge.")

    date_name = payload.date_name.strip()
    output_names = [(pair.output_name or "").strip() or pair.left_column for pair in payload.columns]
    headers = [date_name, *output_names, SOURCE_DATASET]
    if any(not name.strip() or re.search(r"[\x00-\x1f\x7f]", name) for name in headers):
        raise ValueError("Enter non-empty column names without control characters.")
    if len({name.strip().casefold() for name in headers}) != len(headers):
        raise ValueError(f"Use a different name for each output column. {SOURCE_DATASET} is reserved.")

    _selected_columns(left, payload.left, [pair.left_column for pair in payload.columns], left_name)
    _selected_columns(right, payload.right, [pair.right_column for pair in payload.columns], right_name)
    left_columns = {date_name: normalize_merge_dates(left[payload.left.date_column], payload.left.date_order, left_name)}
    right_columns = {date_name: normalize_merge_dates(right[payload.right.date_column], payload.right.date_order, right_name)}
    missing_dates = int(left_columns[date_name].isna().sum() + right_columns[date_name].isna().sum())

    for name, pair in zip(output_names, payload.columns):
        if pair.value_mappings:
            map_values = _map_equivalent_values if isinstance(pair.value_mappings[0], DatasetMergeValuePair) else _map_legacy_values
            left_columns[name], right_columns[name] = map_values(
                left[pair.left_column], right[pair.right_column], pair.value_mappings,
            )
        else:
            left_columns[name], right_columns[name] = _pair_types(left[pair.left_column], right[pair.right_column])
    # Categoricals retain the real dataset names without holding a string per row.
    names = list(dict.fromkeys((left_name, right_name)))
    for frame, columns, name in ((left, left_columns, left_name), (right, right_columns, right_name)):
        columns[SOURCE_DATASET] = pd.Series(pd.Categorical.from_codes(
            np.full(len(frame), names.index(name), dtype=np.int8), categories=names,
        ), index=frame.index)
    # Validate mappings against each complete source, even if one of the
    # mapped values only occurs outside the requested window.
    parts = [pd.DataFrame(left_columns), pd.DataFrame(right_columns)]
    if payload.start_date is not None:
        for index, (part, label) in enumerate(zip(parts, (left_name, right_name))):
            included = part[date_name].between(str(payload.start_date), str(payload.end_date))
            if not included.any():
                raise ValueError(f"{label} has no records in the selected dates. Choose a range containing records from both sources.")
            parts[index] = part.loc[included]
        missing_dates = 0
    merged = pd.concat(parts, ignore_index=True)
    check_dataframe_size(merged)
    return merged.sort_values(date_name, kind="stable", na_position="last", ignore_index=True), missing_dates
