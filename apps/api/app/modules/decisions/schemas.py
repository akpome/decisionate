from datetime import date, datetime
from re import escape
from typing import Literal
from typing import get_args

from pydantic import BaseModel, Field

from app.modules.ai.schemas import AIAnalysis


DecisionStatus = Literal[
    "planned",
    "in_progress",
    "completed",
    "cancelled",
    "archived",
]

DecisionPriority = Literal[
    "high",
    "medium",
    "low",
]

DecisionCategory = Literal[
    "general",
    "marketing",
    "sales",
    "operations",
    "finance",
    "hiring",
    "product",
]

DecisionOutcomeStatus = Literal[
    "successful",
    "partially_successful",
    "unsuccessful",
]

DecisionConfidenceScore = Literal[
    "high",
    "medium",
    "low",
]

AIAnalysisSource = str

DecisionActivityType = Literal[
    "created",
    "status",
    "archive",
    "restore",
    "overview",
    "details",
    "notes",
    "outcome",
    "learning",
    "review",
    "priority",
    "category",
    "confidence",
    "assignee",
    "delete",
    "export",
]

DecisionListLifecycle = Literal[
    "all",
    "active",
    "archived",
]

DecisionAttentionWorkflowState = Literal[
    "required",
]

DecisionOutcomeWorkflowState = Literal[
    "planned",
    "pending",
    "recorded",
    "evaluated",
]

DecisionLearningWorkflowState = Literal[
    "captured",
    "pending",
]

DecisionNotesWorkflowState = Literal[
    "added",
    "pending",
]

DecisionReviewWorkflowState = Literal[
    "scheduled",
    "overdue",
    "upcoming",
]

DecisionListSort = Literal[
    "created_desc",
    "created_asc",
    "updated_desc",
    "review_asc",
    "review_desc",
]


def build_literal_pattern(
    literal_type,
) -> str:
    escaped_values = [
        escape(value)
        for value in get_args(literal_type)
    ]

    return f"^({'|'.join(escaped_values)})$"


VALID_DECISION_STATUSES = set(
    get_args(DecisionStatus)
)

VALID_DECISION_PRIORITIES = set(
    get_args(DecisionPriority)
)

VALID_DECISION_CATEGORIES = set(
    get_args(DecisionCategory)
)

VALID_DECISION_OUTCOME_STATUSES = set(
    get_args(DecisionOutcomeStatus)
)

VALID_DECISION_CONFIDENCE_SCORES = set(
    get_args(DecisionConfidenceScore)
)

VALID_DECISION_ACTIVITY_TYPES = set(
    get_args(DecisionActivityType)
)

VALID_DECISION_LIST_LIFECYCLES = set(
    get_args(DecisionListLifecycle)
)

VALID_DECISION_ATTENTION_WORKFLOW_STATES = set(
    get_args(DecisionAttentionWorkflowState)
)

VALID_DECISION_OUTCOME_WORKFLOW_STATES = set(
    get_args(DecisionOutcomeWorkflowState)
)

VALID_DECISION_LEARNING_WORKFLOW_STATES = set(
    get_args(DecisionLearningWorkflowState)
)

VALID_DECISION_NOTES_WORKFLOW_STATES = set(
    get_args(DecisionNotesWorkflowState)
)

VALID_DECISION_REVIEW_WORKFLOW_STATES = set(
    get_args(DecisionReviewWorkflowState)
)

VALID_DECISION_LIST_SORTS = set(
    get_args(DecisionListSort)
)

DEFAULT_DECISION_STATUS: DecisionStatus = "planned"
ARCHIVED_DECISION_STATUS: DecisionStatus = "archived"
DEFAULT_DECISION_PRIORITY: DecisionPriority = "medium"
DEFAULT_DECISION_CATEGORY: DecisionCategory = "general"
HIGH_DECISION_CONFIDENCE: DecisionConfidenceScore = "high"
MEDIUM_DECISION_CONFIDENCE: DecisionConfidenceScore = "medium"
LOW_DECISION_CONFIDENCE: DecisionConfidenceScore = "low"
DEFAULT_DECISION_LIST_LIFECYCLE: DecisionListLifecycle = "all"
ACTIVE_DECISION_LIST_LIFECYCLE: DecisionListLifecycle = "active"
ARCHIVED_DECISION_LIST_LIFECYCLE: DecisionListLifecycle = "archived"
DEFAULT_DECISION_LIST_SORT: DecisionListSort = "created_desc"
UPDATED_DECISION_LIST_SORT: DecisionListSort = "updated_desc"
CREATED_ASC_DECISION_LIST_SORT: DecisionListSort = "created_asc"
REVIEW_ASC_DECISION_LIST_SORT: DecisionListSort = "review_asc"
REVIEW_DESC_DECISION_LIST_SORT: DecisionListSort = "review_desc"
CREATED_DECISION_ACTIVITY: DecisionActivityType = "created"
STATUS_DECISION_ACTIVITY: DecisionActivityType = "status"
ARCHIVE_DECISION_ACTIVITY: DecisionActivityType = "archive"
RESTORE_DECISION_ACTIVITY: DecisionActivityType = "restore"
OVERVIEW_DECISION_ACTIVITY: DecisionActivityType = "overview"
DETAILS_DECISION_ACTIVITY: DecisionActivityType = "details"
NOTES_DECISION_ACTIVITY: DecisionActivityType = "notes"
OUTCOME_DECISION_ACTIVITY: DecisionActivityType = "outcome"
LEARNING_DECISION_ACTIVITY: DecisionActivityType = "learning"
REVIEW_DECISION_ACTIVITY: DecisionActivityType = "review"
PRIORITY_DECISION_ACTIVITY: DecisionActivityType = "priority"
CATEGORY_DECISION_ACTIVITY: DecisionActivityType = "category"
CONFIDENCE_DECISION_ACTIVITY: DecisionActivityType = "confidence"
ASSIGNEE_DECISION_ACTIVITY: DecisionActivityType = "assignee"
DELETE_DECISION_ACTIVITY: DecisionActivityType = "delete"
EXPORT_DECISION_ACTIVITY: DecisionActivityType = "export"
DECISION_LIST_LIFECYCLE_PATTERN = build_literal_pattern(
    DecisionListLifecycle
)
DECISION_ATTENTION_WORKFLOW_STATE_PATTERN = build_literal_pattern(
    DecisionAttentionWorkflowState
)
DECISION_OUTCOME_WORKFLOW_STATE_PATTERN = build_literal_pattern(
    DecisionOutcomeWorkflowState
)
DECISION_LEARNING_WORKFLOW_STATE_PATTERN = build_literal_pattern(
    DecisionLearningWorkflowState
)
DECISION_NOTES_WORKFLOW_STATE_PATTERN = build_literal_pattern(
    DecisionNotesWorkflowState
)
DECISION_REVIEW_WORKFLOW_STATE_PATTERN = build_literal_pattern(
    DecisionReviewWorkflowState
)
DECISION_LIST_SORT_PATTERN = build_literal_pattern(
    DecisionListSort
)


# =========================
# Decision Create And Basic Status Update Request Schemas
# =========================

class DecisionEvidenceMetric(BaseModel):
    dataset_id: int
    file_name: str
    metric_column: str
    label: str
    column_type: Literal["numeric", "categorical"] = "numeric"


class MetricTarget(BaseModel, extra="forbid"):
    dataset_id: int = Field(gt=0)
    metric_key: str = Field(min_length=1, max_length=200)
    direction: Literal["increase", "decrease"]
    unit: Literal["percent", "amount"]
    change: float = Field(gt=0, le=1e15, allow_inf_nan=False)


class MetricPlan(BaseModel, extra="forbid"):
    start: date = Field(ge=date(1900, 1, 1), le=date(2100, 12, 31))
    review: date = Field(ge=date(1900, 1, 1), le=date(2100, 12, 31))
    input: MetricTarget
    output: MetricTarget
    report_id: str | None = Field(default=None, max_length=100)


class DecisionCreate(BaseModel):
    metric_plan: MetricPlan | None = None
    planned_start_date: date | None = None
    dataset_id: int
    metric_column: str | None = None
    outcome_dataset_id: int | None = None
    evidence_dataset_ids: list[int] | None = None
    evidence_metrics: list[DecisionEvidenceMetric] | None = None
    recommendation_text: str | None = None
    recommendation_source: AIAnalysisSource | None = None
    recommendation_context: str | None = None
    title: str
    action: str | None = None
    description: str | None = None
    expected_outcome: str | None = None
    priority: DecisionPriority | None = None
    category: DecisionCategory | None = None
    confidence_score: DecisionConfidenceScore | None = None
    review_date: datetime | None = None


class DecisionTemplateResponse(BaseModel):
    slug: str
    name: str
    description: str
    category: DecisionCategory
    priority: DecisionPriority
    confidence_score: DecisionConfidenceScore
    title_template: str
    decision_description: str
    expected_outcome: str
    review_days: int


class DecisionUpdate(BaseModel):
    status: DecisionStatus


# =========================
# Decision Detail Page Consolidated Edit Request Schemas
# =========================

class DecisionOverviewUpdate(BaseModel):
    status: DecisionStatus | None = None
    priority: DecisionPriority | None = None
    category: DecisionCategory | None = None
    confidence_score: DecisionConfidenceScore | None = None
    review_date: datetime | None = None


class DecisionDetailsUpdate(BaseModel):
    planned_start_date: date | None = None
    title: str | None = None
    action: str | None = None
    description: str | None = None
    metric_column: str | None = None
    outcome_dataset_id: int | None = None
    cash_actual_confirmed: bool = False


# =========================
# Decision Record Response Schema Returned To Frontend Pages
# =========================

class DecisionResponse(BaseModel):
    metric_review: dict | None = None
    planned_start_date: date | None = None
    id: int
    workspace_id: str | None = None
    owner_user_id: str | None = None
    assigned_user_id: str | None = None
    dataset_id: int
    metric_column: str | None = None
    outcome_dataset_id: int | None = None
    evidence_dataset_ids: list[int] = Field(default_factory=list)
    evidence_metrics: list[DecisionEvidenceMetric] = Field(
        default_factory=list,
    )
    recommendation_text: str | None
    recommendation_source: AIAnalysisSource | None
    recommendation_context: str | None
    title: str
    action: str | None
    description: str | None
    notes: str | None
    expected_outcome: str | None
    actual_outcome: str | None
    outcome_baseline_value: float | None = None
    outcome_measured_value: float | None = None
    outcome_delta_percent: float | None = None
    outcome_measured_at: datetime | None = None
    outcome_status: DecisionOutcomeStatus | None
    lessons_learned: str | None
    review_date: datetime | None
    priority: DecisionPriority | None
    category: DecisionCategory | None
    confidence_score: DecisionConfidenceScore | None = None
    status: DecisionStatus
    created_at: datetime
    updated_at: datetime | None = None

    class Config:
        from_attributes = True


class DecisionLifecycleAccessResponse(BaseModel):
    owner_user_id: str
    is_decision_owner: bool
    is_workspace_owner: bool
    can_archive: bool
    can_delete: bool


# =========================
# Decision Detail Timeline And Workspace Activity Feed Schemas
# =========================

class DecisionActivityResponse(BaseModel):
    id: int
    decision_id: int | None = None
    workspace_id: str | None = None
    actor_user_id: str | None = None
    activity_type: DecisionActivityType
    message: str
    created_at: datetime

    class Config:
        from_attributes = True


class DecisionActivityFeedResponse(BaseModel):
    id: int
    decision_id: int | None = None
    workspace_id: str | None = None
    actor_user_id: str | None = None
    decision_title: str
    decision_available: bool = True
    activity_type: DecisionActivityType
    message: str
    created_at: datetime


# =========================
# Decision Portfolio Summary Metrics Response Schema
# =========================

class DecisionAIAnalysis(AIAnalysis):
    pass


class DecisionOutcomeAnalysisResponse(BaseModel):
    decision_id: int
    ai_analysis: DecisionAIAnalysis


class DecisionSummaryResponse(BaseModel):
    total: int
    active: int
    archived: int
    attention_required: int
    learning_captured: int
    learning_pending: int
    notes_added: int
    notes_pending: int
    outcomes_planned: int
    outcomes_pending: int
    outcomes_recorded: int
    outcomes_evaluated: int
    reviews_overdue: int
    reviews_scheduled: int
    reviews_upcoming: int
    by_created_month: dict[str, int]
    by_status: dict[str, int]
    by_outcome_status: dict[str, int]
    by_category: dict[str, int]
    ai_analysis: DecisionAIAnalysis | None = None


# =========================
# Decision Notes Outcome Learning And Legacy Field Request Schemas
# =========================

class DecisionNotesUpdate(BaseModel):
    notes: str | None = None


class DecisionOutcomeUpdate(BaseModel):
    expected_outcome: str | None = None

    actual_outcome: str | None = None

    outcome_status: DecisionOutcomeStatus | None = None


class DecisionAssigneeUpdate(BaseModel):
    assigned_user_id: str | None = None


class DecisionLearningUpdate(BaseModel):
    lessons_learned: str | None = None


class DecisionReviewUpdate(BaseModel):
    review_date: datetime | None = None


class DecisionPriorityUpdate(BaseModel):
    priority: DecisionPriority


class DecisionCategoryUpdate(BaseModel):
    category: DecisionCategory


class DecisionConfidenceUpdate(BaseModel):
    confidence_score: DecisionConfidenceScore | None = None
