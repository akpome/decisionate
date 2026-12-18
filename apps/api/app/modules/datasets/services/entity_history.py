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
from app.modules.datasets.services.numeric import is_identifier_column
from app.modules.datasets.services.summary_query import is_summary_dataframe

LEGACY_SUMMARY_MESSAGE = (
    "This is an older entity summary, not dated source history. "
    "Rebuild it from the original datasets in Entity Matching before using it for analysis."
)

LINKED_COLUMNS = ("record_date", "identity", "source_dataset", "match_status")
LINEAGE_COLUMNS = ("source_dataset_id", "source_row", "canonical_entity_key", "canonical_name")
PURCHASE_KEYS = ("order_id", "order_number", "purchase_id", "transaction_id", "receipt_id", "sale_id", "invoice_id")
RESERVED_TOTAL_NAMES = {*LINKED_COLUMNS, *LINEAGE_COLUMNS, "date", "source", "match status", "matched name"}


def entity_record_dates(series):
    return _parse_dates(series, reference_year=_infer_explicit_year(series))


def entity_date_ranges(frame, columns):
    ranges = {}
    for column in columns:
        dates = entity_record_dates(frame[column]).dropna()
        ranges[column] = {"start": None if dates.empty else str(dates.min().date()),
                          "end": None if dates.empty else str(dates.max().date())}
    return ranges


def select_entity_date_rows(frames, date_columns, start_date=None, end_date=None):
    """Select original row positions without changing source records or their metric definitions."""
    if start_date is None and end_date is None:
        return {}, date_columns, []
    from app.modules.datasets.services.metric_selection import build_metric_selection_profile

    positions, resolved, warnings = {}, {}, []
    for dataset, frame in frames:
        columns = [field["column"] for field in build_metric_selection_profile(dataset, frame)["fields"] if field["role"] == "time"]
        column = date_columns.get(str(dataset.id)) or next(iter(columns), None)
        if column not in columns:
            raise ValueError(f"Choose a valid record date column for {dataset.file_name} before filtering by date.")
        dates = entity_record_dates(frame[column])
        mask = dates.notna()
        if start_date is not None:
            mask &= dates.ge(pd.Timestamp(start_date))
        if end_date is not None:
            mask &= dates.le(pd.Timestamp(end_date))
        if not mask.any():
            raise ValueError(f"{dataset.file_name} has no records in the selected dates. Choose a range containing records from every source.")
        positions[dataset.id] = [index for index, included in enumerate(mask) if included]
        resolved[str(dataset.id)] = column
        if dates.isna().any():
            warnings.append(f"{dataset.file_name}: {int(dates.isna().sum()):,} records without valid dates were excluded from the selected period.")
    return positions, resolved, warnings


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
        if (name.casefold() in RESERVED_TOTAL_NAMES
                or re.match(r"^(source|metric)_\d+__", name, re.I) or name.startswith("__")):
            raise ValueError(f"{name}: choose a total name that differs from the identity and source fields.")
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


def build_linked_entity_history(frames, resolution, canonical_ids, metric_columns, date_columns, *, metric_totals=(), row_positions=None):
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
        positions = (row_positions or {}).get(dataset.id)
        def selected_rows(values):
            return (values if positions is None else values.iloc[positions]).reset_index(drop=True)

        block = selected_rows(original).rename(columns=raw_alias).copy()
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
        block["record_date"] = selected_rows(entity_record_dates(original[date_column])) if date_column else pd.NaT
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
            block[alias] = selected_rows(prepared[key])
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
        source_rows = positions if positions is not None else range(len(original))
        block["source_row"] = [str(index + 1) for index in source_rows]
        entities = [member_lookup.get((int(dataset.id), index)) for index in source_rows]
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


def compact_linked_entity_history(history, contract, key_columns, entity_type):
    """Stack matched records like a merge, exposing only shared analytical columns.

    Keep record lineage and purchase references private to linked analyses.
    The source-specific aliases from the original builder are temporary: each
    confirmed total takes its value from the column belonging to that row's
    source. Nothing is aggregated or duplicated while stacking records.
    """
    compact = history.loc[:, [column for column in LINKED_COLUMNS if column != "identity"]].copy()
    compact["record_date"] = pd.to_datetime(compact["record_date"]).dt.strftime("%Y-%m-%d")
    compact["identity"] = pd.Series(pd.NA, index=history.index, dtype="string")
    for source, columns in key_columns.items():
        mask = history["source_dataset_id"].eq(source)
        compact.loc[mask, "identity"] = history.loc[mask, f"source_{source}__{columns[0]}"].astype("string")

    fields = [{"column": column, "role": "time" if column == "record_date" else "dimension",
               "status": "available", "registry": None, "reason": "Matched source record"}
              for column in LINKED_COLUMNS]
    descriptors, mappings = {}, []
    for total in contract.get("metric_totals", []):
        name = total["name"]
        compact[name] = float("nan")
        for source, column in total["columns"].items():
            mask = history["source_dataset_id"].eq(source)
            compact.loc[mask, name] = pd.to_numeric(history.loc[mask, column], errors="coerce").astype(float)
        descriptors[name] = {"columnKey": name, "label": name, "aggregation": "SUM",
                             "unit": total["unit"], "currency": total["currency"], "components": [],
                             "reason": "Combined equivalent source measures"}
        fields.append({"column": name, "role": "metric", "status": "recommended", "registry": None,
                       "reason": "Combined equivalent source measures", "score": 1, "confidence": 1})
        mappings.append({**total, "columns": dict.fromkeys(total["columns"], name)})

    # Customer retention must still be able to identify individual purchases,
    # and product rankings must still check recognizable duplicate references.
    purchases = {}
    for source, columns in key_columns.items():
        prefix = f"source_{source}__"
        excluded = {*columns, contract["date_columns"].get(source)}
        references = [column for column in history if column.startswith(prefix)
                      and column[len(prefix):] not in excluded
                      and (re.sub(r"[^a-z0-9]+", "_", column[len(prefix):].lower()).strip("_") in PURCHASE_KEYS
                           or (entity_type == "customer" and is_identifier_column(column[len(prefix):])))]
        purchases[source] = references
    internal = [*LINEAGE_COLUMNS, *(column for columns in purchases.values() for column in columns)]
    public = [*LINKED_COLUMNS, *descriptors]
    compact = pd.concat([compact.loc[:, public], history.loc[:, internal]], axis=1)
    compact = compact.sort_values("record_date", kind="stable", na_position="last").reset_index(drop=True)
    policy = {"descriptors": descriptors, "selected": list(descriptors), "policy_version": 1}
    compact.attrs[FRAME_POLICY_KEY] = policy
    return compact, {**contract, "version": 2, "fields": fields, "policy": policy,
                     "metric_totals": mappings, "public_columns": public, "purchase_columns": purchases}


def public_linked_entity_columns(contract):
    """Keep previously saved compact matches compatible without rewriting their files."""
    columns = contract.get("public_columns")
    return None if columns is None else [column for column in columns if column != "canonical_name"]


def public_linked_entity_history(dataframe, contract):
    """Project the analytical dataset without exposing internal record references."""
    columns = public_linked_entity_columns(contract)
    if columns is None:
        return dataframe  # Older linked datasets retain their saved schema.
    return dataframe.loc[:, columns].copy()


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
            cache_key = (source, column)
            if cache_key not in cached_subtotals:
                source_rows = history.loc[indexes, ["canonical_entity_key", column]]
                values = pd.to_numeric(source_rows[column], errors="coerce").replace([float("inf"), -float("inf")], float("nan"))
                group = values.groupby(source_rows["canonical_entity_key"], sort=False)
                cached_subtotals[cache_key] = group.sum(min_count=1).where(group.count().eq(group.size()))
            subtotals[source] = cached_subtotals[cache_key]
        # A partial sum must not look like a complete cross-source total.
        totals = pd.DataFrame(subtotals, index=keys).sum(axis=1, min_count=len(mapping["columns"]))
        for row, value in zip(rows, totals):
            row["values"].append(float(value) if math.isfinite(value) else None)
    return {"metrics": [{key: mapping[key] for key in ("name", "unit", "currency")} for mapping in mappings],
            "rows": rows, "limited": len(entities) > limit}


def linked_entity_source_summary(history, mappings, limit=100):
    """Summarize the saved records, including identities found in only one source."""
    entities = history[["canonical_entity_key", "canonical_name"]].dropna(subset=["canonical_entity_key"])
    entities = entities.drop_duplicates("canonical_entity_key")
    rows = {key: {"canonical_key": key, "name": name, "metrics": []}
            for key, name in entities.head(limit).itertuples(index=False, name=None)}
    sample = history.loc[history["canonical_entity_key"].isin(rows)]
    for mapping in mappings:
        for source, column in mapping["columns"].items():
            source_rows = sample.loc[sample["source_dataset_id"].eq(source)]
            values = pd.to_numeric(source_rows[column], errors="coerce").replace([float("inf"), -float("inf")], float("nan"))
            grouped = values.groupby(source_rows["canonical_entity_key"], sort=False)
            # Do not present a subtotal with missing amounts as a complete total.
            for key, value in grouped.sum(min_count=1).where(grouped.count().eq(grouped.size())).items():
                if pd.notna(value) and math.isfinite(float(value)):
                    rows[key]["metrics"].append({"label": mapping["name"], "value": float(value), "aggregation": "SUM",
                        "unit": mapping["unit"], "currency": mapping["currency"], "source_dataset_id": source, "source_column": column})
    sources = history[["source_dataset_id", "source_dataset"]].drop_duplicates("source_dataset_id")
    linked = int(history["match_status"].eq("Linked").sum())
    return {
        "identity_count": len(entities), "linked_row_count": linked, "unlinked_row_count": len(history) - linked,
        "summary": list(rows.values()),
        "datasets": [{"id": int(source), "file_name": name} for source, name in sources.itertuples(index=False, name=None)],
        "totals": [{"name": item["name"], "columns": item["columns"]} for item in mappings],
    }


def entity_history_profile(dataframe, contract, objective="general_business"):
    public = public_linked_entity_columns(contract)
    fields = [deepcopy(field) for field in contract["fields"]
              if field["column"] in dataframe and (public is None or field["column"] in public)]
    for field in fields:
        series = dataframe[field["column"]]
        field.setdefault("completeness", float(series.notna().mean()) if len(series) else 0)
        field.setdefault("distinct_count", 0)
        field.setdefault("unique_ratio", 0)
        field.setdefault("score", 0)
        field.setdefault("confidence", 0)
        field.setdefault("exclusion_reason", None)
    selected = [key for key in contract["policy"]["selected"] if key in dataframe]
    return {"version": 1, "source_type": "entity_matching", "objective": objective,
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
