"""Run the app's calculation services for the browser capture fixtures."""

import json
import sys
from datetime import date, timedelta

from app.modules.budget_planner.schemas import BudgetDefinition
from app.modules.budget_planner.service import build_plan
from app.modules.datasets.schemas import DatasetMergeRequest, DatasetRelationshipRequest
from app.modules.datasets.services.merges import build_merged_dataset
from app.modules.datasets.services.relationships import build_dataset_relationship
from app.modules.datasets.services.serialization import dataframe_to_json_records
from app.modules.forecasting.services import generate_forecast
from app.modules.performance.growth_schemas import definition_adapter
from app.modules.performance.growth_service import calculate_growth
from app.modules.performance.service import calculate
from app.modules.reports.intelligence import build_intelligence
from app.modules.reports.schemas import ReportDefinition, WeeklyReportSettings
from app.modules.reports.service import build_report
from app.modules.reports.metric_targets import assess_weekly_targets

from verify_examples import MONDAY_ANCHOR, add_shop_comparisons, attribution_reports, shop_files, uploaded


def main(fixture):
    inputs = {item["id"]: uploaded(item["pack"], item["file"], item["id"]) for item in fixture["datasets"]}
    definition = fixture["definition"]
    kind = fixture["kind"]
    if kind == "attribution":
        _, recorded, modeled = attribution_reports(MONDAY_ANCHOR)
        return {"Recorded": recorded, "Modeled": modeled}
    if kind == "join":
        from types import SimpleNamespace
        import pandas as pd
        from fastapi.encoders import jsonable_encoder
        from app.modules.datasets.schemas import DatasetJoinRequest
        from app.modules.datasets.router import build_dataset_details_response
        from app.modules.datasets.services.join_cache import build_join_definition
        from app.modules.datasets.services.joins import build_join_dataset_metadata, build_joined_dataset

        request = DatasetJoinRequest.model_validate(definition)
        frames = [(dataset, frame, build_join_dataset_metadata(dataset, frame)) for dataset, frame in inputs.values()]
        arguments = ([selection.model_dump() for selection in request.selections],
                     str(request.start_date) if request.start_date else None, request.period_filter,
                     request.aggregation, request.aggregation_type)
        end = str(request.end_date) if request.end_date else None
        result = build_joined_dataset(frames, *arguments, end_date=end, join_type=request.join_type)
        history = pd.DataFrame(result["rows"])
        name = request.dataset_name + ".parquet"
        config = {"standalone_join": True, "join_definition": {**build_join_definition(*arguments, end_date=end, join_type=request.join_type), "join_period": result["period"]},
                  "derived_from_dataset_ids": result["dataset_ids"], "stored_file_format": "parquet",
                  "ingestion_mode": "joined_dataset", "join_metric_sources": {
                      column["label"]: column["dataset_id"] for column in result["datasets"] if column["column_type"] == "numeric"}}
        dataset = SimpleNamespace(id=97, user_id="practice-owner", workspace_id="practice-owner", source_type="joined",
                                  file_name=name, file_path=name, row_count=len(history), column_count=len(history.columns),
                                  created_at=None, source_config=json.dumps(config))
        details = build_dataset_details_response(dataset, history, chart_limit=None, include_ai_analysis=False)
        return jsonable_encoder({"result": {**result, "derived_dataset_id": dataset.id}, "details": details})
    if kind == "merge":
        request = DatasetMergeRequest.model_validate(definition)
        left, left_frame = inputs[request.left.dataset_id]
        right, right_frame = inputs[request.right.dataset_id]
        frame, missing_dates = build_merged_dataset(left_frame, right_frame, left.file_name, right.file_name, request)
        numeric_columns = frame.select_dtypes("number").columns.tolist()
        return dict(row_count=len(frame), column_count=len(frame.columns), missing_date_rows=missing_dates,
                    columns=frame.columns.tolist(), date_columns=[request.date_name], numeric_columns=numeric_columns,
                    metrics=[{"column": column, "total": float(frame[column].sum())} for column in numeric_columns],
                    preview=dataframe_to_json_records(frame.head(10)))
    if kind == "linked-dashboard":
        from types import SimpleNamespace
        from fastapi.encoders import jsonable_encoder
        from app.modules.datasets.router import build_dataset_details_response
        from app.modules.datasets.services.entity_history import build_linked_entity_history, compact_linked_entity_history, select_entity_date_rows
        from app.modules.datasets.services.entity_resolution import build_entity_resolution
        from app.modules.performance.linked_analysis import product_date_coverage

        frames = list(inputs.values())
        keys = {str(dataset.id): ["sku"] for dataset, _ in frames}
        row_positions, date_columns, _ = select_entity_date_rows(
            frames, dict.fromkeys(keys, "date"), definition.get("start_date"), definition.get("end_date"),
        )
        resolution = build_entity_resolution(frames, "product", keys, approved_match_keys=[], row_positions=row_positions)
        identities = {entity["canonical_key"]: index for index, entity in enumerate(resolution["entities"], 1)}
        totals = [{"name": name, "columns": dict.fromkeys(keys, column)} for name, column in (("Units sold", "quantity"), ("Net sales", "net_sales"))]
        name = definition.get("dataset_name") or "linked-products-9-10"
        if not name.lower().endswith(".parquet"):
            name += ".parquet"
        saved_definition = {"dataset_ids": [dataset.id for dataset, _ in frames], "entity_type": "product",
                            "dataset_name": name, "key_columns": keys,
                            "date_columns": date_columns, "metric_totals": totals,
                            "start_date": definition.get("start_date"), "end_date": definition.get("end_date"),
                            "confirm_distinct_records": True, "approved_match_keys": []}
        history, contract, _ = build_linked_entity_history(frames, resolution, identities,
            {key: ["quantity", "net_sales"] for key in keys}, date_columns, metric_totals=totals, row_positions=row_positions)
        history, contract = compact_linked_entity_history(history, contract, keys, "product")
        dataset = SimpleNamespace(id=98, user_id="practice-owner", workspace_id="practice-owner", source_type="entity_matching",
            file_name=name, file_path=name, row_count=len(history),
            column_count=len(contract["public_columns"]), created_at=None, source_config=json.dumps({"entity_type": "product", "entity_history": contract,
                "ingestion_mode": "entity_matching", "derived_from_dataset_ids": [dataset.id for dataset, _ in frames],
                "canonical_entity_count": len(identities), "matched_row_count": resolution["matched_row_count"],
                "unmatched_row_count": resolution["unmatched_row_count"],
                "entity_matching_definition": saved_definition,
                "selected_metric_columns": contract["policy"]["selected"], "stored_file_format": "parquet"}))
        if definition.get("kind") == "product_sales":
            return calculate_growth({dataset.id: (dataset, history)}, definition_adapter.validate_python(definition))
        details = build_dataset_details_response(dataset, history, chart_limit=None, include_ai_analysis=False)
        return jsonable_encoder({**details, "product_date_coverage": product_date_coverage(dataset, history)})
    if kind == "relationship":
        return build_dataset_relationship(list(inputs.values()), DatasetRelationshipRequest.model_validate(definition).model_dump())
    if kind == "weekly-forecast":
        from unittest.mock import patch
        from types import SimpleNamespace
        from app.modules.reports.weekly_tools import attach_weekly_tools
        (dataset, frame), = inputs.values()
        tool = dict(kind="forecast", setup_id="orders", source_ids=[dataset.id])
        end = MONDAY_ANCHOR - timedelta(days=1)
        report = dict(definition=dict(weekly_tools=[tool], metrics=[], reporting_timezone="UTC"),
                      weekly_report=True, window=dict(start=str(end - timedelta(days=6)), end=str(end)),
                      intelligence=dict(reporting_timezone="UTC"), recommendations=[], metrics=[], findings=[])
        with (patch("app.modules.reports.weekly_tools.resolve_selection", return_value=(tool, definition)),
              patch("app.modules.reports.weekly_forecast.authorize_datasets", return_value={dataset.id: dataset}),
              patch("app.modules.forecasting.router.load_forecast_dataframe", return_value=frame)):
            attach_weekly_tools(SimpleNamespace(cross_dataset_report=report), report["definition"], None,
                                "practice", "practice", MONDAY_ANCHOR, True)
            return report
    if kind == "forecast":
        (dataset, frame), = inputs.values()
        dimension_filter = definition.pop("dimension_filter", None)
        if dimension_filter:
            from app.modules.datasets.services.dimension_filters import apply_dimension_filter
            frame = apply_dimension_filter(dataset, frame, dimension_filter, metrics=[definition["metric"]])
        series = generate_forecast(frame, **definition)
        return {"dataset_id": dataset.id, "file_name": dataset.file_name, "source_type": dataset.source_type,
                "dimension_filter": dimension_filter, "historical": series.pop("historical"), "forecast": series}
    if kind == "budget":
        result = build_plan(inputs, BudgetDefinition.model_validate(definition), today=date(2026, 11, 30))
    elif kind in ("report", "weekly"):
        model = WeeklyReportSettings if kind == "weekly" else ReportDefinition
        definition = model.model_validate(definition).model_dump(mode="json")
        if kind == "weekly":
            anchor = date(2026, 11, 30)
            definition["reporting_timezone"] = definition.get("reporting_timezone") or "UTC"
            definition["date_range"] = {"start": str(anchor - timedelta(days=7)), "end": str(anchor - timedelta(days=1))}
            result = build_report(inputs, definition, history_anchor=anchor, summary_grain="daily",
                                  relationship_history_end=str(anchor - timedelta(days=8)),
                                  include_whole_week=True, weekly_intelligence=True)
            result["weekly_report"] = True
            result["weekly_target_assessments"] = assess_weekly_targets(definition["weekly_targets"], result["metrics"], {})
        else:
            result = build_report(inputs, definition)
    else:
        policy = definition_adapter.validate_python(definition)
        result = (calculate if definition["kind"] in ("return", "profit") else calculate_growth)(inputs, policy)
    result["definition"] = definition
    result["generated_at"] = "2026-11-30T12:00:00Z"
    if kind == "weekly":
        result["intelligence"] = build_intelligence(result)
        if any(tool["kind"] != "forecast" for tool in definition.get("weekly_tools", [])):
            add_shop_comparisons(result, shop_files())
    return result


if __name__ == "__main__":
    print(json.dumps(main(json.load(sys.stdin)), allow_nan=False))
