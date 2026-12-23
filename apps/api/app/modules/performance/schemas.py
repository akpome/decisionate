from datetime import date
from itertools import combinations
from typing import Literal

from pydantic import Field, field_validator, model_validator

from app.modules.correlation.schemas import DateRange, StrictModel
from app.modules.datasets.services.dimension_filters import DimensionFilter

MAX_SIDE_SOURCES = 4
MAX_COMPARISON_SOURCES = 30


class AmountSelection(StrictModel):
    dataset_id: int = Field(ge=1)
    metric_key: str = Field(min_length=1, max_length=200)
    date_column: str = Field(min_length=1, max_length=200)
    dimension_filter: DimensionFilter | None = None
    records: Literal["daily", "monthly", "transactions"] = "daily"


class PerformanceItem(StrictModel):
    name: str = Field(min_length=1, max_length=100)
    revenue: AmountSelection
    additional_revenue: list[AmountSelection] = Field(default_factory=list, max_length=MAX_SIDE_SOURCES - 1, exclude_if=lambda value: not value)
    costs: list[AmountSelection] = Field(min_length=1, max_length=MAX_SIDE_SOURCES)

    @property
    def revenue_sources(self):
        return [self.revenue, *self.additional_revenue]

    @field_validator("name", mode="before")
    @classmethod
    def trim_name(cls, value):
        return value.strip() if isinstance(value, str) else value


def overlaps(left, right):
    if (left.dataset_id, left.metric_key) != (right.dataset_id, right.metric_key):
        return False
    a, b = left.dimension_filter, right.dimension_filter
    return not a or not b or a.column != b.column or bool(set(a.values) & set(b.values))


class PerformanceDefinition(StrictModel):
    kind: Literal["return", "profit"]
    date_range: DateRange
    currency: str = Field(pattern=r"^[A-Z]{3}$")
    items: list[PerformanceItem] = Field(min_length=1, max_length=6)
    group_column: str | None = Field(default=None, min_length=1, max_length=200)
    group_filter: DimensionFilter | None = None
    return_view: Literal["combined", "by_channel"] | None = Field(default=None, exclude_if=lambda value: value is None)
    revenue_basis: Literal["assigned_sales", "platform_reported"] = "assigned_sales"
    business_revenue: AmountSelection | None = Field(default=None, exclude_if=lambda value: value is None)
    amounts_confirmed: bool = False

    @model_validator(mode="after")
    def comparable_inputs(self):
        if (self.date_range.end - self.date_range.start).days > 1096:
            raise ValueError("Choose up to three years for this comparison.")
        if len({item.name.casefold() for item in self.items}) != len(self.items):
            raise ValueError("Give each comparison a different name.")
        if len(selections(self)) > MAX_COMPARISON_SOURCES:
            raise ValueError(f"Choose up to {MAX_COMPARISON_SOURCES} amounts across all comparisons.")
        # Older comparisons keep their original meaning and saved result.
        if self.return_view and self.kind != "return":
            raise ValueError("A return view is only available in Return on spend.")
        if self.business_revenue and (self.kind != "return" or self.return_view != "by_channel" or self.revenue_basis != "assigned_sales"):
            raise ValueError("A business-wide revenue total is only used to reconcile separately credited channel sales.")
        if self.business_revenue and any(overlaps(self.business_revenue, cost) for item in self.items for cost in item.costs):
            raise ValueError("Choose a business-wide sales total, not a selected spending column.")
        if self.return_view == "combined":
            if len(self.items) != 1 or self.group_column is not None:
                raise ValueError("Combined return needs one comparison with no channel grouping.")
            if self.revenue_basis == "platform_reported":
                raise ValueError("Platform-reported sales must stay separate. Use Return by channel.")
        if self.group_filter and (self.kind != "return" or self.group_filter.column != self.group_column):
            raise ValueError("Filter values must come from the column selected for grouping in Return on spend.")
        if self.group_column:
            if len(self.items) != 1 or self.items[0].additional_revenue or (self.kind == "return" and len(self.items[0].costs) != 1):
                raise ValueError("Choose one dataset when comparing its groups.")
            sources = [*self.items[0].revenue_sources, *self.items[0].costs]
            first = sources[0]
            if any((source.dataset_id, source.date_column, source.dimension_filter, source.records) !=
                   (first.dataset_id, first.date_column, first.dimension_filter, first.records) for source in sources):
                raise ValueError("Group comparisons need amounts from the same dataset, dates and rows.")
        for index, item in enumerate(self.items):
            if self.kind == "return" and self.revenue_basis == "platform_reported" and (item.additional_revenue or len(item.costs) != 1):
                raise ValueError("Platform-reported sales must stay separate. Choose one revenue and one spending source per comparison.")
            if any(overlaps(left, right) for left, right in combinations([*item.revenue_sources, *item.costs], 2)):
                raise ValueError("Choose non-overlapping revenue and costs. The same amount cannot be counted twice.")
            for other in self.items[:index]:
                if (any(overlaps(a, b) for a in item.revenue_sources for b in other.revenue_sources)
                        or any(overlaps(a, b) for a in item.costs for b in other.costs)):
                    raise ValueError("Each comparison needs its own sales and costs. Select different groups instead of reusing a business total.")
        return self


def selections(definition):
    return [source for item in definition.items for source in [*item.revenue_sources, *item.costs]] + (
        [definition.business_revenue] if definition.business_revenue else [])


class PerformanceDecision(StrictModel):
    planned_start_date: date | None = None
    outcome_dataset_id: int | None = Field(default=None, gt=0)
    outcome_metric_key: str | None = Field(default=None, max_length=200)
    cash_actual_confirmed: bool = False
    title: str = Field(min_length=3, max_length=200)
    action: str = Field(min_length=8, max_length=5000)
    expected_outcome: str = Field(min_length=8, max_length=3000)
    review_date: date

    @field_validator("title", "action", "expected_outcome", mode="before")
    @classmethod
    def trim_text(cls, value):
        return value.strip() if isinstance(value, str) else value
