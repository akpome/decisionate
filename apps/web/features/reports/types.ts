import type { CorrelationDefinition, CorrelationMetric } from "@/features/relationships/types"
import type { AIAnalysis, DatasetDimensionFilter } from "@/lib/api"
import { reportExcludedPairs, reportPairDirections, retainRelationshipRoles, type RelationshipRoles, type ReportMetricKey, type ReportMetricPair, type ReportPairDirection } from "./pair-directions"
import type { ReportInputAnalysis, ReportOutcomeForecast } from "./report-outcome-forecast"
import { MINIMUM_RELATIONSHIP_OBSERVATIONS, RELATIONSHIP_DEFAULTS } from "@/features/relationships/defaults"
import type { ImpactAnalysis, ImpactStudy } from "./impact-types"

export type ReportScope = "single" | "multi"
export type ReportMetricTarget = { dataset_id: number; metric_key: string; value: number; direction: "at_least" | "at_most" }
type TargetAssessment = ReportMetricTarget & {
  metric_id: string; label: string; dataset_label: string; currency: string | null; actual: number | null; gap: number | null
  status: "met" | "missed" | "not_assessed"
}
export type WeeklyTargetAssessment = TargetAssessment & {
  observed_days: number; reason: "incomplete_week" | "metric_unavailable" | "currency_unavailable" | null
}
export type MetricTargetAssessment = TargetAssessment & {
  observed_periods: number; expected_periods: number; reason: "incomplete_period" | "metric_unavailable" | "currency_unavailable" | null
}
export type WeeklyTool = { kind: import("@/features/performance/types").ToolKind | "forecast"; setup_id: string }
export type WeeklyResult = {
  // Sent snapshots can still contain retired analyses.
  kind: WeeklyTool["kind"] | "spending" | "impact"; title: string; ready: boolean; headline: string; notes: string[]
  values: { label: string; current: string; previous?: string | null }[]
  chart?: { history: { period: string; value: number }[]; points: { period: string; value: number }[]; weekly: boolean }
  action?: string; decision_id?: number
}
export type ReportDefinition = CorrelationDefinition & {
  weekly_tools?: WeeklyTool[]; compareMetrics?: boolean; weekly_performance_report_id?: string
  reporting_timezone?: string; scope: ReportScope; include_relationships?: boolean; include_anomalies?: boolean
  dimension_filters?: DatasetDimensionFilter[]; business_question: string; seasonal_business: boolean; include_ai_analysis: boolean
  included_findings: string[] | null; source_run_id?: string | null; pair_directions: ReportPairDirection[]; excluded_pairs: ReportMetricPair[]
  relationship_roles?: RelationshipRoles; forecast_outcome?: ReportMetricKey; impact?: ImpactStudy | null
  weekly_targets?: ReportMetricTarget[]; metric_targets?: ReportMetricTarget[]
}
export type ReportAnomalyPoint = { period: string; value: number; expected: number; lower: number; upper: number; deviation: number; deviation_percent: number | null; score: number | null; direction: "high" | "low"; seasonalities: string[]; unusual?: boolean }
export type ReportAnomalyMetric = {
  metric_id: string; dataset_id: number; dataset_label: string; metric_key: string; label: string
  unit?: string | null; currency?: string | null; status: "ready" | "limited_history" | "insufficient_history" | "unavailable"
  aggregation?: string; grain?: string
  observations: number; evaluated_observations: number; missing_observations: number; anomaly_count: number
  seasonal_requested: boolean; seasonalities: string[]; method: string[]; warnings: string[]
  history_window: { start: string; end: string }
  baselines: { start: string; end: string; history_start: string; history_end: string; observations: number; calibration_observations: number; seasonalities: string[]; method: string; spread: number }[]
  anomalies: ReportAnomalyPoint[]
  assessments?: ReportAnomalyPoint[]
}
export type ReportAnomalyAnalysis = {
  engine_version: string; lookback_years: number; seasonal_business: boolean; anchor_date: string | null
  window: { start: string; end: string }; anomaly_count: number; threshold: number
  metrics: ReportAnomalyMetric[]; limitations: string[]
}
export type ReportMetric = CorrelationMetric & {
  value: number | null; previous_value: number | null; change: number | null; change_percent: number | null
  observations: number; expected_periods: number; warnings: string[]; trend: { period: string; value: number | null }[]
}
export type ReportFinding = {
  direction_suggestion?: { direction: "a_leads_b" | "b_leads_a" | null; source: string; message: string } | null
  timing_validation?: { status: "supported" | "unavailable"; message: string }
  id: string; metric_a: CorrelationMetric; metric_b: CorrelationMetric; coefficient: number | null
  lag: number; lag_unit: string; lead_metric: string; observations: number; eligible: boolean
  adjusted_p_value: number | null; reliability: string; warnings: string[]; interpretation: string
  business_summary?: string
  history_window: { start: string; end: string }; evidence: { period: string; a: number; b: number }[]
}
export type ReportDecision = {
  report_id?: string | null; action?: string | null; evidence_dataset_ids?: number[]; is_draft?: boolean
  id: number; title: string; status: string; owner_user_id: string; expected_outcome: string | null
  actual_outcome: string | null; outcome_status: string | null; review_date: string | null
  baseline: number | null; measured_value: number | null; change_percent: number | null
}
export type BusinessReport = {
  weekly_results?: WeeklyResult[]
  tools_only?: boolean
  intelligence?: import("./weekly-intelligence-types").WeeklyIntelligence
  weekly_report?: boolean
  weekly_current?: boolean
  weekly_target_assessments?: WeeklyTargetAssessment[]
  metric_target_assessments?: MetricTargetAssessment[]
  analysis_job_id?: string
  report_id?: string; decision_report_id?: string | null; name: string; business_question: string; definition: ReportDefinition
  window: { start: string; end: string }; previous_window: { start: string; end: string }
  history_window: { start: string; end: string }; grain: string; analysis_grain?: string; dataset_count: number
  status: "ready" | "limited_coverage"; analysis_source: string; generated_at: string
  metrics: ReportMetric[]; findings: ReportFinding[]; included_findings: string[]
  observations: string[]; contrasts: string[]; recommendations: string[]; warnings: string[]; limitations: string[]
  action_plan?: Record<string, string>
  decisions: ReportDecision[]; decision_drafts?: ReportDecision[]
  anomaly_analysis?: ReportAnomalyAnalysis
  input_analysis?: ReportInputAnalysis
  outcome_forecast?: ReportOutcomeForecast
  weekly_anomaly_analysis?: ReportAnomalyAnalysis
  impact_analysis?: ImpactAnalysis | null
  review_decision?: ReportDecision
  decision_review_id?: string
  review_decision_missing?: boolean
  ai_analysis?: AIAnalysis | null
  source_analysis?: { run_id: string; engine_version: string; computed_at: string | null; note: string }
}

export function formatReportValue(value: number | null, currency?: string | null) {
  if (value === null || !Number.isFinite(value)) return "Unavailable"
  const validCurrency = currency && /^[A-Z]{3}$/.test(currency)
  return new Intl.NumberFormat("en", { ...(validCurrency ? { style: "currency", currency } : {}), maximumFractionDigits: 2 }).format(value)
}

export function editableDefinition(value: Partial<ReportDefinition>): ReportDefinition {
  const relationships = value.scope !== "single" && value.include_relationships !== false
  const roles = value.relationship_roles || (value.forecast_outcome ? { outcome: value.forecast_outcome, inputs: [] } : undefined)
  return { name: value.name ?? "", business_question: value.business_question || "", scope: value.scope ?? "multi",
    include_relationships: value.include_relationships ?? true,
    include_anomalies: value.include_anomalies ?? true,
    ...(value.weekly_targets ? { weekly_targets: selectedMetricTargets(value, "weekly_targets") } : {}),
    ...(value.metric_targets ? { metric_targets: selectedMetricTargets(value, "metric_targets") } : {}),
    ...(roles ? { relationship_roles: retainRelationshipRoles(roles, value.metrics || []) } : {}),
    seasonal_business: value.seasonal_business ?? false,
    include_ai_analysis: true,
    impact: value.scope === "single" ? null : value.impact ?? null,
    metrics: value.metrics || [], method: value.method || RELATIONSHIP_DEFAULTS.method, grain: value.grain || RELATIONSHIP_DEFAULTS.period,
    dimension_filters: value.dimension_filters || [],
    date_range: value.date_range || { start: "", end: "" }, advanced: false,
    filters: { minimum_abs_coefficient: value.filters?.minimum_abs_coefficient ?? RELATIONSHIP_DEFAULTS.minimumAbsCoefficient, minimum_observations: Math.max(MINIMUM_RELATIONSHIP_OBSERVATIONS, value.filters?.minimum_observations ?? RELATIONSHIP_DEFAULTS.minimumObservations) },
    lag: value.lag ? { ...value.lag, enabled: relationships, minimum: Math.min(RELATIONSHIP_DEFAULTS.maximumLag, value.lag.minimum), maximum: Math.min(RELATIONSHIP_DEFAULTS.maximumLag, value.lag.maximum) } : { enabled: relationships, minimum: RELATIONSHIP_DEFAULTS.lagPeriods, maximum: RELATIONSHIP_DEFAULTS.maximumLag, direction: "a_leads_b" },
    included_findings: relationships ? value.included_findings ?? null : null, source_run_id: relationships ? value.source_run_id ?? null : null,
    excluded_pairs: relationships && !value.relationship_roles ? reportExcludedPairs(value.metrics || [], value.excluded_pairs) : [],
    pair_directions: relationships && !value.relationship_roles ? reportPairDirections(value.metrics || [], value.pair_directions, value.pair_directions == null && value.lag ? value.lag.direction === "b_leads_a" ? "b_leads_a" : "a_leads_b" : undefined) : [] }
}

// Keep the builder expandable; single-source API snapshots intentionally have no timing settings.
export function restoreReportDraft(value: ReportDefinition): ReportDefinition {
  return editableDefinition(value.scope === "single"
    ? { ...value, scope: "multi", include_relationships: true, lag: undefined }
    : value)
}

export function reportPreviewDefinition(value: ReportDefinition): ReportDefinition {
  if (value.impact || new Set(value.metrics.map(metric => metric.dataset_id)).size !== 1) return value
  return { ...value, scope: "single", include_relationships: false, filters: editableDefinition({}).filters,
    lag: { enabled: false, minimum: 0, maximum: 0, direction: "a_leads_b" }, pair_directions: [], excluded_pairs: [],
    source_run_id: null, included_findings: null }
}

export function selectedMetricTargets(value: Pick<Partial<ReportDefinition>, "metrics" | "weekly_targets" | "metric_targets">, key: "weekly_targets" | "metric_targets") {
  const selected = new Set((value.metrics || []).map(metric => `${metric.dataset_id}:${metric.metric_key}`))
  return (value[key] || []).filter(target => selected.has(`${target.dataset_id}:${target.metric_key}`))
}

export function selectedReportDimensionFilters(value: Pick<ReportDefinition, "metrics" | "dimension_filters">) {
  const selected = new Set(value.metrics.map(metric => metric.dataset_id))
  return (value.dimension_filters || []).filter(filter => selected.has(filter.dataset_id))
}
