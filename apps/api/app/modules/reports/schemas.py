from datetime import date
from typing import Literal

from pydantic import Field, field_validator, model_validator

from app.modules.correlation.schemas import AnalysisCreate, DateRange, LagPolicy, MetricRef, ResultFilters, StrictModel
from app.modules.correlation.defaults import DEFAULT_MINIMUM_OBSERVATIONS, MAXIMUM_LAG, MAXIMUM_OBSERVATIONS, MINIMUM_OBSERVATIONS
from app.modules.datasets.services.dimension_filters import DatasetDimensionFilter


MINIMUM_REPORT_OBSERVATIONS = MINIMUM_OBSERVATIONS


class ReportName(StrictModel):
    name: str = Field(min_length=1, max_length=120)

    @field_validator("name", mode="before")
    @classmethod
    def trim_name(cls, value):
        return value.strip() if isinstance(value, str) else value


class ReportFilters(ResultFilters):
    minimum_observations: int = Field(default=DEFAULT_MINIMUM_OBSERVATIONS, ge=MINIMUM_REPORT_OBSERVATIONS, le=MAXIMUM_OBSERVATIONS)


class ReportMetricKey(StrictModel):
    dataset_id: int = Field(ge=1)
    metric_key: str = Field(min_length=1, max_length=200)


class ReportMetricTarget(ReportMetricKey):
    direction: Literal["at_least", "at_most"]
    value: float = Field(strict=True, allow_inf_nan=False)


def check_metric_targets(targets, selected):
    keys = {(item.dataset_id, item.metric_key) for item in targets}
    if not keys <= selected or len(keys) != len(targets):
        raise ValueError("Set at most one target per selected metric.")


class ReportMetricPair(StrictModel):
    metric_a: ReportMetricKey
    metric_b: ReportMetricKey


class ReportRelationshipRoles(StrictModel):
    outcome: ReportMetricKey
    inputs: list[ReportMetricKey] = Field(min_length=1, max_length=24)


class ReportPairDirection(ReportMetricPair):
    direction: Literal["a_leads_b", "b_leads_a", "same_period", "auto"]

    @field_validator("direction", mode="before")
    @classmethod
    def normalize_legacy_direction(cls, value):
        return "same_period" if value == "both" else value


class ImpactTimingChoice(StrictModel):
    finding_id: str = Field(min_length=1, max_length=500)
    driver: ReportMetricKey
    driver_label: str = Field(min_length=1, max_length=1000)
    lag: int = Field(ge=0, le=MAXIMUM_LAG)
    grain: Literal["daily", "weekly", "monthly", "quarterly"]


class ImpactTimingEvidence(StrictModel):
    status: Literal["supported", "unavailable", "choose_relationship"]
    message: str = Field(max_length=1500)
    report_id: str | None = Field(default=None, max_length=100)
    finding_id: str | None = Field(default=None, max_length=500)
    driver: ReportMetricKey | None = None
    outcome: ReportMetricKey | None = None
    driver_label: str | None = Field(default=None, max_length=1000)
    lag: int | None = Field(default=None, ge=0, le=MAXIMUM_LAG)
    grain: Literal["daily", "weekly", "monthly", "quarterly"] | None = None
    history_window: DateRange | None = None
    reporting_timezone: str | None = Field(default=None, max_length=100)
    outcome_date_column: str | None = Field(default=None, max_length=200)
    outcome_aggregation: str | None = Field(default=None, max_length=30)
    outcome_filter: DatasetDimensionFilter | None = None
    evidence_digest: str | None = Field(default=None, max_length=100)
    choices: list[ImpactTimingChoice] = Field(default_factory=list, max_length=25)


class ImpactStudy(StrictModel):
    decision_id: int | None = Field(default=None, ge=1)
    decision_revision: str | None = Field(default=None, max_length=100)
    change: str = Field(default="Decision outcome review", min_length=1, max_length=10000)
    change_date: date
    outcome: ReportMetricKey
    comparison: ReportMetricKey
    comparison_reason: str = Field(min_length=10, max_length=1000)
    comparison_unaffected: bool = False
    other_changes: Literal["none_known", "yes", "not_sure"] = "not_sure"
    desired_direction: Literal["increase", "decrease"] = "increase"
    worthwhile_change: float | None = Field(default=None, ge=0, le=1e15, allow_inf_nan=False)
    timing_finding_id: str | None = Field(default=None, max_length=500)
    timing_evidence: ImpactTimingEvidence | None = None

    @field_validator("change", "comparison_reason", mode="before")
    @classmethod
    def trim_text(cls, value):
        return value.strip() if isinstance(value, str) else value

    @model_validator(mode="after")
    def validate_change(self):
        if self.decision_id is None and len(self.change) < 8:
            raise ValueError("Describe the business change")
        return self


class ReportDefinition(AnalysisCreate):
    scope: Literal["single", "multi"] = "multi"
    include_relationships: bool = True
    include_anomalies: bool = True
    metrics: list[MetricRef] = Field(min_length=1, max_length=25)
    dimension_filters: list[DatasetDimensionFilter] = Field(default_factory=list, max_length=25)
    seasonal_business: bool = False
    include_ai_analysis: bool = True
    filters: ReportFilters = Field(default_factory=ReportFilters)
    lag: LagPolicy = Field(default_factory=lambda: LagPolicy(maximum=MAXIMUM_LAG))
    business_question: str = Field(min_length=8, max_length=1000)
    included_findings: list[str] | None = Field(default=None, max_length=300)
    source_run_id: str | None = Field(default=None, max_length=80)
    pair_directions: list[ReportPairDirection] | None = Field(default=None, max_length=300)
    excluded_pairs: list[ReportMetricPair] = Field(default_factory=list, max_length=300)
    relationship_roles: ReportRelationshipRoles | None = Field(default=None, exclude_if=lambda value: value is None)
    forecast_outcome: ReportMetricKey | None = Field(default=None, exclude_if=lambda value: value is None)
    metric_targets: list[ReportMetricTarget] = Field(default_factory=list, max_length=25, exclude_if=lambda value: not value)
    # Stored with Performance Insights for import, assessed only for a completed week.
    weekly_targets: list[ReportMetricTarget] = Field(default_factory=list, max_length=25, exclude_if=lambda value: not value)
    impact: ImpactStudy | None = None

    @model_validator(mode="after")
    def check_metrics(self):
        # Override only the report contract; advanced correlation still requires two sources.
        identities = {(item.dataset_id, item.metric_key) for item in self.metrics}
        if len(identities) != len(self.metrics):
            raise ValueError("Select each dataset metric only once")
        check_metric_targets(self.metric_targets, identities)
        check_metric_targets(self.weekly_targets, identities)
        datasets = {item.dataset_id for item in self.metrics}
        filtered = [item.dataset_id for item in self.dimension_filters]
        if len(set(filtered)) != len(filtered) or not set(filtered).issubset(datasets):
            raise ValueError("Choose at most one dimension filter per selected dataset")
        if self.scope == "single":
            if len(datasets) != 1:
                raise ValueError("Single dataset reports require exactly one dataset")
            if self.lag.enabled or self.pair_directions or self.excluded_pairs:
                raise ValueError("Relationship timing is only available for multi dataset reports")
        elif len(datasets) < 2:
            raise ValueError("Select metrics from at least two datasets")
        if self.impact:
            if self.metric_targets or self.weekly_targets:
                raise ValueError("Report metric targets are only available in Performance Insights")
            if self.scope != "multi":
                raise ValueError("Business impact needs an outcome and a comparison from different datasets")
            if self.grain == "quarterly":
                raise ValueError("Choose daily, weekly or monthly grouping to measure a business change")
            for role in (self.impact.outcome, self.impact.comparison):
                if (role.dataset_id, role.metric_key) not in identities:
                    raise ValueError("Choose the result and comparison from the selected metrics")
            if self.impact.outcome.dataset_id == self.impact.comparison.dataset_id:
                raise ValueError("Choose an unaffected comparison from another dataset")
            if not self.date_range.start < self.impact.change_date <= self.date_range.end:
                raise ValueError("Include dates both before and after the business change")
        if not self.name.strip():
            raise ValueError("An analysis name is required")
        return self

    @model_validator(mode="after")
    def metric_only_report(self):
        if not self.include_relationships:
            self.lag = LagPolicy(enabled=False)
            self.pair_directions = []
            self.excluded_pairs = []
            self.included_findings = None
            self.source_run_id = None
        return self

    @model_validator(mode="after")
    def check_pair_directions(self):
        selected = {(item.dataset_id, item.metric_key) for item in self.metrics}
        if self.forecast_outcome is not None:
            outcome = self.forecast_outcome
            if self.impact or (outcome.dataset_id, outcome.metric_key) not in selected:
                raise ValueError("Choose the forecast outcome from the selected report metrics")
            if self.relationship_roles is not None and self.relationship_roles.outcome != outcome:
                raise ValueError("The forecast and relationship outcome must be the same metric")
        if self.relationship_roles is not None:
            if self.scope != "multi" or self.impact or not self.include_relationships:
                raise ValueError("Metric roles require cross-dataset correlation")
            outcome = self.relationship_roles.outcome
            inputs = self.relationship_roles.inputs
            assigned = {(item.dataset_id, item.metric_key) for item in [outcome, *inputs]}
            if not assigned.issubset(selected) or len(assigned) != len(inputs) + 1:
                raise ValueError("Choose distinct input and outcome metrics from the report")
            if any(item.dataset_id == outcome.dataset_id for item in inputs):
                raise ValueError("Choose input metrics from datasets other than the outcome dataset")
            if not 1 <= self.lag.maximum <= MAXIMUM_LAG:
                raise ValueError("Choose a maximum delay from 1 to 12 periods")
            self.lag = LagPolicy(enabled=True, minimum=1, maximum=self.lag.maximum, direction="a_leads_b")
            self.pair_directions = []
            self.excluded_pairs = []
        for policies in (self.pair_directions or [], self.excluded_pairs):
            seen = set()
            for pair in policies:
                left = (pair.metric_a.dataset_id, pair.metric_a.metric_key)
                right = (pair.metric_b.dataset_id, pair.metric_b.metric_key)
                identity = frozenset((left, right))
                if left not in selected or right not in selected:
                    raise ValueError("Relationship pairs must use selected metrics")
                if left[0] == right[0]:
                    raise ValueError("Relationship pairs must join different datasets")
                if identity in seen:
                    raise ValueError("Select each relationship pair only once per setting")
                seen.add(identity)
        return self

    @field_validator("business_question", mode="before")
    @classmethod
    def trim_question(cls, value):
        return value.strip() if isinstance(value, str) else value


def weekly_history_range():
    from .weekly import weekly_context
    return DateRange.model_validate(weekly_context()["history_window"])


class WeeklyTool(StrictModel):
    kind: Literal["return", "profit", "product_sales", "retention", "conversion", "cashflow", "forecast"]
    setup_id: str = Field(min_length=1, max_length=120)
    # Set by the server at preview. Clients cannot choose the authorized sources.
    source_ids: list[int] = Field(default_factory=list, max_length=200)
    revision: str = Field(default="", max_length=128)


class WeeklyReportSettings(ReportDefinition):
    metrics: list[MetricRef] = Field(default_factory=list, max_length=25)
    weekly_tools: list[WeeklyTool] = Field(default_factory=list, max_length=7, exclude_if=lambda value: not value)
    # Provenance only: the imported metrics are copied into this independent weekly
    # definition. Source access is checked against the actual metric references.
    weekly_performance_report_id: str | None = Field(default=None, min_length=1, max_length=120, exclude_if=lambda value: value is None)
    grain: Literal["weekly"] = "weekly"
    date_range: DateRange = Field(default_factory=weekly_history_range)
    reporting_timezone: str | None = Field(default=None, max_length=100)
    weekly_targets: list[ReportMetricTarget] = Field(default_factory=list, max_length=25)

    @model_validator(mode="after")
    def check_metrics(self):
        if len({tool.kind for tool in self.weekly_tools}) != len(self.weekly_tools):
            raise ValueError("Select one saved setup per weekly analysis")
        if self.impact and self.weekly_tools:
            raise ValueError("Switch the legacy assessment to a weekly report before adding analyses")
        if not self.metrics:
            self.weekly_performance_report_id = None
            if not self.name.strip():
                raise ValueError("An analysis name is required")
            if not self.weekly_tools or self.impact:
                raise ValueError("Choose a metric or a saved analysis for the weekly report")
            if self.dimension_filters or self.metric_targets or self.forecast_outcome or self.relationship_roles:
                raise ValueError("Metric filters and targets require Performance Insights")
            self.scope = "multi"
            self.include_relationships = self.include_anomalies = False
            self.lag = LagPolicy()
            self.pair_directions = []
            self.excluded_pairs = []
            return self
        if self.metric_targets:
            raise ValueError("Use weekly targets for Weekly Reports")
        self.scope = "single" if len({item.dataset_id for item in self.metrics}) == 1 and not self.impact else "multi"
        if self.scope == "single":
            self.include_relationships = False
            self.lag = LagPolicy()
            self.pair_directions = []
            self.excluded_pairs = []
        return super().check_metrics()

    @model_validator(mode="before")
    @classmethod
    def forecast_only_is_metric_monitoring(cls, value):
        if isinstance(value, dict) and value.get("forecast_outcome") and not value.get("relationship_roles"):
            return {**value, "include_relationships": False}
        return value

    @model_validator(mode="after")
    def targets_match_selected_metrics(self):
        selected = {(item.dataset_id, item.metric_key) for item in self.metrics}
        check_metric_targets(self.weekly_targets, selected)
        return self

    @field_validator("reporting_timezone")
    @classmethod
    def valid_timezone(cls, value):
        from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
        if value is not None:
            if not isinstance(value, str):
                raise ValueError("Choose a valid reporting timezone")
            try:
                ZoneInfo(value)
            except (ValueError, ZoneInfoNotFoundError) as error:
                raise ValueError("Choose a valid reporting timezone") from error
        return value

    @model_validator(mode="before")
    @classmethod
    def automatic_window(cls, value):
        from .weekly import weekly_context
        from .names import weekly_report_name

        if isinstance(value, dict):
            cls.valid_timezone(value.get("reporting_timezone"))
            value = {**value, "date_range": weekly_context(zone=value.get("reporting_timezone"))["history_window"], "included_findings": None,
                     "source_run_id": None, "pair_directions": value.get("pair_directions") or []}
            if value.get("name") is None or isinstance(value["name"], str):
                value["name"] = weekly_report_name(value.get("name"))
        return value


class ReportDecision(StrictModel):
    finding_id: str | None = Field(default=None, max_length=100)
    title: str = Field(min_length=3, max_length=200)
    action: str = Field(min_length=3, max_length=5000)
    reasoning: str = Field(min_length=3, max_length=5000)
    expected_outcome: str = Field(min_length=3, max_length=3000)
    outcome_metric: str = Field(min_length=3, max_length=220)
    review_date: date

    @field_validator("title", "action", "reasoning", "expected_outcome", mode="before")
    @classmethod
    def trim_text(cls, value):
        return value.strip() if isinstance(value, str) else value
