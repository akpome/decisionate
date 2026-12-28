from datetime import date
from typing import Any, Dict, List, Literal

from pydantic import AliasChoices, BaseModel
from pydantic import Field
from pydantic import field_validator
from pydantic import model_validator
from app.modules.correlation.defaults import (
    DEFAULT_AGGREGATION, DEFAULT_LAG_DIRECTION, DEFAULT_LAG_MODE, DEFAULT_LAG_PERIODS, DEFAULT_METHOD, DEFAULT_MINIMUM_OBSERVATIONS, DEFAULT_PERIOD,
    MAXIMUM_LAG, MAXIMUM_OBSERVATIONS, MINIMUM_OBSERVATIONS,
)
from app.modules.datasets.services.dimension_filters import DimensionFilter


class DatasetCreate(BaseModel):
    file_name: str
    rows: List[Dict[str, Any]]


class DatasetMetricSelectionUpdate(BaseModel):
    selected_metric_columns: List[str] = Field(
        default_factory=list,
        max_length=500,
    )
    business_objective: str | None = Field(
        default=None,
        max_length=80,
    )
    select_recommended_metric_columns: bool = False
    use_curated_recommendations: bool = False
    policy_version: str | None = Field(default=None, max_length=80)


class DatasetSignedUrlImport(BaseModel):
    url: str = Field(min_length=12, max_length=4096)
    file_name: str | None = Field(default=None, max_length=255)


class DatasetJoinSelection(BaseModel):
    dataset_id: int = Field(ge=1)
    key_columns: list[str] = Field(default_factory=list, max_length=3)
    dimension_filter: DimensionFilter | None = None
    date_column: str | None = None
    metric_column: str | None = None
    metric_columns: List[str] | None = Field(
        default=None,
        max_length=500,
    )


class DatasetJoinRequest(BaseModel):
    join_type: Literal["inner", "left", "outer"] = "inner"
    selections: List[DatasetJoinSelection] = Field(
        min_length=2,
        max_length=5,
    )
    start_date: date | None = None
    end_date: date | None = None
    period_filter: Literal[
        "1m",
        "1q",
        "6m",
        "1y",
        "2y",
        "3y",
        "5y",
        "all",
    ] = "all"
    aggregation: Literal[
        "auto",
        "columns",
        "daily",
        "weekly",
        "monthly",
        "quarterly",
    ] = "auto"
    aggregation_type: Literal[
        "sum",
        "count",
        "avg",
        "min",
        "max",
    ] = "sum"
    dashboard_key: str | None = None
    dataset_name: str | None = Field(default=None, max_length=120)

    @field_validator("dataset_name")
    @classmethod
    def validate_dataset_name(cls, value: str | None) -> str | None:
        return validate_derived_dataset_name(value)

    @model_validator(mode="after")
    def validate_date_range(self):
        size = len(self.selections[0].key_columns)
        if any(len(source.key_columns) != size for source in self.selections):
            raise ValueError("Choose the same number of matching columns in every dataset.")
        if self.aggregation == "columns":
            if not size or self.period_filter != "all":
                raise ValueError("Choose matching columns and a full history or custom date range.")
            if self.start_date or self.end_date:
                if not (self.start_date and self.end_date and all(source.date_column for source in self.selections)):
                    raise ValueError("Choose both dates and a date column in every dataset to filter by date.")
            elif any(source.date_column for source in self.selections):
                raise ValueError("Choose date and columns to include a date.")
        for source in self.selections:
            if any(not key.strip() or len(key) > 500 for key in source.key_columns) or len(set(source.key_columns)) != size:
                raise ValueError("Choose different matching columns in each dataset.")
        if self.dashboard_key and (size or self.join_type != "inner"):
            raise ValueError("Create this join in Datasets first, then open the saved dataset on your dashboard.")
        if self.start_date and self.end_date and self.start_date > self.end_date:
            raise ValueError("Start date must be on or before end date")
        return self


class FilteredJoinCopyRequest(BaseModel):
    source_dataset_id: int = Field(ge=1)
    dimension_filter: DimensionFilter | None
    dashboard_key: str = Field(min_length=1, max_length=120)


class DatasetMergeSource(BaseModel):
    dataset_id: int = Field(ge=1)
    date_column: str = Field(min_length=1, max_length=500)
    date_order: Literal["month_first", "day_first"] = "month_first"


class DatasetMergeValueMapping(BaseModel):
    side: Literal["left", "right"]
    source_value: str | None = Field(max_length=1000)
    output_value: str = Field(max_length=1000)


class DatasetMergeValuePair(BaseModel):
    left_value: str = Field(max_length=1000)
    right_value: str = Field(max_length=1000)
    output_value: str = Field(min_length=1, max_length=200)

    @field_validator("output_value")
    @classmethod
    def validate_output_value(cls, value: str) -> str:
        trimmed = value.strip()
        if not trimmed:
            raise ValueError("Enter a shared value for the pair")
        return trimmed


class DatasetMergeColumn(BaseModel):
    left_column: str = Field(min_length=1, max_length=500)
    right_column: str = Field(min_length=1, max_length=500)
    output_name: str | None = Field(default=None, max_length=500)
    value_mappings: list[DatasetMergeValuePair] | list[DatasetMergeValueMapping] = Field(
        default_factory=list, max_length=200, validation_alias=AliasChoices("value_mappings", "value_dictionary"),
    )

    @model_validator(mode="after")
    def validate_value_mappings(self):
        if self.value_mappings and isinstance(self.value_mappings[0], DatasetMergeValuePair):
            seen_pairs = set()
            shared_names = {}
            for entry in self.value_mappings:
                key = (entry.left_value, entry.right_value)
                if key in seen_pairs:
                    raise ValueError("Each pair of values can only be mapped once")
                seen_pairs.add(key)
                for side, original in enumerate(key):
                    if shared_names.setdefault((side, original), entry.output_value) != entry.output_value:
                        raise ValueError("An original value must map to the same shared value in every pair")
            return self
        if len({entry.side for entry in self.value_mappings}) > 1:
            raise ValueError("Choose one mapping direction for each column pair")
        if len({entry.source_value for entry in self.value_mappings}) != len(self.value_mappings):
            raise ValueError("Each value from a source can only be mapped once")
        return self


def validate_derived_dataset_name(value: str | None) -> str | None:
    name = (value or "").strip()
    if not name:
        return None
    if name.lower() in {".", "..", ".parquet"} or "/" in name or "\\" in name or not name.isprintable():
        raise ValueError("Dataset names cannot be file paths or contain non-printing characters.")
    return name


class DatasetMergeRequest(BaseModel):
    start_date: date | None = None
    end_date: date | None = None
    left: DatasetMergeSource
    right: DatasetMergeSource
    date_name: str = Field(default="date", min_length=1, max_length=500)
    dataset_name: str | None = Field(default=None, max_length=120)
    columns: list[DatasetMergeColumn] = Field(min_length=1, max_length=498)

    @field_validator("dataset_name")
    @classmethod
    def validate_dataset_name(cls, value: str | None) -> str | None:
        return validate_derived_dataset_name(value)

    @model_validator(mode="after")
    def validate_distinct_sources(self):
        if bool(self.start_date) != bool(self.end_date):
            raise ValueError("Choose both a start date and an end date.")
        if self.start_date and self.start_date > self.end_date:
            raise ValueError("Start date must be on or before end date.")
        if self.left.dataset_id == self.right.dataset_id:
            raise ValueError("Choose two different datasets")
        if sum(len(pair.value_mappings) for pair in self.columns) > 1000:
            raise ValueError("A merge can contain at most 1,000 value mappings")
        return self


class DatasetRelationshipSelection(BaseModel):
    dataset_id: int = Field(ge=1)
    date_column: str = Field(min_length=1, max_length=120)
    metric_column: str = Field(min_length=1, max_length=120)
    dimension_filter: DimensionFilter | None = None


class DatasetRelationshipRequest(BaseModel):
    name: str = Field(
        default="Cross-source relationship",
        min_length=1,
        max_length=120,
    )
    left: DatasetRelationshipSelection
    right: DatasetRelationshipSelection
    period: Literal[
        "daily",
        "weekly",
        "monthly",
        "quarterly",
    ] = DEFAULT_PERIOD
    aggregation: Literal[
        "sum",
        "count",
        "avg",
        "min",
        "max",
    ] = DEFAULT_AGGREGATION
    method: Literal[
        "pearson",
        "spearman",
    ] = DEFAULT_METHOD
    minimum_observations: int = Field(default=DEFAULT_MINIMUM_OBSERVATIONS, ge=MINIMUM_OBSERVATIONS, le=MAXIMUM_OBSERVATIONS)
    maximum_lag: int = Field(default=MAXIMUM_LAG, ge=0, le=MAXIMUM_LAG)
    lag_direction: Literal["a_leads_b", "b_leads_a", "auto"] = DEFAULT_LAG_DIRECTION
    lag_mode: Literal["automatic", "manual"] = DEFAULT_LAG_MODE
    lag_periods: int = Field(
        default=DEFAULT_LAG_PERIODS,
        ge=0,
        le=MAXIMUM_LAG,
    )

    @model_validator(mode="after")
    def check_lag_bounds(self):
        if self.lag_mode == "manual" and self.lag_periods > self.maximum_lag:
            raise ValueError("The fixed lag must not exceed Maximum lag")
        return self


class DatasetRelationshipResponse(BaseModel):
    id: int | None = None
    name: str
    left: DatasetRelationshipSelection
    right: DatasetRelationshipSelection
    left_dataset_name: str
    right_dataset_name: str
    period: str
    aggregation: str
    method: str
    minimum_observations: int = DEFAULT_MINIMUM_OBSERVATIONS
    maximum_lag: int = MAXIMUM_LAG
    lag_direction: Literal["a_leads_b", "b_leads_a", "auto"] = DEFAULT_LAG_DIRECTION
    direction_setting: Literal["a_leads_b", "b_leads_a", "auto"] | None = None
    direction_suggestion: dict | None = None
    lag_periods: int
    lag_mode: str = DEFAULT_LAG_MODE
    matched_period_count: int
    correlation: float | None = None
    relationship_strength: str
    direction: str
    evidence: list[dict]
    decision_context: str
    association_summary: str | None = None
    delay_description: str | None = None
    lag_credibility: str = "unknown"
    lag_candidates: list[dict] = Field(default_factory=list)
    causation_disclaimer: str = (
        "Association does not establish causation."
    )
    status: str = "ready"


class DatasetMultiMetricSelection(BaseModel):
    dataset_id: int = Field(ge=1)
    date_column: str = Field(min_length=1, max_length=120)
    metric_column: str = Field(min_length=1, max_length=120)
    aggregation: Literal[
        "sum",
        "count",
        "avg",
        "min",
        "max",
    ] = "sum"


class DatasetMultiMetricAnalysisRequest(BaseModel):
    metrics: List[DatasetMultiMetricSelection] = Field(
        min_length=1,
        max_length=10,
    )
    start_date: date | None = None
    period_filter: Literal[
        "1m",
        "1q",
        "6m",
        "1y",
        "2y",
        "3y",
        "5y",
        "all",
    ] = "all"
    grouping: Literal[
        "daily",
        "weekly",
        "monthly",
        "quarterly",
    ] = "monthly"


EntityType = Literal["customer", "product"]


class EntityMetricTotal(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    columns: dict[str, str] = Field(min_length=2, max_length=10)


class EntityMatchingRequest(BaseModel):
    dataset_ids: List[int] = Field(
        min_length=2,
        max_length=10,
    )
    entity_type: EntityType
    dataset_name: str | None = Field(default=None, max_length=120)
    key_columns: Dict[str, List[str]] = Field(default_factory=dict)
    metric_columns: Dict[str, List[str]] = Field(default_factory=dict)
    date_columns: Dict[str, str] = Field(default_factory=dict)
    start_date: date | None = None
    end_date: date | None = None
    approved_match_keys: List[str] = Field(default_factory=list, max_length=100)
    review_uncertain_matches: bool = False
    reviewed_match_keys: List[str] = Field(default_factory=list, max_length=100)
    include_summary: bool = True
    metric_totals: list[EntityMetricTotal] = Field(default_factory=list, max_length=5)
    confirm_distinct_records: bool = False
    replace_existing: bool = True

    @field_validator("dataset_name")
    @classmethod
    def validate_dataset_name(cls, value: str | None) -> str | None:
        return validate_derived_dataset_name(value)

    @model_validator(mode="after")
    def validate_date_range(self):
        if self.start_date and self.end_date and self.start_date > self.end_date:
            raise ValueError("Start date must be on or before end date")
        return self


class EntityMatchingDatasetMetadata(BaseModel):
    dataset_id: int
    file_name: str
    columns: List[str]
    default_key_columns: List[str]
    metric_columns: List[str]
    default_metric_columns: List[str]
    date_columns: List[str] = Field(default_factory=list)
    default_date_column: str | None = None
    date_ranges: dict[str, dict[str, str | None]] = Field(default_factory=dict)


class EntityMatchingMetadataResponse(BaseModel):
    entity_type: EntityType
    datasets: List[EntityMatchingDatasetMetadata]


class EntityMatchingPreviewResponse(BaseModel):
    output_format: Literal["linked_history"] = "linked_history"
    entity_type: EntityType
    datasets: list[dict]
    candidate_row_count: int
    matched_group_count: int
    matched_row_count: int
    unmatched_row_count: int
    review_groups: list[dict] = Field(default_factory=list)
    review_group_count: int = 0
    metric_totals_validated: bool = False


class EntityMatchingRunResponse(BaseModel):
    entity_type: EntityType
    dataset_count: int
    source_row_count: int
    matched_row_count: int
    unmatched_row_count: int
    canonical_entity_count: int
    confidence_breakdown: dict[str, int]
    unified_dataset_id: int | None = None
    unified_dataset_name: str | None = None
    unified_dataset_row_count: int | None = None
    entities: list[dict]
    summary: list[dict] = Field(default_factory=list)
    entity_totals: dict | None = None
    warnings: list[str] = Field(default_factory=list)


class EntityMatchingReviewResponse(BaseModel):
    review_required: Literal[True] = True
    review_groups: list[dict]
    review_group_count: int


class DataSourceConnectionCreate(BaseModel):
    source_type: str
    display_name: str | None = None
    connection_config: Dict[str, Any] | None = None
    sync_timezone: str | None = Field(default=None, max_length=100)


class DataSourceConnectionUpdate(BaseModel):
    display_name: str | None = None
    connection_config: Dict[str, Any] | None = None


class DataSourceConnectionSync(BaseModel):
    advanced_date_range: bool = False
    start_date: date | None = None
    end_date: date | None = None
    # Internal target used when a multi-object connector run is split into
    # independent child jobs. It is intentionally absent from the UI flow.
    resource_type: str | None = None
    dimensions: List[str] = Field(
        default_factory=lambda: ["date"]
    )
    metrics: List[str] = Field(
        default_factory=lambda: [
            "activeUsers",
            "sessions",
            "totalRevenue",
        ]
    )


class DataSourceConnectionSchedule(BaseModel):
    enabled: bool = True
    interval_hours: int = 24
    time_of_day: str = "00:00"
    timezone: str | None = None
    day_of_week: int = 0
