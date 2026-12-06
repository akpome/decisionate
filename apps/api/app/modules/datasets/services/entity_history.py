"""Dated, source-separated records for resolved customers and products."""

from copy import deepcopy
import json
import math
import re
from types import SimpleNamespace

import pandas as pd

from app.modules.datasets.services.curated_metric_analytics import aggregate_metric, frame_policy
from app.modules.datasets.services.joins import _infer_explicit_year, _parse_dates
from app.modules.datasets.services.metric_policy import FRAME_POLICY_KEY
from app.modules.datasets.services.summary_query import is_summary_dataframe

LEGACY_SUMMARY_MESSAGE = (
    "This is an older entity summary, not dated source history. "
    "Rebuild it from the original datasets in Entity Matching before using it for analysis."
)


def _linked_source_metrics(dataset, original, columns, *, minimum_values=2):
    # The report catalog uses the metric profiler, which also reads linked history.
    from app.modules.datasets.services.metric_selection import parse_dataset_source_config
    from app.modules.reports.catalog import prepare_report_source, report_metric_catalog

    config = parse_dataset_source_config(dataset)
    config["selected_metric_columns"] = columns
    view = SimpleNamespace(id=dataset.id, source_type=dataset.source_type,
                           file_name=dataset.file_name, source_config=json.dumps(config))
    view, prepared = prepare_report_source(view, original)
    catalog = report_metric_catalog(view, prepared, minimum_values=minimum_values)
    policy = frame_policy(prepared)
    descriptors = deepcopy(policy["descriptors"]) if policy else {}
    for metric in catalog["metrics"]:
        key = metric["metric_key"]
        if key not in descriptors:
            descriptors[key] = {"columnKey": key, "aggregation": metric["aggregation"].upper(),
                                "unit": metric["unit"], "currency": metric["currency"],
                                "reason": metric["definition"], "components": []}
    return view, prepared, catalog, descriptors


def _resolve_metric_totals(mappings, eligible):
    resolved = []
    names = set()
    for mapping in mappings:
        name = mapping["name"].strip()
        if not name or name.casefold() in names:
            raise ValueError("Give each combined total a different name.")
        names.add(name.casefold())
        sources = mapping["columns"]
        if len(sources) < 2:
            raise ValueError(f"{name}: choose a column from at least two datasets.")
        columns = {source: f"metric_{source}__{key}" for source, key in sources.items()}
        entries = [eligible.get(key) for key in columns.values()]
        if any(not entry or entry["aggregation"] != "SUM" or entry.get("operation") for entry in entries):
            raise ValueError(f"{name}: choose selected metrics that can be added, such as units sold or sales amounts.")
        units = {entry["unit"] for entry in entries}
        if len(units) != 1:
            raise ValueError(f"{name}: all selected columns must use the same unit.")
        unit = units.pop()
        currency = None
        if unit == "currency":
            currencies = {str(entry.get("currency") or "").strip().upper() for entry in entries}
            if len(currencies) != 1 or not re.fullmatch(r"[A-Z]{3}", next(iter(currencies))):
                raise ValueError(f"{name}: each selected column must have the same recorded currency.")
            currency = currencies.pop()
        resolved.append({"name": name, "unit": unit, "currency": currency, "columns": columns})
    return resolved


def validate_linked_metric_totals(frames, metric_columns, mappings):
    eligible = {}
    for dataset, original in frames:
        source = str(dataset.id)
        picks = {mapping["columns"][source] for mapping in mappings if source in mapping["columns"]}
        if not picks:
            continue
        selected = [column for column in metric_columns[source] if column in picks]
        _, _, catalog, descriptors = _linked_source_metrics(dataset, original, selected, minimum_values=1)
        eligible.update({f"metric_{source}__{item['metric_key']}": descriptors[item["metric_key"]] for item in catalog["metrics"]})
    _resolve_metric_totals(mappings, eligible)


def build_linked_entity_history(frames, resolution, canonical_ids, metric_columns, date_columns, *, metric_totals=()):
    from app.modules.datasets.services.metric_selection import build_metric_selection_profile

    member_lookup = {(int(member["dataset_id"]), int(member["row_number"])): entity
                     for entity in resolution["entities"] for member in entity["records"]}
    blocks, fields, descriptors, selected, warnings = [], [], {}, [], []
    resolved_dates = {}
    for dataset, original in frames:
        if is_summary_dataframe(original):
            raise ValueError(f"{dataset.file_name} contains aggregated history. Use source-level records for entity matching.")
        dataset_key = str(dataset.id)
        raw_alias = {str(column): f"source_{dataset.id}__{column}" for column in original}
        block = original.reset_index(drop=True).rename(columns=raw_alias).copy()
        block.attrs = {}
        view, prepared, catalog, source_descriptors = _linked_source_metrics(
            dataset, original, metric_columns.get(dataset_key, []), minimum_values=1 if metric_totals else 2,
        )
        profile = build_metric_selection_profile(view, original)
        available_dates = catalog["date_columns"]
        date_column = date_columns.get(dataset_key) or next(iter(available_dates), None)
        if date_column and date_column not in available_dates:
            raise ValueError(f"Choose a valid date column for {dataset.file_name}.")
        resolved_dates[dataset_key] = date_column
        block["record_date"] = (_parse_dates(original[date_column], reference_year=_infer_explicit_year(original[date_column]))
                                .reset_index(drop=True) if date_column else pd.NaT)
        if not date_column:
            warnings.append(f"{dataset.file_name}: no date column; these records cannot be used in time-based analysis.")
        for field in profile["fields"]:
            fields.append({**field, "column": raw_alias[field["column"]],
                           "role": "dimension" if field["role"] == "time" else ("technical" if field["role"] in {"metric", "derived_metric"} else field["role"]),
                           "status": "excluded" if field["role"] in {"metric", "derived_metric"} else field["status"]})

        metric_alias = {str(column): f"metric_{dataset.id}__{column}" for column in prepared}
        needed = {metric["metric_key"] for metric in catalog["metrics"]}
        selected.extend(metric_alias[metric["metric_key"]] for metric in catalog["metrics"])
        for key in list(needed):
            needed.update(source_descriptors[key].get("components", []))
        for key in sorted(needed):
            if key not in prepared:
                continue
            alias = metric_alias[key]
            block[alias] = prepared[key].reset_index(drop=True)
            if key in source_descriptors:
                entry = source_descriptors[key]
                descriptors[alias] = {**entry, "columnKey": alias,
                                      "components": [metric_alias[c] for c in entry.get("components", [])],
                                      "source_dataset_id": dataset_key,
                                      "source_column": key,
                                      "label": f"{dataset.file_name} (#{dataset.id}) / {key.replace('_', ' ')}"}
            fields.append({"column": alias, "role": "metric" if alias in selected else "technical",
                           "status": "recommended" if alias in selected else "excluded", "registry": None,
                           "reason": f"{dataset.file_name}: {key}", "score": 1, "confidence": 1})
        for issue in catalog["metric_issues"]:
            if issue.get("metric_key"):
                warnings.append(f"{dataset.file_name} / {issue['metric_key']}: {issue['code']}. Original values are retained.")
        block["source_dataset_id"] = dataset_key
        block["source_dataset"] = str(dataset.file_name)
        block["source_type"] = str(dataset.source_type or "csv")
        block["source_row"] = [str(index + 1) for index in range(len(original))]
        entities = [member_lookup.get((int(dataset.id), index)) for index in range(len(original))]
        block["canonical_entity_id"] = [str(canonical_ids[entity["canonical_key"]]) if entity else None for entity in entities]
        block["canonical_entity_key"] = [entity["canonical_key"] if entity else None for entity in entities]
        block["canonical_name"] = [entity["display_name"] if entity else None for entity in entities]
        block["match_status"] = ["Linked" if entity and entity["source_count"] > 1 else "Unlinked" for entity in entities]
        blocks.append(block)
    history = pd.concat(blocks, ignore_index=True)
    metadata = [{"column": column, "role": "time" if column == "record_date" else "dimension",
                 "status": "available", "registry": None, "reason": "Source record lineage"}
                for column in ("record_date", "source_dataset_id", "source_dataset", "source_type", "source_row",
                               "canonical_entity_id", "canonical_entity_key", "canonical_name", "match_status")]
    contract = {"version": 1, "fields": metadata + fields, "date_columns": resolved_dates,
                "policy": {"descriptors": descriptors, "selected": selected, "policy_version": 1}}
    if metric_totals:
        contract["metric_totals"] = _resolve_metric_totals(metric_totals, {key: descriptors[key] for key in selected})
    metadata_columns = [field["column"] for field in metadata]
    history = history.loc[:, metadata_columns + [column for column in history if column not in metadata_columns]]
    history.attrs[FRAME_POLICY_KEY] = contract["policy"]
    return history, contract, list(dict.fromkeys(warnings))


def linked_entity_totals(history, mappings, limit=100):
    if not mappings:
        return None
    matched = history["match_status"].eq("Linked") & history["canonical_entity_key"].notna()
    entities = history.loc[matched, ["canonical_entity_key", "canonical_name"]].drop_duplicates("canonical_entity_key").head(limit + 1)
    rows = entities.head(limit).rename(columns={"canonical_entity_key": "canonical_key", "canonical_name": "name"}).to_dict("records")
    keys = pd.Index([row["canonical_key"] for row in rows])
    eligible = matched & history["canonical_entity_key"].isin(keys)
    sources = history.loc[eligible, "source_dataset_id"]
    source_indexes = sources.groupby(sources, sort=False).groups
    cached_subtotals = {}
    for row in rows:
        row["values"] = []
    for mapping in mappings:
        subtotals = {}
        for source, column in mapping["columns"].items():
            indexes = source_indexes.get(source)
            if indexes is None or column not in history:
                continue
            if column not in cached_subtotals:
                source_rows = history.loc[indexes, ["canonical_entity_key", column]]
                values = pd.to_numeric(source_rows[column], errors="coerce").replace([float("inf"), -float("inf")], float("nan"))
                group = values.groupby(source_rows["canonical_entity_key"], sort=False)
                cached_subtotals[column] = group.sum(min_count=1).where(group.count().eq(group.size()))
            subtotals[source] = cached_subtotals[column]
        # A partial sum must not look like a complete cross-source total.
        totals = pd.DataFrame(subtotals, index=keys).sum(axis=1, min_count=len(mapping["columns"]))
        for row, value in zip(rows, totals):
            row["values"].append(float(value) if math.isfinite(value) else None)
    return {"metrics": [{key: mapping[key] for key in ("name", "unit", "currency")} for mapping in mappings],
            "rows": rows, "limited": len(entities) > limit}


def entity_history_profile(dataframe, contract):
    fields = [deepcopy(field) for field in contract["fields"] if field["column"] in dataframe]
    for field in fields:
        series = dataframe[field["column"]]
        field.setdefault("completeness", float(series.notna().mean()) if len(series) else 0)
        field.setdefault("distinct_count", 0)
        field.setdefault("unique_ratio", 0)
        field.setdefault("score", 0)
        field.setdefault("confidence", 0)
        field.setdefault("exclusion_reason", None)
    selected = [key for key in contract["policy"]["selected"] if key in dataframe]
    return {"version": 1, "source_type": "entity_matching", "objective": "general_business",
            "fields": fields, "recommended_metric_columns": selected, "available_metric_columns": selected,
            "ambiguous_metric_columns": [], "advanced_metric_columns": [],
            "dimension_columns": [field["column"] for field in fields if field["role"] == "dimension"],
            "time_columns": [field["column"] for field in fields if field["role"] == "time"],
            "excluded_columns": [field["column"] for field in fields if field["status"] == "excluded"]}


def summarize_linked_entities(history, limit=100):
    """Summarize the selected metrics by entity and source."""
    policy = frame_policy(history)
    if not policy or not policy["selected"]:
        return []
    results = []
    for key, rows in history.groupby("canonical_entity_key", sort=False):
        if len(results) >= limit:
            break
        rows = rows.sort_values("record_date")
        values = []
        for metric in policy["selected"]:
            entry = policy["descriptors"][metric]
            value = aggregate_metric(rows, entry)
            if value is not None:
                values.append({"label": entry["label"], "value": value, "aggregation": entry["aggregation"],
                               "unit": entry["unit"], "currency": entry.get("currency"),
                               "source_dataset_id": entry["source_dataset_id"], "source_column": entry["source_column"]})
        results.append({"canonical_key": key, "name": rows["canonical_name"].iloc[0], "metrics": values})
    return results
