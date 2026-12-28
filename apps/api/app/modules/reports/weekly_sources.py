"""Rebuild saved dataset recipes for one weekly report, without changing their stored files."""

from datetime import date

import pandas as pd
from fastapi import HTTPException

from app.modules.correlation.service import authorize_datasets
from app.modules.datasets.schemas import DatasetJoinRequest, DatasetMergeRequest, EntityMatchingRequest
from app.modules.datasets.services.dataset_loader import load_dataframe_from_dataset
from app.modules.datasets.services.entity_history import (
    build_linked_entity_history, compact_linked_entity_history, public_linked_entity_history, select_entity_date_rows,
)
from app.modules.datasets.services.entity_resolution import build_entity_resolution
from app.modules.datasets.services.joins import build_join_dataset_metadata, build_joined_dataset
from app.modules.datasets.services.merges import build_merged_dataset
from app.modules.datasets.services.metric_selection import filter_dataframe_to_selected_metrics, parse_dataset_source_config
from app.modules.datasets.services.source_metadata import connector_dataset_display_name

RECIPES = {
    "merged": ("merge_definition", DatasetMergeRequest),
    "entity_matching": ("entity_matching_definition", EntityMatchingRequest),
    "joined": ("join_definition", DatasetJoinRequest),
}


def _recipe(dataset):
    config = parse_dataset_source_config(dataset)
    field, schema = RECIPES[dataset.source_type]
    try:
        raw = config[field]
        setup = schema.model_validate(raw)
        if isinstance(setup, DatasetMergeRequest):
            ids = [setup.left.dataset_id, setup.right.dataset_id]
        elif isinstance(setup, EntityMatchingRequest):
            ids = setup.dataset_ids
            if not config.get("entity_history") or any(not setup.key_columns.get(str(key)) for key in ids):
                raise ValueError("Incomplete match")
        else:
            ids = [item.dataset_id for item in setup.selections]
            setup.aggregation = raw.get("join_period", "monthly")
        if len(set(ids)) != len(ids) or set(ids) != set(config["derived_from_dataset_ids"]):
            raise ValueError("Invalid source list")
        return setup, ids
    except (KeyError, TypeError, ValueError) as error:
        raise HTTPException(422, f"Reopen and save {dataset.file_name} in Datasets before using it in Weekly Reports.") from error


def weekly_dependencies(db, user, workspace, datasets):
    """Include original inputs in the job's authorization and change checks, not in its metric list."""
    sources = dict(datasets)
    visited, active = set(), set()

    def visit(dataset):
        if dataset.id in visited or dataset.source_type not in RECIPES:
            return
        if dataset.id in active or len(active) >= 32:
            raise HTTPException(422, "Check the source datasets for a circular or overly deep combination.")
        active.add(dataset.id)
        _, ids = _recipe(dataset)
        missing = set(ids) - sources.keys()
        if missing:
            sources.update(authorize_datasets(db, user, workspace, missing))
        for key in ids:
            visit(sources[key])
        active.remove(dataset.id)
        visited.add(dataset.id)

    for root in datasets.values():
        visit(root)
    return sources


def _matched(frames, setup, end, config):
    positions, dates, _ = select_entity_date_rows(frames, setup.date_columns, end_date=end)
    resolution = build_entity_resolution(frames, setup.entity_type, setup.key_columns, setup.approved_match_keys,
                                         row_positions=positions)
    # Report-only IDs: do not create canonical entities or overwrite reviewed identities.
    ids = {item["canonical_key"]: item["canonical_key"] for item in resolution["entities"]}
    history, contract, _ = build_linked_entity_history(
        frames, resolution, ids, setup.metric_columns, dates,
        metric_totals=[item.model_dump() for item in setup.metric_totals], row_positions=positions,
    )
    history, contract = compact_linked_entity_history(history, contract, setup.key_columns, setup.entity_type)
    saved = config["entity_history"]
    if any(contract.get(key) != saved.get(key) for key in ("metric_totals", "date_columns", "purchase_columns")):
        raise ValueError("The matching columns or measures changed.")
    return history


def _joined(frames, setup, end):
    result = build_joined_dataset(
        [(source, frame, build_join_dataset_metadata(source, frame)) for source, frame in frames],
        [item.model_dump() for item in setup.selections], aggregation=setup.aggregation,
        aggregation_type=setup.aggregation_type, join_type=setup.join_type, end_date=str(end) if end else None,
    )
    frame = pd.DataFrame(result["rows"])
    for key in result.get("key_columns", []):
        frame[key] = frame[key].astype("string")
    return frame


class WeeklySources:
    """Reuse rebuilt frames across metrics, current/prior comparisons and projections."""

    def __init__(self, datasets, end):
        self.datasets = datasets
        self.end = date.fromisoformat(end) if end else None
        self.frames = {}

    def _rebuild(self, dataset):
        setup, ids = _recipe(dataset)
        frames = [(self.datasets[key], self.load(self.datasets[key], apply_metric_selection=False)) for key in ids]
        if isinstance(setup, DatasetMergeRequest):
            # The weekly calendar replaces the snapshot bounds. Keep the original
            # column pairs, value mappings and date parsing rules.
            (left, first), (right, second) = frames
            frame, _ = build_merged_dataset(first, second, connector_dataset_display_name(left),
                                             connector_dataset_display_name(right),
                                             setup.model_copy(update={"start_date": None, "end_date": None}))
            if self.end:
                frame = frame.loc[frame[setup.date_name.strip()] <= str(self.end)].reset_index(drop=True)
            return frame
        if isinstance(setup, EntityMatchingRequest):
            return _matched(frames, setup, self.end, parse_dataset_source_config(dataset))
        return _joined(frames, setup, self.end)

    def load(self, dataset, apply_metric_selection=True, *, include_linked_lineage=False):
        if dataset.source_type not in RECIPES:
            return load_dataframe_from_dataset(dataset, apply_metric_selection=apply_metric_selection,
                                               include_linked_lineage=include_linked_lineage)
        if dataset.id not in self.frames:
            try:
                self.frames[dataset.id] = self._rebuild(dataset)
            except (ValueError, KeyError, TypeError) as error:
                raise HTTPException(422, f"Could not refresh {dataset.file_name}. Check the source columns, dates and mappings in Datasets.") from error
        frame = self.frames[dataset.id]
        if dataset.source_type == "entity_matching" and not include_linked_lineage:
            frame = public_linked_entity_history(frame, parse_dataset_source_config(dataset)["entity_history"])
        if apply_metric_selection:
            return filter_dataframe_to_selected_metrics(dataset, frame)
        return frame.copy(deep=False)
