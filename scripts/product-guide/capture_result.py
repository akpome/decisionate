"""Run the app's calculation services for the browser capture fixtures."""

import json
import sys
from datetime import date, timedelta

from app.modules.budget_planner.schemas import BudgetDefinition
from app.modules.budget_planner.service import build_plan
from app.modules.datasets.schemas import DatasetRelationshipRequest
from app.modules.datasets.services.relationships import build_dataset_relationship
from app.modules.forecasting.services import generate_forecast
from app.modules.performance.growth_schemas import definition_adapter
from app.modules.performance.growth_service import calculate_growth
from app.modules.performance.service import calculate
from app.modules.reports.schemas import ReportDefinition, WeeklyReportSettings
from app.modules.reports.service import build_report
from app.modules.reports.weekly_targets import assess_weekly_targets

from verify_examples import uploaded


def main(fixture):
    inputs = {item["id"]: uploaded(item["pack"], item["file"], item["id"]) for item in fixture["datasets"]}
    definition = fixture["definition"]
    kind = fixture["kind"]
    if kind == "relationship":
        return build_dataset_relationship(list(inputs.values()), DatasetRelationshipRequest.model_validate(definition).model_dump())
    if kind == "forecast":
        (dataset, frame), = inputs.values()
        return {"dataset_id": dataset.id, "file_name": dataset.file_name,
                "forecast": generate_forecast(frame, metric="service_orders", date_column="date",
                                              aggregation="weekly", aggregation_type="sum", period_filter="all")}
    if kind == "budget":
        result = build_plan(inputs, BudgetDefinition.model_validate(definition), today=date(2026, 11, 30))
    elif kind in ("report", "weekly"):
        model = WeeklyReportSettings if kind == "weekly" else ReportDefinition
        definition = model.model_validate(definition).model_dump(mode="json")
        if kind == "weekly":
            anchor = date(2026, 11, 30)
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
    return result


if __name__ == "__main__":
    print(json.dumps(main(json.load(sys.stdin)), allow_nan=False))
