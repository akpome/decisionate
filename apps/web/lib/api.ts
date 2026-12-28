import {
  getActiveWorkspaceId,
  notifyWorkspaceAccessChanged,
} from "@/lib/workspace-context"
import { ApiReadCache } from "@/lib/api-read-cache"
import {
  dashboardUsesDatasetMetricMapping,
  defaultDashboardKey,
  getDashboardDefinition,
  isDashboardKey,
} from "@/features/dashboards/dashboard-definitions"

const configuredApiUrl =
  process.env.NEXT_PUBLIC_API_URL
    ?.trim()
    .replace(/\/$/, "")

function resolveApiUrl(value: string | undefined) {
  if (!value) {
    return "http://127.0.0.1:8000"
  }

  // Keep local development on HTTP, but never ship a non-local HTTP API URL
  // to a browser or server-rendered request.
  try {
    const parsed = new URL(value)
    const localHost = [
      "localhost",
      "127.0.0.1",
      "::1",
    ].includes(parsed.hostname)

    if (parsed.protocol === "http:" && !localHost) {
      parsed.protocol = "https:"
    }

    return parsed.toString().replace(/\/$/, "")
  } catch {
    return value
  }
}

export const API_URL =
  resolveApiUrl(configuredApiUrl)

export async function correlationRequest<T>(userId: string, path: string, init: RequestInit = {}, workspaceId?: string, options?: {
  timeoutMs?: number; notifyAvailability?: boolean; refreshSessionBeforeRequest?: boolean
}): Promise<T> {
  const session = options?.refreshSessionBeforeRequest ? { signal: init.signal } : undefined
  const response = await apiFetch(`${API_URL}/api/v2${path}`, {
    ...init, cache: "no-store",
    headers: { ...await workspaceJsonHeaders(userId, workspaceId, undefined, session), ...init.headers },
  }, options?.timeoutMs, options?.notifyAvailability)
  if (options?.refreshSessionBeforeRequest && response.status === 401) {
    throw new ApiError("Your sign-in session is no longer valid. Sign in again, then resume the preview.", 401)
  }
  if (!response.ok) await throwApiError(response, "Relationship analysis is unavailable")
  return response.json()
}

export type MarketingConsentRequest = {
  available: boolean
  text: string
  version: string
  language: "en" | "fr"
  sender_identity: string
  mailing_address: string
  reply_to: string
}

export type MarketingContact = {
  id: number
  email: string
  marketing_status: string
  email_verified: boolean
  suppression_reason: string | null
  consent_at: string | null
  primary_workspace_id: string | null
  lifecycle: { subscription_status: string; setup_status: string; engagement_status: string } | null
  last_successful_sync_at: string | null
  sync_error: string | null
  revision: number
  synced_revision: number
}

export type MarketingSender = {
  sender_identity: string
  mailing_address: string
  reply_to: string
  from_email: string
  from_name: string
}

export type MarketingSupport = {
  configuration: MarketingConsentRequest & MarketingSender & { enabled: boolean; sending: boolean; automation: Record<string, boolean> }
  contacts: (MarketingContact & { test_eligible: boolean })[]
  next_contact_id: number | null
  emails: { id: number; contact_id: number; message_type: string; status: string; due_at: string; reason: string | null }[]
  failed_jobs: { id: number; job_type: string; error: string; attempts: number }[]
}

export async function getMarketingConsent(language: "en" | "fr" = "en"): Promise<MarketingConsentRequest> {
  const response = await apiFetch(`${API_URL}/marketing/consent?language=${language}`, { cache: "no-store" })
  if (!response.ok) await throwApiError(response, "Email preferences are unavailable")
  return response.json()
}

export async function marketingRequest<T>(userId: string, path: string, init: RequestInit = {}): Promise<T> {
  const backgroundActivity = path === "/activity" && init.method?.toUpperCase() === "POST"
  const response = await apiFetch(`${API_URL}/marketing${path}`, {
    ...init, cache: "no-store", headers: { ...await workspaceHeaders(userId), "Content-Type": "application/json", ...init.headers },
  }, apiRequestTimeoutMs, !backgroundActivity)
  if (!response.ok) await throwApiError(response, "Email preferences could not be updated")
  return response.json()
}

export async function getMarketingPreview(userId: string, messageId: number): Promise<string> {
  const response = await apiFetch(`${API_URL}/marketing/admin/emails/${messageId}/preview`, { headers: await workspaceHeaders(userId), cache: "no-store" })
  if (!response.ok) await throwApiError(response, "Email preview is unavailable")
  return response.text()
}
export const apiAvailabilityChangedEvent =
  "decisionate:api-availability-changed"
const maxDashboardTitleLength = 120
const maxDashboardSubtitleLength = 220
const maxDashboardChartTitleLength = 80
const datasetPreferenceWriteQueues =
  new Map<string, Promise<void>>()

type ApiErrorBody = {
  detail?: string | {
    msg?: string
  }[]
  message?: string
}

async function readApiErrorMessage(
  response: Response,
  fallbackMessage: string
) {
  try {
    const body =
      (await response.json()) as ApiErrorBody

    if (typeof body.detail === "string") {
      return body.detail
    }

    if (Array.isArray(body.detail)) {
      const messages = body.detail
        .map((item) => item.msg)
        .filter(Boolean)

      if (messages.length > 0) {
        return messages.join(", ")
      }
    }

    if (body.message) {
      return body.message
    }
  } catch {
    return fallbackMessage
  }

  return fallbackMessage
}

export type DecisionListLifecycle =
  | "all"
  | "active"
  | "archived"

export type DecisionListSort =
  | "created_desc"
  | "created_asc"
  | "updated_desc"
  | "review_asc"
  | "review_desc"

export type DecisionOutcomeWorkflowState =
  | "planned"
  | "pending"
  | "recorded"
  | "evaluated"

export type DecisionAttentionWorkflowState =
  | "required"

export type DecisionLearningWorkflowState =
  | "captured"
  | "pending"

export type DecisionNotesWorkflowState =
  | "added"
  | "pending"

export type DecisionReviewWorkflowState =
  | "scheduled"
  | "overdue"
  | "upcoming"

export type DecisionListOptions = {
  mine?: boolean
  status?: DecisionStatus
  category?: DecisionCategory
  attentionState?: DecisionAttentionWorkflowState
  outcomeState?: DecisionOutcomeWorkflowState
  learningState?: DecisionLearningWorkflowState
  notesState?: DecisionNotesWorkflowState
  reviewState?: DecisionReviewWorkflowState
  lifecycle?: DecisionListLifecycle
  search?: string
  sort?: DecisionListSort
  limit?: number
  offset?: number
}

export type SupportRequestPayload = {
  request_type: "support" | "bug" | "feature"
  requester_email: string
  subject: string
  message: string
  page_url?: string
}

export type SupportRequestResponse = {
  accepted: boolean
  message: string
}

export type GuidanceTurn = { role: "user" | "assistant"; content: string }
export type GuidanceSource = {
  chunk_id: string
  title: string
  section: string
  content: string
  route: string
  reviewed_on: string
}
export type GuidanceResponse = {
  answer: string
  mode: "ai" | "documentation" | "unavailable"
  sources: GuidanceSource[]
  suggested_questions?: string[]
  related_answers?: { question: string; source: GuidanceSource }[]
  contact_support: boolean
}

export type DatasetAnalyticsManifest = {
  engine: string
  storage_format: string
  workspace_namespace: string
  table_name: string
  parquet_path: string
  bigquery_table_id?: string | null
}

export type DatasetSummary = {
  id: number
  workspace_id?: string | null
  source_type?: string | null
  source_label?: string | null
  source_config?: string | null
  file_name: string
  original_file_name?: string
  row_count: number
  column_count: number
  analytics?: DatasetAnalyticsManifest
  created_at?: string
}

export type EntityType = "customer" | "product"

export type EntityMetricTotal = { name: string; columns: Record<string, string> }

export type LinkedEntityTotals = {
  metrics: Array<{ name: string; unit: string; currency: string | null }>
  rows: Array<{ canonical_key: string; name: string; values: Array<number | null> }>
  limited: boolean
}

export type EntityMatchingPayload = {
  dataset_ids: number[]
  entity_type: EntityType
  dataset_name?: string
  key_columns?: Record<string, string[]>
  metric_columns?: Record<string, string[]>
  date_columns?: Record<string, string>
  start_date?: string | null
  end_date?: string | null
  approved_match_keys?: string[]
  review_uncertain_matches?: boolean
  reviewed_match_keys?: string[]
  include_summary?: boolean
  metric_totals?: EntityMetricTotal[]
  confirm_distinct_records?: boolean
  replace_existing?: boolean
}

export type EntityMatchingDatasetMetadata = {
  dataset_id: number
  file_name: string
  columns: string[]
  default_key_columns: string[]
  metric_columns: string[]
  default_metric_columns: string[]
  date_columns: string[]
  default_date_column: string | null
  date_ranges?: Record<string, { start: string | null; end: string | null }>
}

export type EntityMatchingMetadata = {
  entity_type: EntityType
  datasets: EntityMatchingDatasetMetadata[]
}

export type EntityMatchingPreview = {
  output_format: "linked_history"
  metric_totals_validated?: boolean
  entity_type: EntityType
  datasets: Array<{
    dataset_id: number
    file_name: string
    key_columns: string[]
    candidate_row_count: number
    unmatched_row_count: number
  }>
  candidate_row_count: number
  matched_group_count: number
  matched_row_count: number
  unmatched_row_count: number
  review_group_count: number
  review_groups: Array<{
    canonical_key: string
    review_key: string
    display_name: string
    confidence: number
    match_count: number
    sources: Array<{ dataset_id: number; file_name: string; row: number; keys: string[] }>
  }>
}

export type EntityMatchingReview = {
  review_required: true
  review_groups: EntityMatchingPreview["review_groups"]
  review_group_count: number
}

export type EntityMatchingRun = {
  entity_type: EntityType
  dataset_count: number
  source_row_count: number
  matched_row_count: number
  unmatched_row_count: number
  canonical_entity_count: number
  confidence_breakdown: Record<string, number>
  unified_dataset_id?: number
  unified_dataset_name?: string
  unified_dataset_row_count?: number
  warnings: string[]
  entity_totals?: LinkedEntityTotals | null
  summary: Array<{ canonical_key: string; name: string; metrics: Array<{
    label: string; value: number; aggregation: string; unit: string; currency: string | null
    source_dataset_id?: string; source_column?: string
  }> }>
  entities: Array<{
    id: number
    canonical_key: string
    display_name?: string | null
    confidence: number
    source_count: number
    match_count: number
    confirmed?: boolean
    sources: Array<{
      dataset_id: number
      file_name: string
      row: number
      field: string
      value: string
      method: string
    }>
  }>
}

export type EntityMatchSummary = {
  identity_count: number
  linked_row_count: number
  unlinked_row_count: number
  summary: EntityMatchingRun["summary"]
  datasets: Pick<DatasetSummary, "id" | "file_name">[]
  totals: EntityMetricTotal[]
  warnings: string[]
}

export type MetricRecommendation = {
  columnKey: string
  semanticKey: string
  classification: string
  aggregation: string
  unit: string
  currency?: string | null
  reason: string
  formula?: string
  defaultSelected?: boolean
}

export type DatasetMetricRecommendations = {
  policyVersion: string
  connectorSchemaVersion: string | null
  connectorKey: string
  datasetKey: string
  grain?: string
  recommended: MetricRecommendation[]
  optional: MetricRecommendation[]
  derived: MetricRecommendation[]
  skipped: { semanticKey: string; reasonCode: string }[]
  userHasExplicitSelection: boolean
  savedSelection: string[] | null
  missingSelectedColumns: string[]
  unavailableSelectedColumns?: string[]
  savedPolicyUnavailable?: boolean
  uiEnabled: boolean
}

export type DatasetMetricSelectionResponse = {
  dataset_id: number
  file_name: string
  numeric_columns: string[]
  selected_metric_columns: string[]
  metric_profile?: {
    curated_recommendations?: DatasetMetricRecommendations
    objective: string
    recommended_metric_columns: string[]
    ambiguous_metric_columns: string[]
    advanced_metric_columns: string[]
    available_metric_columns: string[]
    dimension_columns: string[]
    time_columns: string[]
    excluded_columns: string[]
    fields: Array<{
      column: string
      role: string
      status: string
      score: number
      confidence: number
      reason: string
      exclusion_reason?: string | null
      completeness: number
      distinct_count: number
      unique_ratio: number
      registry?: {
        canonical_name: string
        patterns: string[]
        business_definition: string
        unit: string
        aggregation: string
        direction: string
        time_grains: string[]
        business_functions: string[]
        target_or_driver: string
        derived: boolean
      } | null
    }>
  }
}

export type DatasetJoinMetadata = {
  date_ranges?: Record<string, { start: string; end: string }>
  date_periods?: Record<string, "daily" | "monthly">
  dataset_id: number
  file_name: string
  row_count: number
  columns: string[]
  date_columns: string[]
  numeric_columns: string[]
  dimension_columns?: string[]
  default_date_column?: string | null
  date_range: {
    start?: string | null
    end?: string | null
  }
}

export type DatasetJoinSelection = {
  key_columns?: string[]
  dataset_id: number
  dimension_filter?: DimensionFilter
  date_column?: string
  metric_column?: string | null
  metric_columns?: string[] | null
}

export type DatasetJoinResult = {
  dimension_filters?: DatasetDimensionFilter[]
  join_version?: number
  primary_dataset_id: number
  derived_dataset_id?: number | null
  derived_dataset?: DatasetSummary | null
  dataset_ids: number[]
  join_key: string
  join_type: "inner" | "left" | "outer"
  key_columns?: string[]
  period: DashboardAggregation | "columns"
  aggregation_type: DashboardValueAggregation
  start_date?: string | null
  end_date?: string | null
  period_filter: ForecastPeriodFilter | "all"
  matched_period_count: number
  available_period_count: number
  coverage_percent: number
  datasets: Array<{
    dataset_id: number
    file_name: string
    date_column: string | null
    metric_column: string
    label: string
    column_type: "numeric" | "categorical"
    source_rows: number
    usable_rows: number
    period_count: number
  }>
  rows: Array<{
    period?: string
    [key: string]: string | number | null | undefined
  }>
  decision_context: string
}

export type DatasetRelationshipSelection = {
  dataset_id: number
  date_column: string
  metric_column: string
  dimension_filter?: DimensionFilter | null
}

export type DatasetRelationshipPayload = {
  name: string
  left: DatasetRelationshipSelection
  right: DatasetRelationshipSelection
  period: DashboardAggregation
  aggregation: DashboardValueAggregation
  method: "pearson" | "spearman"
  minimum_observations?: number
  maximum_lag?: number
  lag_direction?: "a_leads_b" | "b_leads_a" | "auto"
  lag_mode: "automatic" | "manual"
  lag_periods: number
}

export type DatasetRelationship = {
  id?: number | null
  name: string
  left: DatasetRelationshipSelection
  right: DatasetRelationshipSelection
  left_dataset_name: string
  right_dataset_name: string
  period: DashboardAggregation
  aggregation: DashboardValueAggregation
  method: "pearson" | "spearman"
  minimum_observations?: number
  maximum_lag?: number
  lag_direction?: "a_leads_b" | "b_leads_a" | "auto"
  direction_setting?: "a_leads_b" | "b_leads_a" | "auto" | null
  direction_suggestion?: { direction: "a_leads_b" | "b_leads_a" | null; source: string; message: string } | null
  lag_mode?: "automatic" | "manual"
  lag_periods: number
  matched_period_count: number
  correlation?: number | null
  relationship_strength: string
  direction: string
  association_summary?: string | null
  delay_description?: string | null
  lag_credibility?: "credible" | "limited_evidence" | "insufficient_data" | "manual" | "unknown"
  lag_candidates?: Array<{
    lag_periods: number
    matched_period_count: number
    correlation?: number | null
    neighbor_count?: number
    same_direction_neighbor_count?: number
    stability?: number
    credible?: boolean | null
    score?: number | null
  }>
  causation_disclaimer?: string
  evidence: Array<{
    period: string
    left_value?: number | null
    right_value?: number | null
  }>
  decision_context: string
  status: "ready" | "insufficient_data" | "unavailable"
}

export type DatasetMetricSummary = {
  column: string
  total?: number
  average?: number
  min?: number
  max?: number
  minimum?: number
  maximum?: number
}

export type DatasetMetricsResponse = {
  dataset_id: number
  file_name: string
  metrics: DatasetMetricSummary[]
  date_columns?: string[]
  default_date_column?: string | null
}

export type DimensionFilter = { column: string; values: (string | null)[] }
export type DatasetDimensionFilter = DimensionFilter & { dataset_id: number }
export type DimensionOptions = {
  columns: { column: string; label: string }[]
  values: (string | null)[]
  next_offset: number | null
}

export type DatasetAIAnalysisResponse = {
  date_column?: string | null
  dimension_filter?: DimensionFilter | null
  dataset_id: number
  metric?: string | null
  ai_analysis: AIAnalysis
}

export type DatasetAnomalyPoint = {
  period: string
  value: number
  baseline: number
  deviation: number
  score: number
  direction: "high" | "low"
}

export type DatasetAnomalyMetric = {
  metric: string
  status: "ready" | "insufficient_data"
  observation_count: number
  anomaly_count: number
  method?:
    | "median_absolute_deviation"
    | "interquartile_range"
    | "standard_deviation"
    | "constant_series"
    | null
  threshold?: number | null
  baseline?: number | null
  spread?: number | null
  anomalies: DatasetAnomalyPoint[]
  message?: string | null
}

export type DatasetAnomaliesResponse = {
  dimension_filter?: DimensionFilter | null
  dataset_id: number
  file_name: string
  status: "ready" | "insufficient_data" | "unavailable"
  message?: string | null
  date_column?: string | null
  metric?: string | null
  available_metrics: string[]
  period_filter: ForecastPeriodFilter | "all"
  start_date?: string | null
  aggregation: DashboardAggregation
  aggregation_type: DashboardValueAggregation
  sensitivity: "high" | "medium" | "low"
  minimum_observations: number
  method_description: string
  data_notes: string[]
  total_anomaly_count: number
  metrics: DatasetAnomalyMetric[]
}

export type DatasetSourceStatus =
  | "available"
  | "needs_setup"
  | "planned"

export type DatasetSourceOption = {
  type: string
  label: string
  category?: string
  connection_type?: string
  oauth_account_key?: string
  sync_modes?: string[]
  config_keys?: string[]
  required_config_keys?: string[]
  config_options?: Record<
    string,
    Array<{
      value: string
      label: string
    }>
  >
  status: DatasetSourceStatus
  description: string
  availability_note?: string | null
  optional_dependencies?: string[]
  environment_keys?: string[]
  environment_configured?: boolean
  configured_environment_keys?: string[]
  provider_setting_keys?: string[]
  missing_provider_setting_keys?: string[]
}

export type DataSourceConnectionStatus =
  | "draft"
  | "planned"
  | "needs_setup"
  | "connected"
  | "error"

export type DataSourceConnection = {
  id: number
  user_id: string
  workspace_id?: string | null
  source_type: string
  source_label: string
  source_status?: DatasetSourceStatus | null
  availability_note?: string | null
  environment_configured?: boolean | null
  display_name: string
  status: DataSourceConnectionStatus
  has_config: boolean
  required_config_keys?: string[]
  configured_config_keys?: string[]
  missing_config_keys?: string[]
  dataset_id?: number | null
  dataset_file_name?: string | null
  dataset_ids?: number[]
  dataset_file_names?: string[]
  configured_resource_types?: string[]
  oauth_account_key?: string | null
  oauth_account_value?: string | null
  oauth_account_options?: {
    id: string
    label: string
  }[]
  configured_customer_id?: string | null
  configured_object_type?: string | null
  last_synced_at?: string | null
  initial_sync_status?:
    | "pending"
    | "initial"
    | "backfill"
    | "complete"
    | "failed"
    | null
  initial_sync_error?: string | null
  initial_sync_message?: string | null
  initial_sync_earliest_date?: string | null
  initial_sync_days?: number | null
  initial_backfill_days?: number | null
  initial_backfill_months?: number | null
  advanced_sync_max_days?: number | null
  retention_start_date?: string | null
  retention_end_date?: string | null
  analysis_status?:
    | "pending"
    | "running"
    | "complete"
    | "failed"
    | null
  authorization_error?: string | null
  authorization_error_at?: string | null
  sync_enabled?: boolean
  sync_interval_hours?: number
  sync_time_of_day?: string | null
  sync_timezone?: string | null
  sync_timezone_configured?: boolean
  sync_day_of_week?: number | null
  ingestion_job?: DataIngestionJob | null
  ingestion_children?: DataIngestionJob[]
  analysis_job?: DataIngestionJob | null
  created_at?: string
  updated_at?: string
}

export type DataIngestionJob = {
  id: number
  connection_id?: number | null
  parent_job_id?: number | null
  object_type?: string | null
  job_type: string
  status: "queued" | "running" | "succeeded" | "no_data" | "failed"
  error_message?: string | null
  created_at?: string | null
  started_at?: string | null
  completed_at?: string | null
}

export type DataIngestionJobResponse = DataIngestionJob & {
  result?: Record<string, unknown> | null
}

export type DataSourceConnectionCreatePayload = {
  source_type: string
  sync_timezone?: string
  display_name?: string
  connection_config?: Record<string, unknown>
}

export type DataSourceConnectionUpdatePayload = {
  display_name?: string
  connection_config?: Record<string, unknown>
}

export type DataSourceConnectionSchedulePayload = {
  enabled: boolean
  interval_hours: number
  time_of_day: string
  timezone: string
  day_of_week: number
}

export type DataSourceConnectionSyncResult = {
  connection_id: number
  status?: "queued" | "synced" | "no_data" | "error"
  job_id?: number
  message?: string
  dataset_id?: number
  workspace_id?: string | null
  source_type?: string
  source_label?: string
  source_config?: string | null
  file_name?: string
  file_path?: string
  row_count?: number
  column_count?: number
  report?: Record<string, unknown>
  datasets?: DataSourceConnectionSyncResult[]
}

export type DataSourceConnectionSyncPayload = {
  advanced_date_range?: boolean
  start_date?: string
  end_date?: string
  dimensions?: string[]
  metrics?: string[]
}

export type BillingStatus = {
  billing_enabled?: boolean
  configured: boolean
  provider: string
  workspace_id: string
  plan: string
  status: string
  raw_status?: string
  trial_started?: boolean
  subscription_management_required?: boolean
  price_id?: string | null
  current_period_end?: string | null
  cancel_at_period_end: boolean
  customer_portal_available: boolean
  plan_name: string
  billing_model: "direct" | "agency"
  billing_interval: "month" | "year"
  monthly_price_cents?: number | null
  included_client_workspaces?: number | null
  client_workspace_limit?: number | null
  client_workspaces_used: number
  additional_client_workspaces: number
  additional_client_workspace_price_cents: number
  additional_client_workspace_annual_price_cents: number
  additional_client_workspace_ai_credits: number
  additional_ai_credit_packs: number
  ai_credit_pack_size: number
  ai_credit_pack_price_cents: number
  ai_credit_topup_price_cents: number
  ai_credit_pack_configured: boolean
  included_ai_credits: number
  annual_additional_client_workspace_ai_credits: number
  annual_ai_credit_limit: number
  ai_credits_used: number
  ai_credits_remaining: number
  ai_credit_pool_workspace_id: string
  ai_credit_topup_credits: number
  ai_credit_low_balance: boolean
  ai_credit_low_balance_threshold: number
  ai_credit_topup_configured: boolean
  ai_configured: boolean
  ai_credit_purchase_allowed: boolean
  ai_credit_purchase_reason: string
  access_status: string
  access_allowed: boolean
  requires_billing_action: boolean
  grace_period_end?: string | null
  days_remaining?: number | null
  access_reason: string
  plan_options: BillingPlanOption[]
}

export type BillingAccessStatus = {
  billing_enabled?: boolean
  workspace_id: string
  billing_workspace_id: string
  plan: string
  status: string
  raw_status?: string
  access_allowed: boolean
  requires_billing_action: boolean
  current_period_end?: string | null
  grace_period_end?: string | null
  days_remaining?: number | null
  reason: string
}

export type BillingPlanOption = {
  plan: string
  available?: boolean
  name: string
  billing_model: "direct" | "agency"
  monthly_price_cents?: number | null
  annual_price_cents?: number | null
  included_client_workspaces?: number | null
  ai_credit_limit: number
  annual_ai_credit_limit: number
  configured: boolean
  monthly_configured: boolean
  annual_configured: boolean
}

export type PublicPlanCatalog = { currency: string; plans: BillingPlanOption[] }

export async function getPublicBillingPlans(): Promise<PublicPlanCatalog> {
  const response = await apiFetch(`${API_URL}/api/v2/application/plans`, { cache: "no-store" })
  if (!response.ok) await throwApiError(response, "Pricing is temporarily unavailable")
  return response.json()
}

export type BillingCheckoutPayload = {
  plan?: string
  billing_interval?: "month" | "year"
  additional_client_workspaces?: number
  additional_ai_credit_packs?: number
}

export type BillingCheckoutResponse = {
  checkout_url: string
  session_id: string
}

export type AICreditTopupResponse = {
  checkout_url: string
  session_id: string
  credit_packs: number
  credits: number
}

export type AICreditPurchaseConfirmation = {
  status: "confirmed" | "pending" | "expired" | "failed"
  credits: number
  credits_remaining: number
  purchased_credits_remaining: number
}

export type BillingPortalResponse = {
  portal_url: string
}

export type OAuthStartResponse = {
  authorization_url: string
  source_type: string
  expires_in_seconds: number
}

export type DashboardAggregation =
  | "daily"
  | "weekly"
  | "quarterly"
  | "monthly"

export type DashboardValueAggregation =
  | "sum"
  | "avg"
  | "min"
  | "max"
  | "count"

export type DashboardGroupPreference = {
  filter: DimensionFilter
  metric: string
  active: boolean
}

export type DashboardGroupQuery = {
  filter: DimensionFilter
  metric: string
  date_column: string
  start_date: string
  end_date: string
  aggregation: DashboardAggregation
  aggregation_type: DashboardValueAggregation
}

export type DashboardGroupResult = {
  series: { value: string | null; points: { period: string; amount: number }[] }[]
  has_summarized_data: boolean
  metric_aggregation: string | null
  dimension_label?: string
  cross_source_months_omitted?: number
  cross_source_days_omitted?: number
}

export type SharedDashboardGroupChart = {
  query: DashboardGroupQuery
  chart_type: "line" | "bar" | "area"
  scale_mode: "actual" | "indexed"
  metric_target: number
  data: DashboardGroupResult
}

export type ForecastPeriodFilter =
  | "1m"
  | "1q"
  | "6m"
  | "1y"
  | "2y"
  | "3y"
  | "5y"
  | "all"

export type ForecastQueryOptions = {
  includeSaveToken?: boolean
  dateColumn?: string
  startDate?: string
  periodFilter?: ForecastPeriodFilter
  aggregation?: DashboardAggregation
  aggregationType?: DashboardValueAggregation
  seasonalBusiness?: boolean
  dimensionFilter?: DimensionFilter
}

export type DashboardPreferencePayload = {
  dimensionFilter?: DimensionFilter | null
  groupComparison?: DashboardGroupPreference | null
  targetMetric?: string | null
  title?: string
  subtitle?: string
  selectedMetrics?: string[]
  aggregation?: DashboardAggregation
  aggregationType?: DashboardValueAggregation
  chartType?: "line" | "bar" | "area"
  scaleMode?: "actual" | "indexed"
  periodFilter?:
    | "1m"
    | "1q"
    | "6m"
    | "1y"
    | "2y"
    | "3y"
    | "5y"
    | "all"
  dashboardTemplate?:
    | "executive"
    | "performance"
    | "comparison"
  startDate?: string
  metricMappings?: Record<string, DashboardMetricMapping>
  endDate?: string
  chartTitles?: Record<string, DashboardChartTitles>
  joinedDatasetResult?: DatasetJoinResult
}

export type DashboardMetricMapping = {
  primary?: string
  secondary?: string
  operationsValue?: string
  category?: string
  stage?: string
  date?: string
}

export type DashboardChartTitleKey =
  | "trend"
  | "mix"
  | "operations"
  | "outcome"

export type DashboardChartTitles = Partial<
  Record<DashboardChartTitleKey, string>
>

export type SelectedDashboardPreference = {
  selected_dashboard: string
}

export type DatasetPreferenceResponse = {
  selected_dataset_id: number | null
  selected_metric?: string | null
  metric_targets?: Record<string, Record<string, number>> | null
  dashboard_preferences?: Record<
    string,
    DashboardPreferencePayload
  > | null
  dashboard_dataset_ids?: Record<string, number> | null
  dashboard_views?: Record<
    string,
    Record<string, DashboardPreferencePayload>
  > | null
}

export type DatasetShareLink = {
  dataset_id: number
  dashboard?: string
  share_token: string
  share_enabled: boolean
}

export type DatasetShareStatus = {
  dataset_id: number
  dashboard?: string
  share_enabled: boolean
}

export type DatasetShareResult = {
  dataset_id: number
  dashboard?: string
  share_token: string | null
  share_enabled: boolean
}

export type StopAllDatasetSharingResult = {
  datasets_updated: number
  legacy_shares_cleared?: number
  dashboard_shares_deleted: number
  shares_stopped?: number
  share_enabled: boolean
}

export type AllDatasetSharingStatus = {
  datasets_checked: number
  legacy_shares: number
  dashboard_shares: number
  shares_active: number
  share_enabled: boolean
}

export type WeeklyReportPreference = {
  enabled: boolean
  cadence: "weekly"
  delivery_day:
    | "monday"
    | "tuesday"
    | "wednesday"
    | "thursday"
    | "friday"
    | "saturday"
    | "sunday"
  recipient_emails: string[]
  metric_focus: string[]
  business_report_id?: string | null
  weekly_settings_configured?: boolean
  metric_targets: Record<string, number | null>
  relationship_focus: number[]
  include_recommendations: boolean
  subject_prefix: string
  last_sent_at?: string | null
  last_send_status?: string | null
  last_send_error?: string | null
}

export type AIAnalysis = {
  source: string
  model?: string | null
  metric?: string | null
  fallback_reason?:
    | "not_configured"
    | "unsupported_provider"
    | "provider_unavailable"
    | "credits_exhausted"
    | null
  summary: string
  recommendations: string[]
  recommendation_details?: Array<{
    text: string
    priority: "high" | "medium" | "low"
    score: number
    reason: string
  }>
  risks: string[]
  confidence: "high" | "medium" | "low"
  learning_context?: {
    learning_scope?:
      | "workspace"
      | "dataset"
      | "metric"
      | "decision"
    recorded_lesson_count: number
    recorded_outcome_count: number
    recorded_recommendation_count: number
    successful_outcome_count: number
    partially_successful_outcome_count: number
    unsuccessful_outcome_count: number
    historical_success_rate?: number | null
    sampled_lesson_count: number
    sampled_evidence_count: number
  } | null
}

export type WeeklyReportDeliveryResult = {
  status: "sent"
  workspace_id: string
  delivered_count: number
  recipients: string[]
  subject: string
  metrics_count: number
  sent_at: string
}

export type WeeklyReportDeliveryLog = {
  id: number
  status: "sent" | "test_sent" | "failed" | "test_failed" | "skipped"
  recipients: string[]
  subject: string
  delivered_count: number
  metrics_count: number
  error?: string | null
  attempted_at: string
}

export type WeeklyReportDeliveryConfig = {
  email_delivery_configured: boolean
  email_delivery_source?:
    | "decisionate"
    | "unconfigured"
  email_delivery_provider?:
    | "resend"
    | "smtp"
    | "unconfigured"
  scheduler_configured: boolean
  required_email_environment_keys: string[]
  optional_email_environment_keys: string[]
  scheduler_environment_key: string
  scheduler_header_name: string
  send_due_endpoint: string
  ai_provider_configured?: boolean
  ai_provider?: string
  ai_model?: string | null
}

export type AIStatus = {
  configured: boolean
  provider: string
  model?: string | null
}

export type PlatformAdminOverview = {
  organization_count: number
  member_count: number
  dataset_count: number
  decision_count: number
  recommendation_count: number
  evaluated_recommendation_count: number
  successful_recommendation_count: number
  recommendation_success_rate?: number | null
  evaluated_decision_count: number
  lesson_count: number
  alert_delivery_count: number
  failed_alert_delivery_count: number
  usage_event_count: number
  alert_status?: {
    server_smtp_configured: boolean
    scheduler_configured: boolean
  }
  ai_status: AIStatus
  analytics_status: {
    engine?: string
    storage_format?: string
    error?: string
  }
}

export type PlatformAdminOrganization = {
  id: number
  name: string
  owner_user_id: string
  owner_account_id?: string | null
  owner_email?: string | null
  owner_name?: string | null
  business_type?: string | null
  country?: string | null
  industry?: string | null
  company_size?: string | null
  agency_client_count?: string | null
  role?: string | null
  primary_goal?: string | null
  client_workspace_count?: number
  created_at?: string | null
  plan: string
  subscription_status: string
  billing_expires_at?: string | null
  account_status?: "free" | "trial" | "trial_expired" | "paid" | "managed" | string
  trial_started_at?: string | null
  trial_ends_at?: string | null
  billing_provider?: string | null
  billing_interval?: string | null
  provider_customer_id?: string | null
  provider_subscription_id?: string | null
  price_id?: string | null
  current_period_start?: string | null
  cancel_at_period_end?: boolean
  canceled_at?: string | null
  additional_client_workspaces?: number
  additional_ai_credit_packs?: number
  ai_credits_used?: number
  ai_credit_limit?: number
  ai_credits_remaining?: number
  last_activity_at?: string | null
  member_count: number
  dataset_count: number
  decision_count: number
  evaluated_decision_count: number
  connectors?: Array<{
    source_type: string
    label: string
    status: string
    connection_count: number
    reconnect_required_count?: number
    last_synced_at?: string | null
  }>
}

export type PlatformAdminUser = {
  clerk_user_id: string
  email?: string | null
  name?: string | null
  access_paused?: boolean
  organization_count: number
  organization_names: string[]
  account_types: string[]
  account_profiles?: Array<{
    account_type: string
    account_name: string
    workspace_name?: string
    workspace_id?: number
    role?: string
  }>
  roles: string[]
  owner: boolean
  protected?: boolean
  platform_admin?: boolean
  platform_admin_permissions?: string[]
}

export type PlatformAdminPermissionDefinition = {
  key: string
  label: string
}

export type PlatformAdminAccessDetails = {
  custom_domain_enabled?: boolean
  allowed: boolean
  full_access: boolean
  permissions: string[]
  available_permissions: PlatformAdminPermissionDefinition[]
}

export type PlatformAdminAdministrator = {
  user_id: string
  email?: string | null
  permissions: string[]
}

export type PlatformAdminDeleteResponse = {
  deleted: boolean
  summary: Record<string, number>
}

export type PlatformAdminIdentityLink = {
  internal_user_id: string
}

export type PlatformAdminMember = {
  id: number
  clerk_user_id: string
  email?: string | null
  role: string
  created_at?: string | null
}

export type PlatformAdminInvite = {
  id: number
  email: string
  role: string
  status: string
  created_at?: string | null
}

export type PlatformAdminAuditEvent = {
  id: number
  admin_user_id: string
  organization_id?: number | null
  target_user_id?: string | null
  target_email?: string | null
  action: string
  details?: string | null
  created_at?: string | null
}

export type PlatformAdminAlertDelivery = {
  id: number
  workspace_id: string
  organization_name?: string | null
  status: string
  recipients: string[]
  subject: string
  delivered_count: number
  metrics_count: number
  error?: string | null
  attempted_at?: string | null
}

export type PlatformAdminUsageRoute = {
  route: string
  method: string
  event_count: number
  successful_count: number
  failed_count: number
}

export type PlatformAdminUsageEvent = {
  id: number
  actor_user_id?: string | null
  workspace_id?: string | null
  organization_name?: string | null
  route: string
  method: string
  status_code: number
  duration_ms: number
  created_at?: string | null
}

export type PlatformAdminAICreditSegment = {
  segment: string
  credits: number
  requests: number
  active_users: number
  workspaces: number
}

export type PlatformAdminAICreditUser = {
  user_id: string
  segment: string
  credits: number
  requests: number
  workspaces: number
  attributed: boolean
}

export type PlatformAdminAICreditWorkspace = {
  workspace_id: string
  organization_name?: string | null
  segment: string
  credits: number
  requests: number
  active_users: number
}

export type PlatformAdminUsage = {
  period_days: number
  period_start: string
  period_end: string
  total_events: number
  successful_events: number
  failed_events: number
  active_users: number
  active_workspaces: number
  average_duration_ms: number
  ai_requests: number
  ai_tokens: number
  ai_credits: number
  ai_credit_segments: PlatformAdminAICreditSegment[]
  ai_credit_users: PlatformAdminAICreditUser[]
  ai_credit_workspaces: PlatformAdminAICreditWorkspace[]
  top_routes: PlatformAdminUsageRoute[]
  recent_events: PlatformAdminUsageEvent[]
}

export type PlatformAdminEmailSettings = {
  configured: boolean
  source: "database" | "environment" | "unconfigured"
  provider: "smtp" | "resend"
  resend_from_email: string
  resend_from_name: string
  resend_api_key_set: boolean
  smtp_host: string
  smtp_port: number
  smtp_username: string
  smtp_password_set: boolean
  smtp_from_email: string
  smtp_from_name: string
  smtp_use_tls: boolean
  smtp_use_ssl: boolean
  smtp_timeout_seconds: number
}

export type PlatformAdminEmailSettingsUpdate = {
  provider: "smtp" | "resend"
  resend_api_key?: string
  clear_resend_api_key?: boolean
  resend_from_email: string
  resend_from_name: string
  smtp_host: string
  smtp_port: number
  smtp_username: string
  smtp_password?: string
  clear_password?: boolean
  smtp_from_email: string
  smtp_from_name: string
  smtp_use_tls: boolean
  smtp_use_ssl: boolean
}

export type MaintenanceNotice = {
  id: number
  message: string
  scheduled_at: string
  status: "active" | "completed"
}

export type PlatformAdminMaintenanceResult = MaintenanceNotice & {
  email_sent_count: number
  email_failed_count: number
  email_failure_message?: string | null
}

export type PlatformAdminMaintenanceUpdate = {
  message: string
  scheduled_at: string
}

export type PlatformAdminCreditSettings = {
  source: "database" | "environment/default"
  free_ai_credits: number
  professional_ai_credits: number
  agency_ai_credits: number
  additional_client_workspace_ai_credits: number
  ai_credit_pack_size: number
  professional_monthly_price_cents: number
  professional_annual_price_cents: number
  agency_monthly_price_cents: number
  agency_annual_price_cents: number
  agency_subdomain_monthly_price_cents: number
  agency_subdomain_annual_price_cents: number
  agency_custom_domain_monthly_price_cents: number
  agency_custom_domain_annual_price_cents: number
  additional_client_workspace_monthly_price_cents: number
  additional_client_workspace_annual_price_cents: number
  ai_credit_pack_price_cents: number
  ai_credit_topup_price_cents: number
  professional_price_id: string
  professional_annual_price_id: string
  agency_price_id: string
  agency_annual_price_id: string
  agency_subdomain_price_id: string
  agency_subdomain_annual_price_id: string
  agency_custom_domain_price_id: string
  agency_custom_domain_annual_price_id: string
  client_workspace_addon_price_id: string
  client_workspace_addon_annual_price_id: string
  ai_credit_pack_price_id: string
  ai_credit_topup_price_id: string
  updated_at?: string | null
}

export type PlatformAdminCreditSettingsUpdate = Partial<
  Omit<PlatformAdminCreditSettings, "source" | "updated_at">
>

export type PublicSharedDashboardResponse = {
  group_chart?: SharedDashboardGroupChart
  branding: {
    name: string
    logo_url?: string | null
    primary_color?: string | null
    accent_color?: string | null
  }
  dataset: {
    dimension_filter?: DimensionFilter | null
    dimension_filters?: DatasetDimensionFilter[]
    file_name: string
    row_count?: number
    source_type?: string | null
    source_label?: string | null
    source_config?: string | null
    preview?: Record<
      string,
      string | number | Date | null | undefined
    >[]
    metrics: {
      column: string
      total?: number
      average?: number
      min?: number
      max?: number
      minimum?: number
      maximum?: number
    }[]
    chart?: {
      x_key?: string
      y_key?: string
      data?: Record<
        string,
        string | number | Date | null | undefined
      >[]
    }
  }
  preference: {
    selected_metric?: string | null
    target_metric?: string | null
    metric_targets?: Record<
      string,
      Record<string, number>
    > | null
    dashboard_preferences?: Record<
      string,
      {
        title?: string
        subtitle?: string
        selectedMetrics?: string[]
        aggregation?: DashboardAggregation
        aggregationType?: DashboardValueAggregation
        chartType?: "line" | "bar" | "area"
        scaleMode?: "actual" | "indexed"
        periodFilter?:
          | "1m"
          | "1q"
          | "6m"
          | "1y"
          | "2y"
          | "3y"
          | "5y"
          | "all"
        dashboardTemplate?:
          | "executive"
          | "performance"
          | "comparison"
        startDate?: string
        metricMappings?: Record<
          string,
          Record<string, string>
        >
        chartTitles?: Record<
          string,
          DashboardChartTitles
        >
        joinedDatasetResult?: DatasetJoinResult
      }
    > | null
    dashboard_views?: Record<
      string,
      Record<string, DashboardPreferencePayload>
    > | null
    joined_dataset_result?: DatasetJoinResult | null
  }
  decision_summary?: DecisionSummary | null
}

export type PublicDemoDatasetOption = {
  key: string
  label: string
  source_type: string
  row_count: number
}

export type PublicDemoDashboardResponse =
  PublicSharedDashboardResponse & {
    demo: true
    demo_datasets: PublicDemoDatasetOption[]
    selected_dataset: string
    selected_dashboard: string
    capabilities: {
      can_create_decisions: false
      can_upload: false
      can_delete_datasets: false
    }
  }

export type ForecastResponse = {
  save_token?: string | null
  dataset_id: number
  file_name: string
  dimension_filter?: DimensionFilter | null
  source_type?: string | null
  source_label?: string | null
  source_config?: string | null
  historical: Record<
    string,
    string | number | boolean | null | undefined
  >[]
  forecast: {
    currency?: string
    date_column: string
    value_column: string
    forecast: number[]
    forecast_periods?: string[]
    summary?: {
      current_value: number
      forecast_value: number
      absolute_change: number
      percent_change: number
      direction:
        | "increase"
        | "decrease"
        | "stable"
      forecast_period?: string | null
    }
    model_quality?: {
      method: string
      candidate_count?: number
      validation_periods: number
      mae: number | null
      mape: number | null
      reliability?:
        | "limited"
        | "low"
        | "moderate"
        | "good"
    }
    available_metrics?: string[]
    seasonality?: ForecastSeasonality
    recommendation: {
      title: string
      reason: string
      confidence: DecisionConfidenceScore
    }
    ai_analysis?: AIAnalysis
  }
}

export type ForecastSeasonality = {
  requested: boolean
  status: "applied" | "not_requested" | "insufficient_history" | "not_supported"
  seasonalities: string[]
  lookback_years: number
  history_start: string
  history_end: string
  observations: number
  validation_method: "holdout" | "rolling_origin"
  validation_horizon: number
  warnings: string[]
}

/* =========================
   Decision API Response Types For Portfolio And Detail Pages
========================= */

export type DecisionStatus =
  | "planned"
  | "in_progress"
  | "completed"
  | "cancelled"
  | "archived"

export type DecisionPriority =
  | "high"
  | "medium"
  | "low"

export type DecisionCategory =
  | "general"
  | "marketing"
  | "sales"
  | "operations"
  | "finance"
  | "hiring"
  | "product"

export type DecisionOutcomeStatus =
  | "successful"
  | "partially_successful"
  | "unsuccessful"

export type DecisionConfidenceScore =
  | "high"
  | "medium"
  | "low"

export type DecisionActivityType =
  | "created"
  | "status"
  | "archive"
  | "restore"
  | "overview"
  | "details"
  | "notes"
  | "outcome"
  | "learning"
  | "review"
  | "priority"
  | "category"
  | "confidence"
  | "assignee"
  | "delete"
  | "export"

export type DecisionRecord = {
  id: number
  workspace_id?: string | null
  owner_user_id?: string | null
  assigned_user_id?: string | null
  dataset_id: number
  metric_column?: string | null
  outcome_dataset_id?: number | null
  evidence_dataset_ids?: number[]
  evidence_metrics?: DecisionEvidenceMetric[]
  recommendation_text?: string | null
  recommendation_source?: string | null
  recommendation_context?: string | null
  title: string
  action?: string | null
  description?: string | null
  notes?: string | null
  status?: DecisionStatus | null
  priority?: DecisionPriority | null
  category?: DecisionCategory | null
  confidence_score?: DecisionConfidenceScore | null
  review_date?: string | null
  planned_start_date?: string | null
  expected_outcome?: string | null
  actual_outcome?: string | null
  outcome_baseline_value?: number | null
  outcome_measured_value?: number | null
  outcome_delta_percent?: number | null
  outcome_measured_at?: string | null
  outcome_status?: DecisionOutcomeStatus | null
  lessons_learned?: string | null
  created_at: string
  updated_at?: string | null
}

export type DecisionEvidenceMetric = {
  dataset_id: number
  file_name: string
  metric_column: string
  label: string
  column_type?: "numeric" | "categorical"
}

export async function getDecisionMetricOptions(id: number, userId: string, workspaceId?: string): Promise<{ decision_id: number; metrics: DecisionEvidenceMetric[] }> {
  const cleanId = cleanPositiveIntegerId(id, "Decision id")
  const response = await apiFetch(`${API_URL}/decisions/${cleanId}/metric-options`, {
    headers: await decisionHeaders(userId, workspaceId), cache: "no-store",
  })
  if (!response.ok) await throwApiError(response, "Selected decision metrics could not be loaded")
  return response.json()
}

export type DecisionLifecycleAccess = {
  owner_user_id: string
  is_decision_owner: boolean
  is_workspace_owner: boolean
  can_archive: boolean
  can_delete: boolean
}

export type DecisionSummary = {
  total: number
  active: number
  archived: number
  attention_required: number
  learning_captured: number
  learning_pending: number
  notes_added: number
  notes_pending: number
  outcomes_planned: number
  outcomes_pending: number
  outcomes_recorded: number
  outcomes_evaluated: number
  reviews_overdue: number
  reviews_scheduled: number
  reviews_upcoming: number
  by_created_month: Record<string, number>
  by_status: Record<string, number>
  by_outcome_status: Record<string, number>
  by_category: Record<string, number>
  ai_analysis?: AIAnalysis | null
}

export type DecisionOutcomeAnalysisResponse = {
  decision_id: number
  ai_analysis: AIAnalysis
}

export type DecisionActivity = {
  id: number
  decision_id: number | null
  workspace_id?: string | null
  actor_user_id?: string | null
  activity_type: DecisionActivityType
  message: string
  created_at: string
}

export type DecisionActivityFeedItem =
  DecisionActivity & {
    decision_title: string
    decision_available?: boolean
  }

export type DecisionCreatePayload = {
  dataset_id: number
  metric_column?: string
  outcome_dataset_id?: number | null
  evidence_dataset_ids?: number[]
  evidence_metrics?: DecisionEvidenceMetric[]
  recommendation_text?: string | null
  recommendation_source?: string | null
  recommendation_context?: string | null
  title: string
  action?: string | null
  description?: string
  expected_outcome: string
  priority?: DecisionPriority
  category?: DecisionCategory
  confidence_score?: DecisionConfidenceScore
  review_date?: string
  planned_start_date?: string
}

export type DecisionTemplate = {
  slug: string
  name: string
  description: string
  category: DecisionCategory
  priority: DecisionPriority
  confidence_score: DecisionConfidenceScore
  title_template: string
  decision_description: string
  expected_outcome: string
  review_days: number
}

export type DecisionOverviewPayload = {
  status?: DecisionStatus
  priority?: DecisionPriority
  category?: DecisionCategory
  confidence_score?: DecisionConfidenceScore | null
  review_date?: string | null
}

export type DecisionDetailsPayload = {
  cash_actual_confirmed?: boolean
  planned_start_date?: string | null
  title?: string
  action?: string | null
  description?: string | null
  metric_column?: string | null
  outcome_dataset_id?: number | null
}

export type DecisionOutcomePayload = {
  expected_outcome?: string | null
  actual_outcome?: string | null
  outcome_status?: DecisionOutcomeStatus | null
}

export type DecisionAssigneePayload = {
  assigned_user_id?: string | null
}

export type OrganizationRecord = {
  id: number
  name: string
  owner_user_id?: string | null
  logo_url?: string | null
  hosted_portal_logo_url?: string | null
  hosted_portal_colors?: {
    primary_color: string
    accent_color: string
    background_color: string
  } | null
  primary_color?: string | null
  accent_color?: string | null
  report_display_name?: string | null
  business_type?: "business" | "agency" | string | null
  country?: string | null
  industry?: string | null
  company_size?: string | null
  agency_client_count?: string | null
  role?: string | null
  primary_goal?: string | null
  agency_owner_access_enabled?: boolean
  billing_notice?: string | null
}

export type OrganizationBrandingPayload = {
  name: string
  logo_url?: string | null
  primary_color?: string | null
  accent_color?: string | null
  report_display_name?: string | null
}

export type OrganizationCreatePayload =
  OrganizationBrandingPayload & {
    plan?: "professional" | "agency" | "agency_subdomain" | "agency_custom_domain"
    first_name?: string
    last_name?: string
    business_type?: "business" | "agency"
    country?: string
    industry?: string
    company_size?: string
    agency_client_count?: string | null
    role?: string
    primary_goal?: string
  }

export type OrganizationWorkspaceRecord = {
  id: number
  workspace_timezone?: string | null
  default_currency?: string | null
  name: string
  owner_user_id: string
  role: "owner" | "member" | "client" | "client_owner" | "client_user" | "managed_client" | string
  portal_origin?: string | null
  logo_url?: string | null
  primary_color?: string | null
  accent_color?: string | null
  report_display_name?: string | null
  business_type?: "business" | "agency" | string | null
  country?: string | null
  industry?: string | null
  company_size?: string | null
  agency_client_count?: string | null
  primary_goal?: string | null
  agency_owner_access_enabled?: boolean
  is_paused?: boolean
  billing_notice?: string | null
  invitation_email_status?: string | null
  invitation_email_error?: string | null
  is_managed_client?: boolean
  agency_removed?: boolean
  client_owner_accepted?: boolean
  client_owner_contact_email?: string | null
  independent_trial_started?: boolean
}

export type ClientWorkspaceCreatePayload = {
  name: string
  client_email: string
}

export type OrganizationMemberRecord = {
  id: number
  organization_id: number
  clerk_user_id: string
  role: string
  email?: string | null
}

export type AgencyClientRoster = {
  workspace_id: string
  workspace_name: string
  is_paused: boolean
  people: Array<{
    email?: string | null
    name?: string | null
    role: string
    status: "joined" | "paused" | "invited"
  }>
}

export type OrganizationInviteRecord = {
  id: number
  organization_id: number
  email: string
  role: string
  status: string
  email_status?: string | null
  email_error?: string | null
}

export type OrganizationInviteCreatePayload = {
  email: string
  role: string
}

/* =========================
   Workspace Header Helpers For Personal And Shared Workspace Requests
========================= */

type ClerkBrowserSession = {
  getToken: (
    options?: ClerkTokenOptions
  ) => Promise<string | null>
}

type ClerkBrowser = {
  session?: ClerkBrowserSession | null
}

type ClerkTokenOptions = {
  skipCache?: boolean
}

type ClerkSessionTokenProvider = (
  options?: ClerkTokenOptions
) => Promise<string | null>

type AuthenticatedHeaders =
  Record<string, string>

// Clerk may need a network round trip when the session token is first used.
// Keep protected API requests from being sent without auth during that brief
// startup or token-refresh window.
const clerkTokenTimeoutMs = 5000
const apiRequestTimeoutMs = 30000
const datasetUploadRequestTimeoutMs = 5 * 60 * 1000
const datasetUploadMaxBytes = 100 * 1024 * 1024
const connectorSyncRequestTimeoutMs = 120000
const apiMutationTimeoutMs = 30000
const datasetMetricSelectionTimeoutMs = 60000
const connectionRequestTimeoutMs = 30000
const datasetDetailsRequestTimeoutMs = 60000
const preferenceRequestTimeoutMs = 30000
const apiReadCacheTtlMs = 15000
const clerkBearerAuthEnabled =
  process.env.NEXT_PUBLIC_ENABLE_API_BEARER_AUTH === "true"

export type ApiAvailabilityEventDetail = {
  available: boolean
  message?: string
}

let apiAvailabilitySnapshot:
  | ApiAvailabilityEventDetail
  | null = null

export function getApiAvailabilitySnapshot() {
  return apiAvailabilitySnapshot
}

const apiReadCache = new ApiReadCache()

let clerkSessionTokenProvider:
  ClerkSessionTokenProvider | null = null

declare global {
  interface Window {
    Clerk?: ClerkBrowser
  }
}

export function setClerkSessionTokenProvider(
  provider: ClerkSessionTokenProvider | null
) {
  clerkSessionTokenProvider = provider
  if (!provider) {
    apiReadCache.clear()
  }
}

async function getClerkSessionToken(
  skipCache = false
) {
  if (typeof window === "undefined") {
    return null
  }

  const hasClerkSession = Boolean(
    clerkSessionTokenProvider ||
    window.Clerk?.session
  )

  if (!hasClerkSession && !clerkBearerAuthEnabled) {
    return null
  }

  const tokenPromise =
    clerkSessionTokenProvider?.(
      skipCache ? { skipCache: true } : undefined
    ) ||
    window.Clerk?.session?.getToken(
      skipCache ? { skipCache: true } : undefined
    )

  if (!tokenPromise) {
    return null
  }

  let timeout: number | undefined
  try {
    return await Promise.race([
      tokenPromise,
      new Promise<null>(resolve => { timeout = window.setTimeout(() => resolve(null), clerkTokenTimeoutMs) }),
    ])
  } finally {
    window.clearTimeout(timeout)
  }
}

function tokenHasTimeLeft(token: string | null, minSeconds: number): token is string {
  if (!token) return false
  try {
    // The expiry is only a refresh hint. The API still verifies the token.
    const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")
    const { exp } = JSON.parse(atob(payload))
    return typeof exp === "number" && Number.isFinite(exp) && exp > Date.now() / 1000 + minSeconds
  } catch {
    return false
  }
}

async function getUsableClerkSessionToken(signal?: AbortSignal | null) {
  signal?.throwIfAborted()
  const token = await getClerkSessionToken().catch(() => null)
  signal?.throwIfAborted()
  if (tokenHasTimeLeft(token, 15)) return token

  const refreshed = await getClerkSessionToken(true).catch(() => null)
  signal?.throwIfAborted()
  if (!tokenHasTimeLeft(refreshed, 15)) {
    throw new ApiError("Your sign-in session could not be refreshed. Sign in again if needed, then resume the preview.", 503)
  }
  return refreshed
}

async function withAuthorizationHeader(
  headers: AuthenticatedHeaders,
  refreshSession?: { signal?: AbortSignal | null }
) {
  const requireSession = refreshSession && typeof window !== "undefined" &&
    (clerkBearerAuthEnabled || clerkSessionTokenProvider || window.Clerk?.session)
  const token = requireSession
    ? await getUsableClerkSessionToken(refreshSession.signal)
    : await getClerkSessionToken()

  if (!token) {
    return headers
  }

  return {
    ...headers,
    Authorization: `Bearer ${token}`,
  }
}

async function withFreshAuthorizationHeader(
  init?: RequestInit
) {
  try {
    const token = await getClerkSessionToken(true)
    if (!token) {
      return null
    }

    const headers = new Headers(init?.headers)
    headers.set("Authorization", `Bearer ${token}`)
    return {
      ...init,
      headers,
    }
  } catch {
    return null
  }
}

async function apiFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
  timeoutMs: number = apiRequestTimeoutMs,
  notifyAvailability = true,
) {
  if (process.env.NEXT_PUBLIC_PORTAL_ID) {
    const headers = new Headers(init?.headers)
    headers.set("X-Application-Id", process.env.NEXT_PUBLIC_PORTAL_ID)
    init = { ...init, headers }
  }
  if (typeof window === "undefined") {
    const controller = new AbortController()
    const callerSignal = init?.signal
    let timedOut = false
    const abortFromCaller = () => {
      controller.abort()
    }

    if (callerSignal) {
      if (callerSignal.aborted) {
        controller.abort()
      } else {
        callerSignal.addEventListener(
          "abort",
          abortFromCaller,
          { once: true }
        )
      }
    }

    const timeoutId = setTimeout(
      () => {
        timedOut = true
        controller.abort()
      },
      timeoutMs
    )

    try {
      return await fetch(
        input,
        {
          ...init,
          signal: controller.signal,
        }
      )
    } catch (error) {
      if (
        error instanceof DOMException &&
        error.name === "AbortError"
      ) {
        if (!timedOut) {
          throw error
        }

        throw new Error(
          "The service is taking longer than expected. Please try again shortly."
        )
      }

      if (error instanceof TypeError) {
        throw new Error(
          "The service is temporarily unavailable. Please try again shortly."
        )
      }

      throw error
    } finally {
      clearTimeout(timeoutId)
      callerSignal?.removeEventListener(
        "abort",
        abortFromCaller
      )
    }
  }

  const controller =
    new AbortController()
  const callerSignal = init?.signal
  let timedOut = false
  const abortFromCaller = () => {
    controller.abort()
  }

  if (callerSignal) {
    if (callerSignal.aborted) {
      controller.abort()
    } else {
      callerSignal.addEventListener(
        "abort",
        abortFromCaller,
        { once: true }
      )
    }
  }

  const timeoutId =
    window.setTimeout(
      () => {
        timedOut = true
        controller.abort()
      },
      timeoutMs
    )

  try {
    let response = await fetch(
      input,
      {
        ...init,
        signal: controller.signal,
      }
    )

    if (response.status === 401) {
      const refreshedInit =
        await withFreshAuthorizationHeader(init)
      if (refreshedInit) {
        response = await fetch(
          input,
          {
            ...refreshedInit,
            signal: controller.signal,
          }
        )
      }
    }

    if (notifyAvailability) {
      if (response.status >= 500) {
        notifyApiAvailability({
          available: false,
          message:
            "The service is temporarily unavailable. Please try again shortly.",
        })
      } else {
        notifyApiAvailability({
          available: true,
        })
      }
    }

    return response
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      if (!timedOut) {
        throw error
      }

      const message =
        "The service is taking longer than expected. Please try again shortly."
      if (notifyAvailability) {
        notifyApiAvailability({
          available: false,
          message,
        })
      }
      throw new Error(message)
    }

    if (error instanceof TypeError) {
      const message =
        "The service is temporarily unavailable. Please try again shortly."
      if (notifyAvailability) {
        notifyApiAvailability({
          available: false,
          message,
        })
      }
      throw new Error(message)
    }

    throw error
  } finally {
    window.clearTimeout(timeoutId)
    callerSignal?.removeEventListener(
      "abort",
      abortFromCaller
    )
  }
}

function notifyApiAvailability(
  detail: ApiAvailabilityEventDetail
) {
  if (typeof window === "undefined") {
    return
  }

  apiAvailabilitySnapshot = detail

  window.dispatchEvent(
    new CustomEvent<ApiAvailabilityEventDetail>(
      apiAvailabilityChangedEvent,
      { detail }
    )
  )
}

async function decisionHeaders(
  userId: string,
  workspaceId?: string
) {
  return workspaceJsonHeaders(
    userId,
    workspaceId
  )
}

function cleanHeaderIdentity(
  value: string | undefined,
  fallback = ""
) {
  return value?.trim() || fallback
}

async function workspaceHeaders(
  userId: string,
  workspaceId?: string,
  userEmail?: string
) {
  const cleanUserId =
    cleanHeaderIdentity(userId)
  const activeWorkspaceId =
    cleanHeaderIdentity(
      workspaceId,
      getActiveWorkspaceId(cleanUserId)
    )

  const headers: Record<string, string> = {
      "X-User-Id":
        cleanUserId,
      "X-Workspace-Id":
        activeWorkspaceId,
  }
  const cleanUserEmail = userEmail?.trim()
  if (cleanUserEmail) {
    headers["X-User-Email"] = cleanUserEmail
  }

  return withAuthorizationHeader(headers)
}

async function workspaceJsonHeaders(
  userId: string,
  workspaceId?: string,
  userEmail?: string,
  refreshSession?: { signal?: AbortSignal | null }
) {
  const cleanUserId =
    cleanHeaderIdentity(userId)
  const activeWorkspaceId =
    cleanHeaderIdentity(
      workspaceId,
      getActiveWorkspaceId(cleanUserId)
    )

  const headers: Record<string, string> = {
      "Content-Type":
        "application/json",
      "X-User-Id":
        cleanUserId,
      "X-Workspace-Id":
        activeWorkspaceId,
  }
  const cleanUserEmail = userEmail?.trim()
  if (cleanUserEmail) {
    headers["X-User-Email"] = cleanUserEmail
  }

  return withAuthorizationHeader(headers, refreshSession)
}

/* =========================
   Organization Owner Headers For Settings And Workspace Switching
========================= */

async function organizationOwnerHeaders(
  userId: string,
  userEmail?: string
) {
  return workspaceHeaders(
    userId,
    userId,
    userEmail
  )
}

async function organizationOwnerJsonHeaders(
  userId: string,
  userEmail?: string
) {
  return workspaceJsonHeaders(
    userId,
    userId,
    userEmail
  )
}

/* =========================
   API Error Message Helper For Backend Validation Feedback
========================= */

async function throwApiError(
  response: Response,
  fallbackMessage: string
): Promise<never> {
  throw new ApiError(
    await readApiErrorMessage(
      response,
      fallbackMessage
    ),
    response.status
  )
}

async function fetchOrganizationRequest(
  input: string,
  init: RequestInit
): Promise<Response> {
  try {
    return await apiFetch(
      input,
      init
    )
  } catch (error) {
    rethrowApiFetchError(
      error,
      "Organization service is unavailable."
    )
  }
}

function rethrowApiFetchError(
  error: unknown,
  fallbackMessage: string
): never {
  if (error instanceof Error && error.message) {
    const normalizedMessage =
      error.message.trim().toLowerCase()
    const isTransportFailure =
      normalizedMessage === "failed to fetch" ||
      normalizedMessage === "fetch failed" ||
      normalizedMessage === "load failed" ||
      normalizedMessage === "network request failed"

    if (!isTransportFailure) {
      throw error
    }
  }

  throw new Error(fallbackMessage)
}

export class ApiError extends Error {
  status: number

  constructor(
    message: string,
    status: number
  ) {
    super(message)
    this.name = "ApiError"
    this.status = status
  }
}

export function isDatasetNotFound(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404 && error.message === "Dataset not found"
}

function getWorkspaceCacheIdentity(
  userId: string,
  workspaceId?: string
) {
  const cleanUserId =
    cleanHeaderIdentity(userId)
  const activeWorkspaceId =
    cleanHeaderIdentity(
      workspaceId,
      getActiveWorkspaceId(cleanUserId)
    )

  return `${cleanUserId}:${activeWorkspaceId}`
}

function getCachedRead<T>(
  cacheKey: string,
  loader: () => Promise<T>,
  ttlMs = apiReadCacheTtlMs
): Promise<T> {
  if (typeof window === "undefined") {
    return loader()
  }

  return apiReadCache.get(cacheKey, loader, ttlMs)
}

function enqueueDatasetPreferenceWrite<T>(
  cacheKey: string,
  writer: () => Promise<T>
) {
  const previousWrite =
    datasetPreferenceWriteQueues.get(cacheKey) ??
    Promise.resolve()
  const nextWrite = previousWrite
    .catch(() => undefined)
    .then(writer)
  const settledWrite = nextWrite.then(
    () => undefined,
    () => undefined
  )

  datasetPreferenceWriteQueues.set(
    cacheKey,
    settledWrite
  )

  return nextWrite.finally(() => {
    if (
      datasetPreferenceWriteQueues.get(cacheKey) ===
      settledWrite
    ) {
      datasetPreferenceWriteQueues.delete(cacheKey)
    }
  })
}

function invalidateApiReadCache(
  prefixes: string[]
) {
  if (typeof window === "undefined") {
    return
  }

  apiReadCache.invalidate(prefixes)

  if (
    prefixes.some((prefix) =>
      prefix.startsWith(
        "organization-workspaces:"
      )
    )
  ) {
    notifyWorkspaceAccessChanged()
  }
}

function cleanPositiveIntegerId(
  value: number,
  label: string
) {
  if (
    !Number.isInteger(value) ||
    value <= 0
  ) {
    throw new ApiError(
      `${label} must be a positive integer.`,
      400
    )
  }

  return value
}

function cleanOptionalStringField(
  value: string | undefined
) {
  const cleanValue = value?.trim()

  return cleanValue || undefined
}

function cleanDataSourceConfig(
  config:
    | Record<string, unknown>
    | undefined,
  {
    allowEmpty = false,
  }: {
    allowEmpty?: boolean
  } = {}
) {
  if (config == null) {
    return undefined
  }

  const cleanConfig =
    Object.entries(config).reduce<
      Record<string, unknown>
    >((result, [key, value]) => {
      const cleanKey = key.trim()

      if (!cleanKey) {
        return result
      }

      if (typeof value === "string") {
        const cleanValue = value.trim()

        if (!cleanValue) {
          return result
        }

        result[cleanKey] = cleanValue
        return result
      }

      result[cleanKey] = value
      return result
    }, {})

  return Object.keys(cleanConfig).length
    ? cleanConfig
    : allowEmpty
      ? {}
      : undefined
}

function cleanDataSourceCreatePayload(
  payload: DataSourceConnectionCreatePayload
): DataSourceConnectionCreatePayload {
  const sourceType =
    payload.source_type.trim()

  if (!sourceType) {
    throw new ApiError(
      "Source type is required.",
      400
    )
  }

  return {
    source_type: sourceType,
    sync_timezone: cleanOptionalStringField(payload.sync_timezone),
    display_name:
      cleanOptionalStringField(
        payload.display_name
      ),
    connection_config:
      cleanDataSourceConfig(
        payload.connection_config
      ),
  }
}

function cleanDataSourceUpdatePayload(
  payload: DataSourceConnectionUpdatePayload
): DataSourceConnectionUpdatePayload {
  return {
    display_name:
      cleanOptionalStringField(
        payload.display_name
      ),
    connection_config:
      payload.connection_config === undefined
        ? undefined
        : cleanDataSourceConfig(
            payload.connection_config,
            {
              allowEmpty: true,
            }
          ),
  }
}

function getCleanPreferenceDatasetKey(
  value: string
) {
  const datasetId = Number(value)

  return Number.isInteger(datasetId) &&
    datasetId > 0
    ? String(datasetId)
    : null
}

function cleanMetricTargets(
  metricTargets:
    | Record<string, Record<string, number>>
    | undefined
) {
  if (!metricTargets) {
    return undefined
  }

  return Object.entries(metricTargets).reduce<
    Record<string, Record<string, number>>
  >((result, [datasetKey, targets]) => {
    const cleanDatasetKey =
      getCleanPreferenceDatasetKey(datasetKey)

    if (
      !cleanDatasetKey ||
      !targets ||
      typeof targets !== "object" ||
      Array.isArray(targets)
    ) {
      return result
    }

    const cleanTargets =
      Object.entries(targets).reduce<
        Record<string, number>
      >((targetResult, [metric, value]) => {
        const cleanMetric = metric.trim()

        if (
          cleanMetric &&
          Number.isFinite(value)
        ) {
          targetResult[cleanMetric] = value
        }

        return targetResult
      }, {})

    result[cleanDatasetKey] = cleanTargets
    return result
  }, {})
}

function cleanDashboardPreferences(
  dashboardPreferences:
    | Record<string, Record<string, unknown>>
    | undefined
) {
  if (!dashboardPreferences) {
    return undefined
  }

  return Object.entries(
    dashboardPreferences
  ).reduce<
    Record<string, DashboardPreferencePayload>
  >((result, [datasetKey, preference]) => {
    const cleanDatasetKey =
      getCleanPreferenceDatasetKey(datasetKey)

    if (
      !cleanDatasetKey ||
      !preference ||
      typeof preference !== "object" ||
      Array.isArray(preference)
    ) {
      return result
    }

    const cleanPreference =
      cleanDashboardPreference(preference)

    result[cleanDatasetKey] =
      cleanPreference
    return result
  }, {})
}

function cleanDashboardPreference(
  preference: Record<string, unknown>
): DashboardPreferencePayload {
  const cleanPreference: DashboardPreferencePayload = {}
  const validFilter = (filter: DimensionFilter | null | undefined, maxValues: number): filter is DimensionFilter =>
    Boolean(filter && typeof filter.column === "string" && filter.column.length > 0 && filter.column.length <= 200
      && Array.isArray(filter.values) && filter.values.length > 0 && filter.values.length <= maxValues
      && filter.values.every(value => value === null || typeof value === "string" && value.length <= 1000))
  if ("dimensionFilter" in preference) {
    const filter = preference.dimensionFilter as DimensionFilter | null
    if (filter === null) cleanPreference.dimensionFilter = null
    else if (validFilter(filter, 50)) {
      cleanPreference.dimensionFilter = { column: filter.column, values: [...new Set(filter.values)] }
    } else throw new ApiError("The saved dashboard dimension filter is invalid.", 422)
  }
  if ("groupComparison" in preference) {
    const comparison = preference.groupComparison as DashboardGroupPreference | null
    if (comparison === null) cleanPreference.groupComparison = null
    else if (comparison && validFilter(comparison.filter, 8)
      && new Set(comparison.filter.values).size === comparison.filter.values.length
      && typeof comparison.metric === "string" && comparison.metric.length > 0 && comparison.metric.length <= 200
      && typeof comparison.active === "boolean") {
      cleanPreference.groupComparison = { filter: comparison.filter, metric: comparison.metric, active: comparison.active }
    } else throw new ApiError("The saved dashboard group comparison is invalid.", 422)
  }
  if ("targetMetric" in preference) {
    const metric = typeof preference.targetMetric === "string" ? preference.targetMetric.trim() : ""
    cleanPreference.targetMetric = metric && metric.length <= 200 ? metric : null
  }
  const cleanTitle =
    getCleanDashboardPreferenceText(
      preference.title,
      maxDashboardTitleLength
    )
  const cleanSubtitle =
    getCleanDashboardPreferenceText(
      preference.subtitle,
      maxDashboardSubtitleLength
    )

  if (cleanTitle) {
    cleanPreference.title = cleanTitle
  }

  if (cleanSubtitle) {
    cleanPreference.subtitle = cleanSubtitle
  }

  const selectedMetrics =
    preference.selectedMetrics

  if (Array.isArray(selectedMetrics)) {
    const cleanMetrics = Array.from(
      new Set(
        selectedMetrics.filter(
          (metric): metric is string =>
            typeof metric === "string" &&
            Boolean(metric.trim())
        ).map((metric) => metric.trim())
      )
    )

    if (cleanMetrics.length > 0) {
      cleanPreference.selectedMetrics =
        cleanMetrics
    }
  }

  if (isChartType(preference.chartType)) {
    cleanPreference.chartType =
      preference.chartType
  }

  if (isDashboardAggregation(preference.aggregation)) {
    cleanPreference.aggregation =
      preference.aggregation
  }

  if (
    isDashboardValueAggregation(
      preference.aggregationType
    )
  ) {
    cleanPreference.aggregationType =
      preference.aggregationType
  }

  if (isScaleMode(preference.scaleMode)) {
    cleanPreference.scaleMode =
      preference.scaleMode
  }

  if (isPeriodFilter(preference.periodFilter)) {
    cleanPreference.periodFilter =
      preference.periodFilter
  }

  if (
    isDashboardTemplate(
      preference.dashboardTemplate
    )
  ) {
    cleanPreference.dashboardTemplate =
      preference.dashboardTemplate
  }

  if (
    typeof preference.startDate === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(
      preference.startDate
    )
  ) {
    cleanPreference.startDate =
      preference.startDate
  }

  if (typeof preference.endDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(preference.endDate)) {
    cleanPreference.endDate = preference.endDate
  }

  if (
    preference.metricMappings &&
    typeof preference.metricMappings === "object" &&
    !Array.isArray(preference.metricMappings)
  ) {
    const cleanMappings =
      Object.fromEntries(
        Object.entries(
          preference.metricMappings
        ).map(([dashboard, mapping]) => [
          dashboard,
          dashboard === defaultDashboardKey
            ? cleanDashboardPreferenceMapping({ date: mapping?.date })
            : cleanDashboardPreferenceMapping(mapping),
        ]).filter(
          ([dashboard, mapping]) =>
            typeof dashboard === "string" &&
            Boolean(dashboard.trim()) &&
            isDashboardKey(dashboard) &&
            (dashboard === defaultDashboardKey || dashboardUsesDatasetMetricMapping(
              getDashboardDefinition(dashboard).componentKey
            )) &&
            mapping &&
            Object.keys(mapping).length > 0
        )
      )

  if (Object.keys(cleanMappings).length > 0) {
      cleanPreference.metricMappings =
        cleanMappings
    }
  }

  if (
    preference.chartTitles &&
    typeof preference.chartTitles === "object" &&
    !Array.isArray(preference.chartTitles)
  ) {
    const cleanChartTitles =
      Object.fromEntries(
        Object.entries(
          preference.chartTitles as Record<string, unknown>
        ).map(([dashboard, titles]) => [
          dashboard,
          cleanDashboardPreferenceChartTitles(titles),
        ]).filter(
          ([dashboard, titles]) =>
            typeof dashboard === "string" &&
            Boolean(dashboard.trim()) &&
            isDashboardKey(dashboard) &&
            dashboard !== "general-business" &&
            titles &&
            Object.keys(titles).length > 0
        )
      )

    if (Object.keys(cleanChartTitles).length > 0) {
      cleanPreference.chartTitles =
        cleanChartTitles as Record<
          string,
          DashboardChartTitles
        >
    }
  }

  if (
    preference.joinedDatasetResult &&
    typeof preference.joinedDatasetResult === "object" &&
    !Array.isArray(preference.joinedDatasetResult)
  ) {
    cleanPreference.joinedDatasetResult =
      preference.joinedDatasetResult as DatasetJoinResult
  }

  return cleanPreference
}

function cleanDashboardPreferenceChartTitles(
  titles: unknown
): DashboardChartTitles {
  if (
    !titles ||
    typeof titles !== "object" ||
    Array.isArray(titles)
  ) {
    return {}
  }

  return Object.fromEntries(
    Object.entries(titles as Record<string, unknown>)
      .filter(([key]) =>
        [
          "trend",
          "mix",
          "operations",
          "outcome",
        ].includes(key)
      )
      .map(([key, value]) => [
        key,
        typeof value === "string"
          ? value
              .replace(/\s+/g, " ")
              .trim()
              .slice(0, maxDashboardChartTitleLength)
          : "",
      ])
      .filter(([, value]) => Boolean(value))
  ) as DashboardChartTitles
}

function cleanDashboardPreferenceMapping(
  mapping: unknown
) {
  if (
    !mapping ||
    typeof mapping !== "object" ||
    Array.isArray(mapping)
  ) {
    return undefined
  }

  return Object.fromEntries(
    Object.entries(
      mapping as Record<string, unknown>
    ).filter(
      ([key, value]) =>
        [
          "primary",
          "secondary",
          "operationsValue",
          "category",
          "stage",
          "date",
        ].includes(key) &&
        typeof value === "string" &&
        Boolean(value.trim())
    ).map(([key, value]) => [
      key,
      String(value).trim(),
    ])
  )
}

function getSafeDashboardPreference(
  preference: unknown
): SelectedDashboardPreference {
  if (
    !preference ||
    typeof preference !== "object" ||
    Array.isArray(preference)
  ) {
    return {
      selected_dashboard: defaultDashboardKey,
    }
  }

  const selectedDashboard = (
    preference as Record<string, unknown>
  ).selected_dashboard

  return {
    selected_dashboard:
      isDashboardKey(selectedDashboard)
        ? selectedDashboard
        : defaultDashboardKey,
  }
}

function getCleanDashboardPreferenceText(
  value: unknown,
  maxLength: number
) {
  if (typeof value !== "string") {
    return undefined
  }

  const cleanValue = value
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength)

  return cleanValue || undefined
}

function isChartType(
  value: unknown
): value is DashboardPreferencePayload["chartType"] {
  return (
    value === "line" ||
    value === "bar" ||
    value === "area"
  )
}

function isDashboardAggregation(
  value: unknown
): value is DashboardPreferencePayload["aggregation"] {
  return (
    value === "daily" ||
    value === "weekly" ||
    value === "quarterly" ||
    value === "monthly"
  )
}

function isDashboardValueAggregation(
  value: unknown
): value is DashboardValueAggregation {
  return (
    value === "sum" ||
    value === "avg" ||
    value === "min" ||
    value === "max" ||
    value === "count"
  )
}

function isScaleMode(
  value: unknown
): value is DashboardPreferencePayload["scaleMode"] {
  return (
    value === "actual" ||
    value === "indexed"
  )
}

function isPeriodFilter(
  value: unknown
): value is DashboardPreferencePayload["periodFilter"] {
  return (
    value === "1m" ||
    value === "1q" ||
    value === "6m" ||
    value === "1y" ||
    value === "2y" ||
    value === "3y" ||
    value === "5y" ||
    value === "all"
  )
}

function isDashboardTemplate(
  value: unknown
): value is DashboardPreferencePayload["dashboardTemplate"] {
  return (
    value === "executive" ||
    value === "performance" ||
    value === "comparison"
  )
}

function cleanPaginationLimit(
  value: number | undefined,
  fallback?: number
) {
  if (
    value === undefined ||
    !Number.isFinite(value) ||
    value <= 0
  ) {
    return fallback
  }

  return Math.min(
    100,
    Math.floor(value)
  )
}

function cleanPaginationOffset(
  value: number | undefined,
  fallback = 0
) {
  if (
    value === undefined ||
    !Number.isFinite(value) ||
    value < 0
  ) {
    return fallback
  }

  return Math.floor(value)
}

/* =========================
   Decision List Query String Helper For Filters Search And Pagination
========================= */

function buildDecisionListQuery(
  options?: DecisionListOptions
) {
  if (!options) {
    return ""
  }

  const params =
    new URLSearchParams()

  if (options.status) {
    params.set(
      "status",
      options.status
    )
  }

  if (options.mine) {
    params.set(
      "mine",
      "true"
    )
  }

  if (options.lifecycle) {
    params.set(
      "lifecycle",
      options.lifecycle
    )
  }

  if (options.category) {
    params.set(
      "category",
      options.category
    )
  }

  if (options.attentionState) {
    params.set(
      "attention_state",
      options.attentionState
    )
  }

  if (options.outcomeState) {
    params.set(
      "outcome_state",
      options.outcomeState
    )
  }

  if (options.learningState) {
    params.set(
      "learning_state",
      options.learningState
    )
  }

  if (options.notesState) {
    params.set(
      "notes_state",
      options.notesState
    )
  }

  if (options.reviewState) {
    params.set(
      "review_state",
      options.reviewState
    )
  }

  if (options.search?.trim()) {
    params.set(
      "search",
      options.search.trim()
    )
  }

  if (options.sort) {
    params.set(
      "sort",
      options.sort
    )
  }

  const cleanLimit =
    cleanPaginationLimit(options.limit)
  const cleanOffset =
    cleanPaginationOffset(options.offset)

  if (cleanLimit !== undefined) {
    params.set(
      "limit",
      String(cleanLimit)
    )
  }

  if (options.offset !== undefined) {
    params.set(
      "offset",
      String(cleanOffset)
    )
  }

  const queryString =
    params.toString()

  return queryString
    ? `?${queryString}`
    : ""
}

/* =========================
   Dataset CRUD API For Upload Browse Detail And Delete
========================= */

export async function uploadDataset(
  file: File,
  userId: string,
  workspaceId?: string
) {
  if (file.size === 0) throw new Error("This file is empty. Choose a file containing data.")
  if (file.size > datasetUploadMaxBytes) throw new Error("Uploaded file exceeds the 100 MB import limit.")
  if (/\.json$/i.test(file.name.trim()) && file.size > 20 * 1024 * 1024) {
    throw new Error("JSON documents are limited to 20 MB. For larger files, use CSV, JSON Lines, or Parquet.")
  }
  const unconfirmedMessage = "The upload could not be confirmed. Check the dataset list before uploading this file again."
  const formData =
    new FormData()

  formData.append(
    "file",
    file
  )

  const headers = await workspaceHeaders(
    userId,
    workspaceId ?? userId
  )
  let response: Response
  try {
    response = await apiFetch(
      `${API_URL}/datasets/upload`,
      {
        method: "POST",
        headers,
        body: formData,
      },
      datasetUploadRequestTimeoutMs
    )
  } catch {
    throw new Error(unconfirmedMessage)
  }

  if (!response.ok) {
    await throwApiError(
      response,
      "Upload failed"
    )
  }

  let result: { status?: string; job_id?: number; file_name?: string } | null
  try {
    result = await response.json()
  } catch {
    throw new Error(unconfirmedMessage)
  }
  if (result?.status !== "queued" || !Number.isSafeInteger(result.job_id) || !result.job_id || result.job_id < 1) {
    throw new Error(unconfirmedMessage)
  }

  invalidateApiReadCache([
    `datasets:${getWorkspaceCacheIdentity(
      userId,
      workspaceId
    )}`,
    `dataset-metrics:${getWorkspaceCacheIdentity(
      userId,
      workspaceId
    )}:`,
    `dataset-details:${getWorkspaceCacheIdentity(
      userId,
      workspaceId
    )}:`,
    `dataset-preference:${getWorkspaceCacheIdentity(
      userId,
      workspaceId
    )}`,
  ])

  return result
}

export async function getDataIngestionJob(
  jobId: number,
  userId: string,
  workspaceId?: string
): Promise<DataIngestionJobResponse> {
  const response = await apiFetch(
    `${API_URL}/datasets/ingestion-jobs/${jobId}`,
    {
      headers: await workspaceHeaders(
        userId,
        workspaceId ?? userId
      ),
      cache: "no-store",
    }
  )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to check data ingestion status"
    )
  }

  return response.json()
}

export async function waitForDataIngestionJob(
  jobId: number,
  userId: string,
  workspaceId?: string
): Promise<DataIngestionJobResponse> {
  const deadline = Date.now() + 10 * 60 * 1000
  let failures = 0

  while (Date.now() < deadline) {
    let job: DataIngestionJobResponse
    try {
      job = await getDataIngestionJob(jobId, userId, workspaceId)
      failures = 0
    } catch (error) {
      const status = error instanceof ApiError ? error.status : undefined
      if (status !== undefined && status < 500 && status !== 408 && status !== 429) throw error
      if (++failures >= 3) {
        throw new Error(
          "Your file was received, but its import status could not be confirmed. Check the dataset list before uploading it again."
        )
      }
      await new Promise(resolve => window.setTimeout(resolve, status === 429 ? 5000 : 2000))
      continue
    }
    if (
      ["succeeded", "no_data", "failed"].includes(
        job.status
      )
    ) {
      if (job.status === "failed") {
        throw new Error(
          job.error_message ||
            "Data ingestion failed. Please try again."
        )
      }
      if (job.status === "succeeded") {
        invalidateApiReadCache([`datasets:${getWorkspaceCacheIdentity(userId, workspaceId)}`])
      }
      return job
    }

    await new Promise((resolve) =>
      window.setTimeout(resolve, 2000)
    )
  }

  throw new Error(
    "Data ingestion is taking longer than expected. Check the dataset list again shortly."
  )
}

export type SignedUrlDatasetImportPayload = {
  url: string
  file_name?: string
}

export async function importDatasetFromSignedUrl(
  payload: SignedUrlDatasetImportPayload,
  userId: string,
  workspaceId?: string
) {
  const response = await apiFetch(
    `${API_URL}/datasets/import-url`,
    {
      method: "POST",
      headers: await workspaceJsonHeaders(
        userId,
        workspaceId ?? userId
      ),
      body: JSON.stringify(payload),
    }
  )

  if (!response.ok) {
    await throwApiError(
      response,
      "Cloud file import failed"
    )
  }

  invalidateApiReadCache([
    `datasets:${getWorkspaceCacheIdentity(
      userId,
      workspaceId
    )}`,
    `dataset-metrics:${getWorkspaceCacheIdentity(
      userId,
      workspaceId
    )}:`,
    `dataset-details:${getWorkspaceCacheIdentity(
      userId,
      workspaceId
    )}:`,
    `dataset-preference:${getWorkspaceCacheIdentity(
      userId,
      workspaceId
    )}`,
  ])

  return response.json()
}

export async function getDatasets(
  userId: string,
  workspaceId?: string,
  userEmail?: string
): Promise<DatasetSummary[]> {
  const cacheKey =
    `datasets:${getWorkspaceCacheIdentity(
      userId,
      workspaceId
    )}:${userEmail?.trim().toLowerCase() ?? ""}`

  return getCachedRead(
    cacheKey,
    async () => {
      let response: Response

      try {
        response =
          await apiFetch(
            `${API_URL}/datasets/`,
            {
              headers: await workspaceHeaders(
                userId,
                workspaceId,
                userEmail
              ),
            }
          )
      } catch (error) {
        rethrowApiFetchError(
          error,
          "Dataset service is unavailable."
        )
      }

      if (!response.ok) {
        await throwApiError(
          response,
          "Failed to load datasets"
        )
      }

      return response.json()
    }
  )
}

export async function previewEntityMatching(
  payload: EntityMatchingPayload,
  userId: string,
  workspaceId?: string
): Promise<EntityMatchingPreview> {
  const cleanDatasetIds = Array.from(
    new Set(
      payload.dataset_ids.map(datasetId =>
        cleanPositiveIntegerId(datasetId, "Dataset id")
      )
    )
  )
  const response = await apiFetch(
    `${API_URL}/datasets/entity-matching/preview`,
    {
      method: "POST",
      headers: {
        ...(await workspaceHeaders(userId, workspaceId)),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        ...payload,
        dataset_ids: cleanDatasetIds,
      }),
    }
  )

  if (!response.ok) {
    await throwApiError(response, "Failed to preview entity matching")
  }
  return response.json()
}

export async function getEntityMatchingMetadata(
  datasetIds: number[],
  entityType: EntityType,
  userId: string,
  workspaceId?: string
): Promise<EntityMatchingMetadata> {
  const cleanDatasetIds = Array.from(
    new Set(
      datasetIds.map(datasetId =>
        cleanPositiveIntegerId(datasetId, "Dataset id")
      )
    )
  )
  const params = new URLSearchParams({
    entity_type: entityType,
  })
  cleanDatasetIds.forEach(datasetId =>
    params.append("dataset_ids", String(datasetId))
  )

  const response = await apiFetch(
    `${API_URL}/datasets/entity-matching/metadata?${params.toString()}`,
    {
      headers: await workspaceHeaders(userId, workspaceId),
    }
  )

  if (!response.ok) {
    await throwApiError(response, "Failed to load entity matching columns")
  }
  return response.json()
}

export async function runEntityMatching(
  payload: EntityMatchingPayload,
  userId: string,
  workspaceId?: string,
  editId?: number,
): Promise<EntityMatchingRun | EntityMatchingReview> {
  const cleanDatasetIds = Array.from(
    new Set(
      payload.dataset_ids.map(datasetId =>
        cleanPositiveIntegerId(datasetId, "Dataset id")
      )
    )
  )
  const path = editId === undefined ? "entity-matching/run"
    : `${cleanPositiveIntegerId(editId, "Dataset id")}/entity-matching`
  const response = await apiFetch(
    `${API_URL}/datasets/${path}`,
    {
      method: editId === undefined ? "POST" : "PUT",
      headers: {
        ...(await workspaceHeaders(userId, workspaceId)),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        ...payload,
        dataset_ids: cleanDatasetIds,
      }),
    }
  )

  if (!response.ok) {
    await throwApiError(response, "Failed to save entity matching")
  }
  const result: EntityMatchingRun | EntityMatchingReview = await response.json()
  if ("review_required" in result) return result
  const workspace = getWorkspaceCacheIdentity(userId, workspaceId)
  invalidateApiReadCache([
    `datasets:${workspace}`,
    ...(result.unified_dataset_id ? [
      `dataset-details:${workspace}:${result.unified_dataset_id}:`,
      `dataset-metrics:${workspace}:${result.unified_dataset_id}`,
    ] : []),
  ])
  return result
}

export async function getDatasetJoinMetadata(
  datasetIds: number[],
  userId: string,
  workspaceId?: string,
  options: { includeDimensions?: boolean } = {},
): Promise<{ datasets: DatasetJoinMetadata[] }> {
  const cleanDatasetIds = Array.from(
    new Set(
      datasetIds
        .map(datasetId =>
          cleanPositiveIntegerId(
            datasetId,
            "Dataset id"
          )
        )
    )
  )
  const params = new URLSearchParams()
  if (options.includeDimensions) params.set("include_dimensions", "true")
  cleanDatasetIds.forEach(datasetId =>
    params.append("dataset_ids", String(datasetId))
  )

  const response = await apiFetch(
    `${API_URL}/datasets/join/metadata?${params.toString()}`,
    {
      headers: await workspaceHeaders(
        userId,
        workspaceId
      ),
    }
  )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to load dataset join metadata"
    )
  }

  return response.json()
}

export async function saveJoinedDataset(
  payload: {
    aggregation: "auto" | "daily" | "monthly" | "columns"
    join_type?: DatasetJoinResult["join_type"]
    selections: DatasetJoinSelection[]
    dataset_name?: string
    start_date?: string
    end_date?: string
    period_filter: ForecastPeriodFilter | "all"
    aggregation_type: DashboardValueAggregation
  },
  userId: string,
  workspaceId?: string,
  datasetId?: number,
): Promise<DatasetJoinResult> {
  const editId = datasetId === undefined ? undefined : cleanPositiveIntegerId(datasetId, "Dataset id")
  const response = await apiFetch(
    `${API_URL}/datasets/${editId === undefined ? "join/save" : `${editId}/join`}`,
    {
      method: editId === undefined ? "POST" : "PUT",
      headers: await workspaceJsonHeaders(
        userId,
        workspaceId
      ),
      body: JSON.stringify(payload),
    }
  )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to join datasets"
    )
  }

  const result: DatasetJoinResult = await response.json()
  const workspace = getWorkspaceCacheIdentity(userId, workspaceId)
  const savedId = result.derived_dataset_id ?? result.derived_dataset?.id
  invalidateApiReadCache([
    `datasets:${workspace}`,
    ...(savedId ? [
      `dataset-details:${workspace}:${savedId}:`,
      `dataset-metrics:${workspace}:${savedId}`,
      `dataset-anomalies:${workspace}:${savedId}:`,
      `dataset-ai-analysis:${workspace}:${savedId}:`,
    ] : []),
  ])
  return result
}

export type DatasetMergeSource = {
  dataset_id: number
  date_column: string
  date_order: "month_first" | "day_first"
}

export type DatasetMergeValuePair = { left_value: string; right_value: string; output_value: string }
export type DatasetMergeColumn = { left_column: string; right_column: string; output_name?: string; value_mappings?: DatasetMergeValuePair[] }
export type DatasetMergeDefinition = {
  left: DatasetMergeSource; right: DatasetMergeSource; date_name: string; dataset_name?: string | null
  start_date?: string | null; end_date?: string | null; columns: DatasetMergeColumn[]
}
export type MergedDataset = { id: number; file_name: string; row_count: number; column_count: number; missing_date_rows: number }

export async function saveMergedDataset(
  payload: DatasetMergeDefinition,
  userId: string,
  workspaceId?: string,
  datasetId?: number,
): Promise<MergedDataset> {
  const editId = datasetId === undefined ? undefined : cleanPositiveIntegerId(datasetId, "Dataset id")
  const response = await apiFetch(`${API_URL}/datasets${editId === undefined ? "" : `/${editId}`}/merge`, {
    method: editId === undefined ? "POST" : "PUT",
    headers: await workspaceJsonHeaders(userId, workspaceId),
    // Keep the wire key so older APIs reject the new pair shape instead of ignoring it.
    body: JSON.stringify({
      ...payload, columns: payload.columns.map(({ value_mappings, ...pair }) => ({ ...pair, value_dictionary: value_mappings })),
    }),
  })
  if (!response.ok) await throwApiError(response, "Failed to merge datasets")
  const result: MergedDataset = await response.json()
  const workspace = getWorkspaceCacheIdentity(userId, workspaceId)
  invalidateApiReadCache([
    `datasets:${workspace}:`,
    ...(editId === undefined ? [] : [
      `dataset-details:${workspace}:${editId}:`,
      `dataset-metrics:${workspace}:${editId}`,
      `dataset-anomalies:${workspace}:${editId}:`,
      `dataset-ai-analysis:${workspace}:${editId}:`,
    ]),
  ])
  return result
}

function verifyDatasetRelationshipFilters(result: DatasetRelationship, payload: DatasetRelationshipPayload) {
  for (const side of ["left", "right"] as const) {
    const expected = payload[side].dimension_filter
    if (!expected) continue
    const actual = result[side]?.dimension_filter
    if (!actual || actual.column !== expected.column || actual.values.length !== expected.values.length ||
      expected.values.some(value => !actual.values.includes(value))) {
      throw new ApiError("Dimension filtering is not available from this API yet. No unfiltered relationship was displayed.", 503)
    }
  }
  // Automatic timing echoes the requested mode separately from the measured direction.
  const requestedDirection = payload.lag_direction
  const appliedDirection = result.lag_direction
  const directionMismatch = requestedDirection === "auto"
    ? result.direction_setting !== "auto" || (appliedDirection !== "a_leads_b" && appliedDirection !== "b_leads_a")
    : requestedDirection !== undefined && (appliedDirection !== requestedDirection ||
      (result.direction_setting != null && result.direction_setting !== requestedDirection))
  if (directionMismatch ||
    (["minimum_observations", "maximum_lag"] as const).some(key => payload[key] !== undefined && result[key] !== payload[key])) {
    throw new ApiError("The analysis service did not apply your relationship settings. Your selections are preserved; please try again shortly.", 503)
  }
  return result
}

export async function previewDatasetRelationship(
  payload: DatasetRelationshipPayload,
  userId: string,
  workspaceId?: string
): Promise<DatasetRelationship> {
  const filtered = Boolean(payload.left.dimension_filter || payload.right.dimension_filter)
  const response = await apiFetch(
    `${API_URL}/datasets/relationships/preview${filtered ? "/filtered" : ""}`,
    {
      method: "POST",
      headers: await workspaceJsonHeaders(
        userId,
        workspaceId
      ),
      body: JSON.stringify(payload),
    }
  )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to calculate dataset relationship"
    )
  }

  return verifyDatasetRelationshipFilters(await response.json(), payload)
}

export async function createDatasetRelationship(
  payload: DatasetRelationshipPayload,
  userId: string,
  workspaceId?: string
): Promise<DatasetRelationship> {
  const filtered = Boolean(payload.left.dimension_filter || payload.right.dimension_filter)
  const response = await apiFetch(
    `${API_URL}/datasets/relationships${filtered ? "/filtered" : ""}`,
    {
      method: "POST",
      headers: await workspaceJsonHeaders(
        userId,
        workspaceId
      ),
      body: JSON.stringify(payload),
    }
  )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to save dataset relationship"
    )
  }

  return verifyDatasetRelationshipFilters(await response.json(), payload)
}

export async function getDatasetRelationships(
  userId: string,
  workspaceId?: string,
  options?: {
    notifyAvailability?: boolean
  }
): Promise<DatasetRelationship[]> {
  const response = await apiFetch(
    `${API_URL}/datasets/relationships`,
    {
      headers: await workspaceHeaders(
        userId,
        workspaceId
      ),
    },
    apiRequestTimeoutMs,
    options?.notifyAvailability !== false
  )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to load dataset relationships"
    )
  }

  return response.json()
}

export async function renameDatasetRelationship(
  relationshipId: number, name: string, userId: string, workspaceId?: string
): Promise<{ id: number; name: string }> {
  const response = await apiFetch(`${API_URL}/datasets/relationships/${relationshipId}/name`, {
    method: "PATCH",
    headers: await workspaceJsonHeaders(userId, workspaceId),
    body: JSON.stringify({ name }),
  })
  if (!response.ok) await throwApiError(response, "Failed to rename dataset relationship")
  return response.json()
}

export async function deleteDatasetRelationship(
  relationshipId: number,
  userId: string,
  workspaceId?: string
): Promise<{ deleted: boolean }> {
  const response = await apiFetch(
    `${API_URL}/datasets/relationships/${relationshipId}`,
    {
      method: "DELETE",
      headers: await workspaceHeaders(
        userId,
        workspaceId
      ),
    }
  )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to delete dataset relationship"
    )
  }

  return response.json()
}

export async function getDatasetJoinCache(
  datasetId: number,
  dashboardKey: string,
  userId: string,
  workspaceId?: string
): Promise<DatasetJoinResult | null> {
  const params = new URLSearchParams({
    dataset_id: String(
      cleanPositiveIntegerId(
        datasetId,
        "Dataset id"
      )
    ),
    dashboard: dashboardKey,
  })
  const response = await apiFetch(
    `${API_URL}/datasets/join/cache?${params.toString()}`,
    {
      headers: await workspaceHeaders(
        userId,
        workspaceId
      ),
    }
  )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to load the joined dataset cache"
    )
  }

  return response.json()
}

export async function getDatasetMetrics(
  id: number,
  userId: string,
  workspaceId?: string,
  includeDates = false
): Promise<DatasetMetricsResponse> {
  const cleanDatasetId =
    cleanPositiveIntegerId(
      id,
      "Dataset id"
    )
  const cacheIdentity =
    getWorkspaceCacheIdentity(
      userId,
      workspaceId
    )
  const cacheKey =
    `dataset-metrics:${cacheIdentity}:${cleanDatasetId}${includeDates ? ":dates" : ""}`

  return getCachedRead(
    cacheKey,
    async () => {
      const response =
        await apiFetch(
          `${API_URL}/datasets/${cleanDatasetId}/metrics${includeDates ? "?include_dates=true" : ""}`,
          {
            headers: await workspaceHeaders(
              userId,
              workspaceId
            ),
          }
        )

      if (!response.ok) {
        await throwApiError(
          response,
          "Failed to load dataset metrics"
        )
      }

      return response.json()
    }
  )
}

export async function getDatasetSources(
  userId: string,
  workspaceId?: string
): Promise<DatasetSourceOption[]> {
  let response: Response

  try {
    response =
      await apiFetch(
        `${API_URL}/datasets/sources`,
        {
          cache: "no-store",
          headers: await workspaceHeaders(
            userId,
            workspaceId
          ),
        },
        connectionRequestTimeoutMs
      )
  } catch (error) {
    rethrowApiFetchError(
      error,
      "Dataset source service is unavailable."
    )
  }

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to load dataset sources"
    )
  }

  const data = await response.json()

  return data.sources ?? []
}

export async function getDataSourceConnections(
  userId: string,
  workspaceId?: string
): Promise<DataSourceConnection[]> {
  let response: Response

  try {
    response =
      await apiFetch(
        `${API_URL}/datasets/source-connections`,
        {
          cache: "no-store",
          headers: await workspaceHeaders(
            userId,
            workspaceId
          ),
        },
        connectionRequestTimeoutMs
      )
  } catch (error) {
    rethrowApiFetchError(
      error,
      "Data source connection service is unavailable."
    )
  }

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to load data source connections"
    )
  }

  return response.json()
}

export async function getWeeklyReportPreference(
  userId: string,
  workspaceId?: string
): Promise<WeeklyReportPreference> {
  const response =
    await apiFetch(
      `${API_URL}/alerts/weekly-report`,
      {
        headers: await workspaceHeaders(
          userId,
          workspaceId
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to load weekly report setup"
    )
  }

  return response.json()
}

export async function getWeeklyReportDeliveryHistory(userId: string, workspaceId?: string): Promise<WeeklyReportDeliveryLog[]> {
  const response = await apiFetch(`${API_URL}/alerts/weekly-report/delivery-history?limit=20`, {
    headers: await workspaceHeaders(userId, workspaceId), cache: "no-store",
  }, apiRequestTimeoutMs, false)
  if (!response.ok) await throwApiError(response, "Delivery history could not be loaded")
  return response.json()
}

export async function getWeeklyReportDeliveryConfig(
  userId: string,
  workspaceId?: string,
  options?: {
    notifyAvailability?: boolean
  }
): Promise<WeeklyReportDeliveryConfig> {
  const response =
    await apiFetch(
      `${API_URL}/alerts/weekly-report/delivery-config`,
      {
        headers: await workspaceHeaders(
          userId,
          workspaceId
        ),
      },
      apiRequestTimeoutMs,
      options?.notifyAvailability !== false
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to load weekly report delivery configuration"
    )
  }

  return response.json()
}

export async function getAIStatus(
  userId: string,
  signal?: AbortSignal,
): Promise<AIStatus> {
  const response = await apiFetch(`${API_URL}/ai/status`, {
    headers: await workspaceHeaders(userId, userId),
    cache: "no-store",
    signal,
  })

  if (!response.ok) {
    await throwApiError(response, "AI service status is unavailable.")
  }

  return response.json()
}

export async function getPlatformAdminOverview(
  userId: string
): Promise<PlatformAdminOverview> {
  const response =
    await apiFetch(
      `${API_URL}/admin/overview`,
      {
        headers: await workspaceHeaders(
          userId,
          userId
        ),
        cache: "no-store",
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Platform admin access is unavailable"
    )
  }

  return response.json()
}

export async function getPlatformAdminEmailSettings(
  userId: string
): Promise<PlatformAdminEmailSettings> {
  const response =
    await apiFetch(
      `${API_URL}/admin/email-settings`,
      {
        headers: await workspaceHeaders(
          userId,
          userId
        ),
        cache: "no-store",
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Decisionate email settings are unavailable"
    )
  }

  return response.json()
}

export async function whiteLabelRequest<T>(userId: string, path = "", init: RequestInit = {}): Promise<T> {
  const response = await apiFetch(`${API_URL}/admin/white-label${path}`, {
    ...init, cache: "no-store", headers: await workspaceJsonHeaders(userId, userId),
  })
  if (!response.ok) await throwApiError(response, "White-label setup is unavailable")
  return response.json()
}

export async function hostedPortalRequest<T>(userId: string, path = "", init: RequestInit = {}): Promise<T> {
  const response = await apiFetch(`${API_URL}/api/v2/hosted-portals${path}`, {
    ...init, cache: "no-store", headers: await workspaceJsonHeaders(userId, userId),
  }, 120_000)
  if (!response.ok) await throwApiError(response, "Portal setup could not be completed")
  return response.json()
}

export async function hostedSubdomainRequest<T>(userId: string, path = "", init: RequestInit = {}, admin = false): Promise<T> {
  const response = await apiFetch(`${API_URL}${admin ? "/admin" : "/api/v2"}/hosted-subdomains${path}`, {
    ...init, cache: "no-store", headers: await workspaceJsonHeaders(userId, admin ? userId : undefined),
  }, 90_000)
  if (!response.ok) await throwApiError(response, "Hosted portal could not be updated")
  const result = await response.json()
  if (!admin && path === "/activate" && init.method?.toUpperCase() === "POST") {
    invalidateApiReadCache([`organization:${userId.trim()}`, `organization-workspaces:${userId.trim()}`])
    notifyWorkspaceAccessChanged()
  }
  return result
}

export async function whiteLabelAvailabilityRequest<T>(userId: string, init: RequestInit = {}): Promise<T> {
  const response = await apiFetch(`${API_URL}/admin/white-label-availability`, {
    ...init, cache: "no-store", headers: await workspaceJsonHeaders(userId, userId),
  })
  if (!response.ok) await throwApiError(response, "White-label availability could not be updated")
  return response.json()
}

export async function downloadWhiteLabelPackage(userId: string, applicationId: string, revision?: number): Promise<Blob> {
  const query = revision === undefined ? "" : `?revision=${encodeURIComponent(revision)}`
  const response = await apiFetch(`${API_URL}/admin/white-label/${encodeURIComponent(applicationId)}/package${query}`, {
    cache: "no-store", headers: await workspaceHeaders(userId, userId),
  })
  if (!response.ok) await throwApiError(response, "The setup package could not be created")
  return response.blob()
}

export async function updatePlatformAdminEmailSettings(
  userId: string,
  payload: PlatformAdminEmailSettingsUpdate
): Promise<PlatformAdminEmailSettings> {
  const response =
    await apiFetch(
      `${API_URL}/admin/email-settings`,
      {
        method: "PATCH",
        headers: await workspaceJsonHeaders(
          userId,
          userId
        ),
        body: JSON.stringify(payload),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Decisionate email settings could not be saved"
    )
  }

  return response.json()
}

export async function getPlatformAdminMaintenance(
  userId: string
): Promise<MaintenanceNotice | null> {
  const response =
    await apiFetch(
      `${API_URL}/admin/maintenance`,
      {
        headers: await workspaceHeaders(
          userId,
          userId
        ),
        cache: "no-store",
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Maintenance settings are unavailable"
    )
  }

  return response.json()
}

export async function updatePlatformAdminMaintenance(
  userId: string,
  payload: PlatformAdminMaintenanceUpdate
): Promise<PlatformAdminMaintenanceResult> {
  const response =
    await apiFetch(
      `${API_URL}/admin/maintenance`,
      {
        method: "PUT",
        headers: await workspaceJsonHeaders(
          userId,
          userId
        ),
        body: JSON.stringify(payload),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Maintenance notice could not be saved"
    )
  }

  return response.json()
}

export async function completePlatformAdminMaintenance(
  userId: string
): Promise<PlatformAdminMaintenanceResult> {
  const response =
    await apiFetch(
      `${API_URL}/admin/maintenance/complete`,
      {
        method: "POST",
        headers: await workspaceJsonHeaders(
          userId,
          userId
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Maintenance notice could not be ended"
    )
  }

  return response.json()
}

export async function getPlatformAdminCreditSettings(
  userId: string
): Promise<PlatformAdminCreditSettings> {
  const response =
    await apiFetch(
      `${API_URL}/admin/credit-settings`,
      {
        headers: await workspaceHeaders(
          userId,
          userId
        ),
        cache: "no-store",
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Decisionate credit settings are unavailable"
    )
  }

  return response.json()
}

export async function updatePlatformAdminCreditSettings(
  userId: string,
  payload: PlatformAdminCreditSettingsUpdate
): Promise<PlatformAdminCreditSettings> {
  const response =
    await apiFetch(
      `${API_URL}/admin/credit-settings`,
      {
        method: "PATCH",
        headers: await workspaceJsonHeaders(
          userId,
          userId
        ),
        body: JSON.stringify(payload),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Decisionate credit settings could not be saved"
    )
  }

  return response.json()
}

export async function getPlatformAdminAccess(
  userId: string
): Promise<boolean> {
  const response =
    await apiFetch(
      `${API_URL}/admin/access`,
      {
        headers: await workspaceHeaders(
          userId,
          userId
        ),
        cache: "no-store",
      }
    )

  if (!response.ok) {
    if (response.status === 403 || response.status === 404) return false
    await throwApiError(response, "Unable to check account access")
  }

  const payload = await response.json() as {
    allowed?: boolean
  }
  return payload.allowed === true
}

export async function getPlatformAdminAccessDetails(
  userId: string
): Promise<PlatformAdminAccessDetails> {
  const response =
    await apiFetch(
      `${API_URL}/admin/access`,
      {
        headers: await workspaceHeaders(
          userId,
          userId
        ),
        cache: "no-store",
      }
    )

  if (!response.ok) {
    return {
      allowed: false,
      full_access: false,
      permissions: [],
      available_permissions: [],
    }
  }

  return response.json()
}

export async function addPlatformAdminAdministrators(
  userId: string,
  userReferences: string[],
  permissions: string[]
): Promise<PlatformAdminAdministrator[]> {
  const response =
    await apiFetch(
      `${API_URL}/admin/administrators`,
      {
        method: "POST",
        headers: await workspaceJsonHeaders(
          userId,
          userId
        ),
        body: JSON.stringify({
          user_references: userReferences,
          permissions,
        }),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Platform admin access could not be saved"
    )
  }

  const payload = await response.json()
  return payload.administrators ?? []
}

export async function getPlatformAdminOrganizations(
  userId: string
): Promise<PlatformAdminOrganization[]> {
  const response =
    await apiFetch(
      `${API_URL}/admin/organizations`,
      {
        headers: await workspaceHeaders(
          userId,
          userId
        ),
        cache: "no-store",
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Platform organizations are unavailable"
    )
  }

  return response.json()
}

export async function createPlatformAdminOrganization(
  userId: string,
  payload: {
    name: string
    owner_email: string
    plan: string
    billing_expires_at?: string | null
    member_emails?: string[]
  }
): Promise<PlatformAdminOrganization> {
  const response =
    await apiFetch(
      `${API_URL}/admin/organizations`,
      {
        method: "POST",
        headers: await workspaceJsonHeaders(
          userId,
          userId
        ),
        body: JSON.stringify(payload),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Workspace could not be provisioned"
    )
  }

  return response.json()
}

export async function updatePlatformAdminOrganizationSubscription(
  userId: string,
  organizationId: number,
  payload: {
    plan: string
    billing_expires_at?: string | null
  }
): Promise<PlatformAdminOrganization> {
  const response =
    await apiFetch(
      `${API_URL}/admin/organizations/${organizationId}/subscription`,
      {
        method: "PATCH",
        headers: await workspaceJsonHeaders(
          userId,
          userId
        ),
        body: JSON.stringify(payload),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Workspace billing could not be updated"
    )
  }

  return response.json()
}

export async function getPlatformAdminUsers(
  userId: string,
  search?: string,
  limit = 100,
  userEmail?: string,
  offset = 0,
): Promise<PlatformAdminUser[]> {
  const params = new URLSearchParams({
    limit: String(limit),
    offset: String(offset),
  })
  if (search?.trim()) {
    params.set("search", search.trim())
  }

  const response =
    await apiFetch(
      `${API_URL}/admin/users?${params.toString()}`,
      {
        headers: await workspaceHeaders(
          userId,
          userId,
          userEmail
        ),
        cache: "no-store",
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Platform users are unavailable"
    )
  }

  return response.json()
}

export type UserEmailRepairResult = {
  checked: number; emails_updated: number; users_deleted: number
  unresolved: { user_id: string; reason: string }[]
  provider_unavailable: boolean; next_user_id: string | null; remaining_unmapped?: number
}

export type UserEmailReassignmentPreview = {
  user_id: string
  email: string
  previous_email: string | null
  source_user_id: string | null
  target_paused: boolean
  change_required?: boolean
}

export async function previewPlatformUserEmailReassignment(userId: string, targetUserId: string, email: string, previousEmail: string | null): Promise<UserEmailReassignmentPreview> {
  const response = await apiFetch(`${API_URL}/admin/users/reassign-email/preview`, {
    method: "POST", headers: await workspaceJsonHeaders(userId, userId),
    body: JSON.stringify({ user_id: targetUserId, email, previous_email: previousEmail }),
  }, 45000)
  if (!response.ok) await throwApiError(response, "The reassignment could not be reviewed")
  return response.json()
}

export async function reassignPlatformUserEmail(userId: string, targetUserId: string, email: string, previousEmail: string | null, reason: string, sourceUserId?: string | null): Promise<{ user_id: string; email: string; mapped: boolean; changed: boolean; paused_user_id?: string | null }> {
  const response = await apiFetch(`${API_URL}/admin/users/reassign-email`, {
    method: "POST", headers: await workspaceJsonHeaders(userId, userId),
    body: JSON.stringify({ user_id: targetUserId, email, previous_email: previousEmail, reason, confirmation: "REASSIGN USER EMAIL", source_user_id: sourceUserId }),
  }, 45000)
  if (!response.ok) await throwApiError(response, "The account could not be reassigned")
  return response.json()
}

export async function repairPlatformUserEmails(userId: string, afterUserId: string | null): Promise<UserEmailRepairResult> {
  const response = await apiFetch(`${API_URL}/admin/users/repair-emails`, {
    method: "POST", headers: await workspaceJsonHeaders(userId, userId),
    body: JSON.stringify({ confirmation: "REPAIR USERS", after_user_id: afterUserId }),
  }, 45000)
  if (!response.ok) await throwApiError(response, "User records could not be repaired")
  return response.json()
}

export async function linkPlatformAdminIdentity(
  userId: string,
  targetUserId: string
): Promise<PlatformAdminIdentityLink> {
  const response =
    await apiFetch(
      `${API_URL}/admin/identity-links`,
      {
        method: "POST",
        headers: await workspaceJsonHeaders(
          userId,
          userId
        ),
        body: JSON.stringify({
          target_user_id: targetUserId,
        }),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Provider identity could not be linked"
    )
  }

  return response.json()
}

export async function deletePlatformAdminOrganization(
  userId: string,
  organizationId: number
): Promise<PlatformAdminDeleteResponse> {
  const response =
    await apiFetch(
      `${API_URL}/admin/organizations/${organizationId}/delete`,
      {
        method: "POST",
        headers: await workspaceJsonHeaders(
          userId,
          userId
        ),
        body: JSON.stringify({
          confirmation: "DELETE WORKSPACE",
        }),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Workspace could not be deleted"
    )
  }

  return response.json()
}

export async function deletePlatformAdminUser(
  userId: string,
  targetUserId: string
): Promise<PlatformAdminDeleteResponse> {
  const response =
    await apiFetch(
      `${API_URL}/admin/users/delete`,
      {
        method: "POST",
        headers: await workspaceJsonHeaders(
          userId,
          userId
        ),
        body: JSON.stringify({
          user_id: targetUserId,
          confirmation: "DELETE USER",
        }),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "User could not be deleted"
    )
  }

  return response.json()
}

export async function getPlatformAdminAuditEvents(
  userId: string,
  limit = 100
): Promise<PlatformAdminAuditEvent[]> {
  const response =
    await apiFetch(
      `${API_URL}/admin/audit-events?limit=${limit}`,
      {
        headers: await workspaceHeaders(
          userId,
          userId
        ),
        cache: "no-store",
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Platform admin audit history is unavailable"
    )
  }

  return response.json()
}

export async function getPlatformAdminAlertDeliveries(
  userId: string,
  status?: string,
  limit = 50
): Promise<PlatformAdminAlertDelivery[]> {
  const params = new URLSearchParams({
    limit: String(limit),
  })
  if (status) {
    params.set("status", status)
  }

  const response =
    await apiFetch(
      `${API_URL}/admin/alert-deliveries?${params.toString()}`,
      {
        headers: await workspaceHeaders(
          userId,
          userId
        ),
        cache: "no-store",
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Platform alert delivery history is unavailable"
    )
  }

  return response.json()
}

export async function getPlatformAdminUsageActivity(
  userId: string,
  days = 30,
  limit = 200
): Promise<PlatformAdminUsage> {
  const params = new URLSearchParams({
    days: String(days),
    limit: String(limit),
  })
  const response =
    await apiFetch(
      `${API_URL}/admin/usage-activity?${params.toString()}`,
      {
        headers: await workspaceHeaders(
          userId,
          userId
        ),
        cache: "no-store",
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Platform usage activity is unavailable"
    )
  }

  return response.json()
}

export async function getPlatformAdminOrganizationMembers(
  userId: string,
  organizationId: number
): Promise<PlatformAdminMember[]> {
  const response =
    await apiFetch(
      `${API_URL}/admin/organizations/${organizationId}/members`,
      {
        headers: await workspaceHeaders(
          userId,
          userId
        ),
        cache: "no-store",
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Platform organization members are unavailable"
    )
  }

  return response.json()
}

export async function getPlatformAdminOrganizationInvites(
  userId: string,
  organizationId: number
): Promise<PlatformAdminInvite[]> {
  const response =
    await apiFetch(
      `${API_URL}/admin/organizations/${organizationId}/invites`,
      {
        headers: await workspaceHeaders(
          userId,
          userId
        ),
        cache: "no-store",
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Platform organization invites are unavailable"
    )
  }

  return response.json()
}

export async function addPlatformAdminOrganizationInvite(
  userId: string,
  organizationId: number,
  email: string,
  role: "member" | "client"
): Promise<PlatformAdminInvite> {
  const response =
    await apiFetch(
      `${API_URL}/admin/organizations/${organizationId}/invites`,
      {
        method: "POST",
        headers: await workspaceJsonHeaders(
          userId,
          userId
        ),
        body: JSON.stringify({ email, role }),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Platform invite could not be created"
    )
  }

  return response.json()
}

export async function removePlatformAdminOrganizationInvite(
  userId: string,
  organizationId: number,
  inviteId: number
): Promise<void> {
  const response =
    await apiFetch(
      `${API_URL}/admin/organizations/${organizationId}/invites/${inviteId}`,
      {
        method: "DELETE",
        headers: await workspaceHeaders(
          userId,
          userId
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Platform invite could not be removed"
    )
  }
}

export async function updatePlatformAdminMemberRole(
  userId: string,
  organizationId: number,
  memberId: number,
  role: "member" | "client"
): Promise<PlatformAdminMember> {
  const response =
    await apiFetch(
      `${API_URL}/admin/organizations/${organizationId}/members/${memberId}`,
      {
        method: "PATCH",
        headers: await workspaceJsonHeaders(
          userId,
          userId
        ),
        body: JSON.stringify({ role }),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Platform member role could not be updated"
    )
  }

  return response.json()
}

export async function addPlatformAdminMember(
  userId: string,
  organizationId: number,
  clerkUserId: string,
  role: "member" | "client"
): Promise<PlatformAdminMember> {
  const response =
    await apiFetch(
      `${API_URL}/admin/organizations/${organizationId}/members`,
      {
        method: "POST",
        headers: await workspaceJsonHeaders(
          userId,
          userId
        ),
        body: JSON.stringify({
          clerk_user_id: clerkUserId,
          role,
        }),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Platform member could not be added"
    )
  }

  return response.json()
}

export async function removePlatformAdminMember(
  userId: string,
  organizationId: number,
  memberId: number
): Promise<void> {
  const response =
    await apiFetch(
      `${API_URL}/admin/organizations/${organizationId}/members/${memberId}`,
      {
        method: "DELETE",
        headers: await workspaceHeaders(
          userId,
          userId
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Platform member could not be removed"
    )
  }
}

export async function updateWeeklyReportPreference(
  payload: WeeklyReportPreference,
  userId: string,
  workspaceId?: string
): Promise<WeeklyReportPreference> {
  const response =
    await apiFetch(
      `${API_URL}/alerts/weekly-report`,
      {
        method: "PUT",
        headers: await workspaceJsonHeaders(
          userId,
          workspaceId ?? userId
        ),
        body: JSON.stringify(
          payload
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to save weekly report setup"
    )
  }

  return response.json()
}

export async function sendWeeklyReportTestEmail(
  userId: string,
  workspaceId?: string
): Promise<WeeklyReportDeliveryResult> {
  const response =
    await apiFetch(
      `${API_URL}/alerts/weekly-report/send-test`,
      {
        method: "POST",
        headers: await workspaceHeaders(
          userId,
          workspaceId
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to send test KPI email"
    )
  }

  return response.json()
}

export async function createDataSourceConnection(
  payload: DataSourceConnectionCreatePayload,
  userId: string,
  workspaceId?: string
): Promise<DataSourceConnection> {
  const cleanPayload =
    cleanDataSourceCreatePayload(
      payload
    )

  const response =
    await apiFetch(
      `${API_URL}/datasets/source-connections`,
      {
        method: "POST",
        headers: await workspaceJsonHeaders(
          userId,
          workspaceId ?? userId
        ),
        body: JSON.stringify(
          cleanPayload
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to create data source connection"
    )
  }

  return response.json()
}

export async function updateDataSourceConnection(
  connectionId: number,
  payload: DataSourceConnectionUpdatePayload,
  userId: string,
  workspaceId?: string
): Promise<DataSourceConnection> {
  const cleanConnectionId =
    cleanPositiveIntegerId(
      connectionId,
      "Connection id"
    )
  const cleanPayload =
    cleanDataSourceUpdatePayload(
      payload
    )

  const response =
    await apiFetch(
      `${API_URL}/datasets/source-connections/${cleanConnectionId}`,
      {
        method: "PATCH",
        headers: await workspaceJsonHeaders(
          userId,
          workspaceId
        ),
        body: JSON.stringify(
          cleanPayload
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to update data source connection"
    )
  }

  return response.json()
}

export async function syncDataSourceConnection(
  connectionId: number,
  userId: string,
  workspaceId?: string,
  payload: DataSourceConnectionSyncPayload = {}
): Promise<DataSourceConnectionSyncResult> {
  const cleanConnectionId =
    cleanPositiveIntegerId(
      connectionId,
      "Connection id"
    )

  const response =
    await apiFetch(
      `${API_URL}/datasets/source-connections/${cleanConnectionId}/sync`,
      {
        method: "POST",
        headers: await workspaceJsonHeaders(
          userId,
          workspaceId
        ),
        body: JSON.stringify(payload),
      },
      connectorSyncRequestTimeoutMs
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to sync connector data"
    )
  }

  return response.json()
}

export async function updateDataSourceConnectionSchedule(
  connectionId: number,
  payload: DataSourceConnectionSchedulePayload,
  userId: string,
  workspaceId?: string
): Promise<DataSourceConnection> {
  const cleanConnectionId =
    cleanPositiveIntegerId(
      connectionId,
      "Connection id"
    )
  const response = await apiFetch(
    `${API_URL}/datasets/source-connections/${cleanConnectionId}/schedule`,
    {
      method: "PATCH",
      headers: await workspaceJsonHeaders(
        userId,
        workspaceId
      ),
      body: JSON.stringify(payload),
    }
  )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to update connector schedule"
    )
  }

  return response.json()
}

export async function startOAuthConnection(
  connectionId: number,
  userId: string,
  workspaceId?: string
): Promise<OAuthStartResponse> {
  const cleanConnectionId =
    cleanPositiveIntegerId(
      connectionId,
      "Connection id"
    )
  const response = await apiFetch(
    `${API_URL}/oauth/connections/${cleanConnectionId}/start`,
    {
      headers: await workspaceHeaders(
        userId,
        workspaceId
      ),
    }
  )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to start connector authorization"
    )
  }

  return response.json()
}

export async function refreshSageBusinesses(
  connectionId: number,
  userId: string,
  workspaceId?: string
): Promise<DataSourceConnection> {
  const cleanConnectionId =
    cleanPositiveIntegerId(
      connectionId,
      "Connection id"
    )
  const response = await apiFetch(
    `${API_URL}/oauth/connections/${cleanConnectionId}/sage-businesses`,
    {
      method: "POST",
      headers: await workspaceHeaders(
        userId,
        workspaceId
      ),
    }
  )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to refresh Sage businesses"
    )
  }

  return response.json()
}

export async function cancelOAuthAuthorization(
  connectionId: number,
  userId: string,
  workspaceId?: string
) {
  const cleanConnectionId =
    cleanPositiveIntegerId(
      connectionId,
      "Connection id"
    )
  const response = await apiFetch(
    `${API_URL}/oauth/connections/${cleanConnectionId}/authorization`,
    {
      method: "DELETE",
      headers: await workspaceHeaders(
        userId,
        workspaceId
      ),
    }
  )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to cancel connector authorization"
    )
  }

  return response.json()
}

export async function getBillingStatus(
  userId: string,
  workspaceId?: string
): Promise<BillingStatus> {
  const response = await apiFetch(
    `${API_URL}/billing`,
    {
      headers: await workspaceHeaders(
        userId,
        workspaceId
      ),
    }
  )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to load billing status"
    )
  }

  return response.json()
}

export async function getBillingAccessStatus(
  userId: string,
  workspaceId?: string,
  fresh = false
): Promise<BillingAccessStatus> {
  const cacheKey =
    `billing-access:${getWorkspaceCacheIdentity(
      userId,
      workspaceId
    )}`

  if (fresh) invalidateApiReadCache([cacheKey])
  return getCachedRead(
    cacheKey,
    async () => {
      const response = await apiFetch(
        `${API_URL}/billing/access`,
        {
          headers: await workspaceHeaders(
            userId,
            workspaceId
          ),
        }
      )

      if (!response.ok) {
        await throwApiError(
          response,
          "Failed to load subscription access"
        )
      }

      return response.json()
    }
  )
}

export async function createBillingCheckout(
  userId: string,
  workspaceId?: string,
  payload: BillingCheckoutPayload = {}
): Promise<BillingCheckoutResponse> {
  const response = await apiFetch(
    `${API_URL}/billing/checkout`,
    {
      method: "POST",
      headers: await workspaceJsonHeaders(
        userId,
        workspaceId
      ),
      body: JSON.stringify(payload),
    }
  )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to start billing checkout"
    )
  }

  return response.json()
}

export async function confirmBillingCheckout(
  userId: string,
  workspaceId: string,
  sessionId: string
): Promise<{ status: "confirmed" | "pending" | "expired" | "requires_action"; access_allowed: boolean }> {
  const response = await apiFetch(`${API_URL}/billing/checkout/confirm`, {
    method: "POST",
    headers: await workspaceJsonHeaders(userId, workspaceId),
    body: JSON.stringify({ session_id: sessionId }),
  })
  if (!response.ok) await throwApiError(response, "Unable to confirm payment. Please check again.")
  const result = await response.json()
  if (result.status === "confirmed") invalidateApiReadCache(["billing-access:"])
  return result
}

export async function refreshBillingSubscription(userId: string, workspaceId: string): Promise<BillingStatus> {
  const response = await apiFetch(`${API_URL}/billing/refresh`, {
    method: "POST", headers: await workspaceHeaders(userId, workspaceId),
  })
  if (!response.ok) await throwApiError(response, "Unable to refresh your subscription. Please try again.")
  const result = await response.json()
  invalidateApiReadCache(["billing-access:"])
  window.dispatchEvent(new Event("decisionate:billing-updated"))
  return result
}

export async function createAICreditTopup(
  userId: string,
  workspaceId: string | undefined,
  creditPacks: number,
  quote?: { packSize: number; priceCents: number }
): Promise<AICreditTopupResponse> {
  const response = await apiFetch(
    `${API_URL}/billing/ai-credits/topup`,
    {
      method: "POST",
      headers: await workspaceJsonHeaders(
        userId,
        workspaceId
      ),
      body: JSON.stringify({
        credit_packs: creditPacks,
        ...(quote ? { expected_pack_size: quote.packSize, expected_price_cents: quote.priceCents } : {}),
      }),
    }
  )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to start AI credit top-up"
    )
  }

  return response.json()
}

export async function confirmAICreditTopup(
  userId: string, workspaceId: string, sessionId: string
): Promise<AICreditPurchaseConfirmation> {
  const response = await apiFetch(`${API_URL}/billing/ai-credits/topup/confirm`, {
    method: "POST",
    headers: await workspaceJsonHeaders(userId, workspaceId),
    body: JSON.stringify({ session_id: sessionId }),
  })
  if (!response.ok) await throwApiError(response, "Unable to confirm your AI credit purchase. Please check again.")
  return response.json()
}

export async function createBillingPortal(
  userId: string,
  workspaceId?: string
): Promise<BillingPortalResponse> {
  const response = await apiFetch(
    `${API_URL}/billing/portal`,
    {
      method: "POST",
      headers: await workspaceHeaders(
        userId,
        workspaceId
      ),
    }
  )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to open billing portal"
    )
  }

  return response.json()
}

export async function deleteDataSourceConnection(
  connectionId: number,
  userId: string,
  workspaceId?: string
) {
  const cleanConnectionId =
    cleanPositiveIntegerId(
      connectionId,
      "Connection id"
    )

  const response =
    await apiFetch(
      `${API_URL}/datasets/source-connections/${cleanConnectionId}`,
      {
        method: "DELETE",
        headers: await workspaceHeaders(
          userId,
          workspaceId ?? userId
        ),
      },
      apiMutationTimeoutMs
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to delete data source connection"
    )
  }

  return response.json()
}

export async function getDatasetDetails(
  id: number,
  userId: string,
  workspaceId?: string,
  options?: {
    includeAllRows?: boolean
    includeAIAnalysis?: boolean
    startDate?: string
    periodFilter?: ForecastPeriodFilter
    aggregation?: DashboardAggregation
    aggregationType?: DashboardValueAggregation
    forceRefresh?: boolean
    notifyAvailability?: boolean
    dimensionFilter?: DimensionFilter
  }
) {
  const cleanDatasetId =
    cleanPositiveIntegerId(
      id,
      "Dataset id"
    )

  const queryParams = new URLSearchParams()

  if (options?.includeAllRows) {
    queryParams.set("include_all_rows", "true")
  }

  if (options?.includeAIAnalysis === false) {
    queryParams.set("include_ai_analysis", "false")
  }

  if (options?.startDate) {
    queryParams.set("start_date", options.startDate)
  }

  if (options?.periodFilter) {
    queryParams.set("period_filter", options.periodFilter)
  }

  if (options?.aggregation) {
    queryParams.set("aggregation", options.aggregation)
  }

  if (options?.aggregationType) {
    queryParams.set(
      "aggregation_type",
      options.aggregationType
    )
  }

  const queryString = queryParams.toString()
  const query = queryString
    ? `?${queryString}`
    : ""

  const dimensionBody = options?.dimensionFilter ? JSON.stringify(options.dimensionFilter) : ""
  const workspaceKey = getWorkspaceCacheIdentity(userId, workspaceId)
  const datasetKey = `dataset-details:${workspaceKey}:${cleanDatasetId}:`
  const cacheKey = `${datasetKey}${queryString}:${dimensionBody}`

  if (options?.forceRefresh) {
    invalidateApiReadCache([cacheKey])
  }

  return getCachedRead(
    cacheKey,
    async () => {
      const response =
        await apiFetch(
          `${API_URL}/datasets/${cleanDatasetId}/details${query}`,
          {
            ...(dimensionBody ? { method: "POST", body: dimensionBody } : {}),
            headers: { ...await workspaceHeaders(userId, workspaceId), ...(dimensionBody ? { "Content-Type": "application/json" } : {}) },
          },
          datasetDetailsRequestTimeoutMs,
          options?.notifyAvailability ?? true,
        )

      if (!response.ok) {
        const error = new ApiError(await readApiErrorMessage(response, "Failed to load dataset"), response.status)
        if (isDatasetNotFound(error)) {
          // The workspace's cached list may still link to a dataset that has been removed.
          invalidateApiReadCache([`datasets:${workspaceKey}:`, datasetKey])
        }
        throw error
      }

      const result = await response.json()
      if (options?.dimensionFilter && (result.dimension_filter?.column !== options.dimensionFilter.column
        || JSON.stringify(result.dimension_filter?.values) !== JSON.stringify(options.dimensionFilter.values))) {
        throw new ApiError("The selected dimension filter could not be applied. Please try again shortly.", 503)
      }
      return result
    }
  )
}

export async function updateDatasetMetricSelection(
  id: number,
  selectedMetricColumns: string[],
  userId: string,
  workspaceId?: string,
  businessObjective?: string,
  selectRecommendedMetricColumns = false,
  curatedPolicyVersion?: string,
): Promise<DatasetMetricSelectionResponse> {
  const cleanDatasetId =
    cleanPositiveIntegerId(
      id,
      "Dataset id"
    )
  const selectedColumns = Array.from(
    new Set(
      selectedMetricColumns
        .map(column => column.trim())
        .filter(Boolean)
    )
  )
  const cachePrefixes = [
    `dataset-details:${getWorkspaceCacheIdentity(userId, workspaceId)}:${cleanDatasetId}:`,
    `dataset-metrics:${getWorkspaceCacheIdentity(userId, workspaceId)}:${cleanDatasetId}`,
  ]
  // A disconnected response does not mean the write failed. Recovery must
  // never verify the save against a cached pre-save selection.
  invalidateApiReadCache(cachePrefixes)
  const response = await apiFetch(
    `${API_URL}/datasets/${cleanDatasetId}/metric-selection`,
    {
      method: "PATCH",
      headers: await workspaceJsonHeaders(
        userId,
        workspaceId ?? userId
      ),
      body: JSON.stringify({
        selected_metric_columns: selectedColumns,
        ...(curatedPolicyVersion ? {
          use_curated_recommendations: true,
          policy_version: curatedPolicyVersion,
        } : {}),
        ...(businessObjective
          ? { business_objective: businessObjective }
          : {}),
        ...(selectRecommendedMetricColumns
          ? { select_recommended_metric_columns: true }
          : {}),
      }),
    },
    datasetMetricSelectionTimeoutMs,
    false,
  )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to update dataset metrics"
    )
  }

  invalidateApiReadCache(cachePrefixes)

  return response.json()
}

export async function getDatasetAnomalies(
  id: number,
  userId: string,
  workspaceId?: string,
  options?: {
    metric?: string
    dateColumn?: string
    startDate?: string
    endDate?: string
    periodFilter?: ForecastPeriodFilter
    aggregation?: DashboardAggregation
    aggregationType?: DashboardValueAggregation
    sensitivity?: "high" | "medium" | "low"
    dimensionFilter?: DimensionFilter
  }
): Promise<DatasetAnomaliesResponse> {
  const cleanDatasetId =
    cleanPositiveIntegerId(
      id,
      "Dataset id"
    )
  const queryParams = new URLSearchParams()

  if (options?.endDate) queryParams.set("end_date", options.endDate)

  if (options?.metric) {
    queryParams.set("metric", options.metric)
  }

  if (options?.dateColumn) {
    queryParams.set(
      "date_column",
      options.dateColumn
    )
  }

  if (options?.startDate) {
    queryParams.set(
      "start_date",
      options.startDate
    )
  }

  if (options?.periodFilter) {
    queryParams.set(
      "period_filter",
      options.periodFilter
    )
  }

  if (options?.aggregation) {
    queryParams.set(
      "aggregation",
      options.aggregation
    )
  }

  if (options?.aggregationType) {
    queryParams.set(
      "aggregation_type",
      options.aggregationType
    )
  }

  if (options?.sensitivity) {
    queryParams.set(
      "sensitivity",
      options.sensitivity
    )
  }

  const queryString = queryParams.toString()
  const query = queryString
    ? `?${queryString}`
    : ""

  const dimensionBody = options?.dimensionFilter ? JSON.stringify(options.dimensionFilter) : ""
  const cacheKey =
    `dataset-anomalies:${getWorkspaceCacheIdentity(
      userId,
      workspaceId
    )}:${cleanDatasetId}:${queryString}:${dimensionBody}`

  return getCachedRead(
    cacheKey,
    async () => {
      const response =
        await apiFetch(
          `${API_URL}/datasets/${cleanDatasetId}/anomalies${query}`,
          {
            ...(dimensionBody ? { method: "POST", body: dimensionBody } : {}),
            headers: { ...await workspaceHeaders(userId, workspaceId), ...(dimensionBody ? { "Content-Type": "application/json" } : {}) },
          }
        )

      if (!response.ok) {
        await throwApiError(
          response,
          "Failed to detect dataset anomalies"
        )
      }

      const result = await response.json()
      if (options?.dimensionFilter && (result.dimension_filter?.column !== options.dimensionFilter.column
        || JSON.stringify(result.dimension_filter?.values) !== JSON.stringify(options.dimensionFilter.values))) {
        throw new ApiError("The selected dimension filter could not be applied. Please try again shortly.", 503)
      }
      return result
    }
  )
}

export async function getDatasetAIAnalysis(
  id: number,
  userId: string,
  workspaceId?: string,
  metric?: string,
  options?: {
    dateColumn?: string
    startDate?: string
    periodFilter?: ForecastPeriodFilter
    aggregation?: DashboardAggregation
    aggregationType?: DashboardValueAggregation
    dimensionFilter?: DimensionFilter
  }
): Promise<DatasetAIAnalysisResponse> {
  const cleanDatasetId =
    cleanPositiveIntegerId(
      id,
      "Dataset id"
    )
  const cleanMetric = metric?.trim()
  const queryParams = new URLSearchParams()

  if (cleanMetric) {
    queryParams.set("metric", cleanMetric)
  }

  if (options?.dateColumn) {
    queryParams.set("date_column", options.dateColumn)
  }

  if (options?.startDate) {
    queryParams.set("start_date", options.startDate)
  }

  if (options?.periodFilter) {
    queryParams.set("period_filter", options.periodFilter)
  }

  if (options?.aggregation) {
    queryParams.set("aggregation", options.aggregation)
  }

  if (options?.aggregationType) {
    queryParams.set(
      "aggregation_type",
      options.aggregationType
    )
  }

  const queryString = queryParams.toString()
  const query = queryString
    ? `?${queryString}`
    : ""

  const dimensionBody = options?.dimensionFilter ? JSON.stringify(options.dimensionFilter) : ""
  const cacheKey =
    `dataset-ai-analysis:${getWorkspaceCacheIdentity(
      userId,
      workspaceId
    )}:${cleanDatasetId}:${queryString}:${dimensionBody}`

  return getCachedRead(
    cacheKey,
    async () => {
      const response =
        await apiFetch(
          `${API_URL}/datasets/${cleanDatasetId}/ai-analysis${query}`,
          {
            ...(dimensionBody ? { method: "POST", body: dimensionBody } : {}),
            headers: { ...await workspaceHeaders(userId, workspaceId), ...(dimensionBody ? { "Content-Type": "application/json" } : {}) },
          }
        )

      if (!response.ok) {
        await throwApiError(
          response,
          "Failed to load metric AI analysis"
        )
      }

      const result = await response.json()
      if (options?.dateColumn && result.date_column !== options.dateColumn) {
        throw new ApiError("The selected date column could not be applied. Please try again shortly.", 503)
      }
      if (options?.dimensionFilter && (result.dimension_filter?.column !== options.dimensionFilter.column
        || JSON.stringify(result.dimension_filter?.values) !== JSON.stringify(options.dimensionFilter.values))) {
        throw new ApiError("The selected dimension filter could not be applied. Please try again shortly.", 503)
      }
      return result
    }
  )
}

export async function getPublicSharedDashboard(
  datasetId: number,
  token: string,
  dashboard?: string,
  signal?: AbortSignal
): Promise<PublicSharedDashboardResponse | null> {
  const cleanDatasetId =
    cleanPositiveIntegerId(
      datasetId,
      "Dataset id"
    )
  const cleanToken =
    token.trim()

  if (!cleanToken) {
    return null
  }

  const params =
    new URLSearchParams({
      token: cleanToken,
    })

  if (dashboard?.trim()) {
    params.set(
      "dashboard",
      dashboard.trim()
    )
  }

  let response: Response
  const requestController =
    new AbortController()
  let timedOut = false
  const timeoutId = setTimeout(
    () => {
      timedOut = true
      requestController.abort()
    },
    apiRequestTimeoutMs
  )
  const abortRequest = () =>
    requestController.abort()

  if (signal) {
    if (signal.aborted) {
      requestController.abort()
    } else {
      signal.addEventListener(
        "abort",
        abortRequest,
        { once: true }
      )
    }
  }

  try {
    response =
      await fetch(
        `${API_URL}/public/dashboard/${cleanDatasetId}?${params.toString()}`,
        {
          cache: "no-store",
          signal: requestController.signal,
        }
      )

    if (response.status === 404) {
      return null
    }

    if (!response.ok) {
      await throwApiError(
        response,
        "Failed to load performance dashboard"
      )
    }

    return await response.json()
  } catch (error) {
    if (
      error instanceof DOMException &&
      error.name === "AbortError"
    ) {
      if (signal?.aborted && !timedOut) {
        throw error
      }

      throw new Error(
        "Public dashboard request timed out."
      )
    }

    if (error instanceof TypeError) {
      throw new Error(
        "The service is temporarily unavailable. Please try again shortly."
      )
    }

    throw error
  } finally {
    clearTimeout(timeoutId)

    signal?.removeEventListener(
      "abort",
      abortRequest
    )
  }

}

export async function getPublicDemoDashboard(
  datasetKey: string,
  dashboard?: string,
  signal?: AbortSignal
): Promise<PublicDemoDashboardResponse | null> {
  const { loadPublicDemoDashboard } = await import("@/features/demo/lib/demo-data")
  return loadPublicDemoDashboard(datasetKey, dashboard, signal)
}

function buildDashboardShareQuery(
  dashboard: string | undefined
) {
  const cleanDashboard =
    dashboard?.trim()

  if (!isDashboardKey(cleanDashboard)) {
    return ""
  }

  const params =
    new URLSearchParams({
      dashboard: cleanDashboard,
    })

  return `?${params.toString()}`
}

export async function getDatasetShareLink(
  datasetId: number,
  userId: string,
  workspaceId?: string,
  dashboard?: string
): Promise<DatasetShareLink> {
  const cleanDatasetId =
    cleanPositiveIntegerId(
      datasetId,
      "Dataset id"
    )

  const response =
    await apiFetch(
      `${API_URL}/datasets/${cleanDatasetId}/share${buildDashboardShareQuery(dashboard)}`,
      {
        cache: "no-store",
        method: "POST",
        headers: await workspaceHeaders(
          userId,
          workspaceId
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to create dashboard share link"
    )
  }

  return response.json()
}

export async function getDatasetShareStatus(
  datasetId: number,
  userId: string,
  workspaceId?: string,
  dashboard?: string
): Promise<DatasetShareStatus> {
  const cleanDatasetId =
    cleanPositiveIntegerId(
      datasetId,
      "Dataset id"
    )

  const response =
    await apiFetch(
      `${API_URL}/datasets/${cleanDatasetId}/share/status${buildDashboardShareQuery(dashboard)}`,
      {
        cache: "no-store",
        headers: await workspaceHeaders(
          userId,
          workspaceId
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to load dashboard sharing status"
    )
  }

  return response.json()
}

export async function stopDatasetSharing(
  datasetId: number,
  userId: string,
  workspaceId?: string,
  dashboard?: string
): Promise<DatasetShareResult> {
  const cleanDatasetId =
    cleanPositiveIntegerId(
      datasetId,
      "Dataset id"
    )

  const response =
    await apiFetch(
      `${API_URL}/datasets/${cleanDatasetId}/share${buildDashboardShareQuery(dashboard)}`,
      {
        cache: "no-store",
        method: "DELETE",
        headers: await workspaceHeaders(
          userId,
          workspaceId
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to stop sharing dashboard"
    )
  }

  return response.json()
}

export async function stopAllDatasetSharing(
  userId: string,
  workspaceId?: string
): Promise<StopAllDatasetSharingResult> {
  const response =
    await apiFetch(
      `${API_URL}/datasets/share/all`,
      {
        cache: "no-store",
        method: "DELETE",
        headers: await workspaceHeaders(
          userId,
          workspaceId
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to stop all dashboard sharing"
    )
  }

  return response.json()
}

export async function getAllDatasetSharingStatus(
  userId: string,
  workspaceId?: string
): Promise<AllDatasetSharingStatus> {
  const response =
    await apiFetch(
      `${API_URL}/datasets/share/status/all`,
      {
        cache: "no-store",
        headers: await workspaceHeaders(
          userId,
          workspaceId
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to load dashboard sharing status"
    )
  }

  return response.json()
}

export async function getDataset(
  id: number,
  userId: string,
  workspaceId?: string
): Promise<DatasetSummary> {
  const cleanDatasetId =
    cleanPositiveIntegerId(
      id,
      "Dataset id"
    )

  const response =
    await apiFetch(
      `${API_URL}/datasets/${cleanDatasetId}`,
      {
        headers: await workspaceHeaders(
          userId,
          workspaceId
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to load dataset"
    )
  }

  return response.json()
}

export async function deleteDataset(
  id: number,
  userId: string,
  workspaceId?: string
) {
  const cleanDatasetId =
    cleanPositiveIntegerId(
      id,
      "Dataset id"
    )

  const response =
    await apiFetch(
      `${API_URL}/datasets/${cleanDatasetId}`,
      {
        method: "DELETE",
        headers: await workspaceHeaders(
          userId,
          workspaceId
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to delete dataset"
    )
  }

  invalidateApiReadCache([
    `datasets:${getWorkspaceCacheIdentity(
      userId,
      workspaceId
    )}`,
    `dataset-metrics:${getWorkspaceCacheIdentity(
      userId,
      workspaceId
    )}:`,
    `dataset-details:${getWorkspaceCacheIdentity(
      userId,
      workspaceId
    )}:`,
    `dataset-preference:${getWorkspaceCacheIdentity(
      userId,
      workspaceId
    )}`,
  ])

  return response.json()
}

/* =========================
   Organization Profile API For Current User Workspace Setup
========================= */

export async function getMyOrganization(
  userId: string,
  workspaceId?: string
): Promise<OrganizationRecord | null> {
  const resolvedWorkspaceId = workspaceId?.trim() || getActiveWorkspaceId(userId)
  const cacheKey =
    `organization:${userId.trim()}:${resolvedWorkspaceId}`

  return getCachedRead(
    cacheKey,
    async () => {
      const response =
        await fetchOrganizationRequest(
          `${API_URL}/organizations/me`,
          {
            headers: await workspaceHeaders(userId, resolvedWorkspaceId),
          }
        )

      if (!response.ok) {
        await throwApiError(
          response,
          "Failed to load organization"
        )
      }

      return response.json()
    }
  )
}

export async function getActiveMaintenanceNotice(): Promise<MaintenanceNotice | null> {
  const response =
    await apiFetch(
      `${API_URL}/maintenance/active`,
      {
        cache: "no-store",
      },
      apiRequestTimeoutMs,
      false
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Maintenance notice is unavailable"
    )
  }

  return response.json()
}

export type AgencyClientInvitation = { id: string; agency_name: string }
export type ExistingClientInvitationResult = { existing_workspace_invitation: true; id: string; email_status: string; email_error?: string | null }
type AgencyInvitationResponse = { accepted: true; workspace_id: string; portal_origin?: string | null } | { declined: true }

async function clientAccountRequest<T>(path: string, userId: string, workspaceId: string, method = "GET", body?: unknown): Promise<T> {
  const response = await fetchOrganizationRequest(`${API_URL}/organizations/${path}`, {
    method, headers: await workspaceJsonHeaders(userId, workspaceId),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  if (!response.ok) await throwApiError(response, "Workspace account could not be updated")
  if (method !== "GET") invalidateApiReadCache([
    `organization-workspaces:${userId.trim()}`, `organization:${userId.trim()}`, "billing-access:",
  ])
  return response.json()
}

export const getAgencyClientInvitations = (userId: string, workspaceId: string) =>
  clientAccountRequest<AgencyClientInvitation[]>("agency-invitations", userId, workspaceId)

export const inviteExistingAgencyClient = (email: string, userId: string) =>
  clientAccountRequest<{ email_status: string; email_error?: string }>("agency-invitations", userId, userId, "POST", { email })

export const respondToAgencyClientInvitation = (id: string, accept: boolean, userId: string, workspaceId: string) =>
  clientAccountRequest<AgencyInvitationResponse>(`agency-invitations/${encodeURIComponent(id)}/${accept ? "accept" : "decline"}`, userId, workspaceId, "POST")

export const startIndependentWorkspaceTrial = (userId: string, workspaceId: string) =>
  clientAccountRequest<{ trial_days: number }>("independent-trial", userId, workspaceId, "POST")

export const unlinkOwnedWorkspaceAgency = (userId: string, workspaceId: string) =>
  clientAccountRequest<{ removed: boolean; workspace_id: string }>("leave-agency", userId, workspaceId, "POST")

export const updateAgencyOwnerAccess = (enabled: boolean, userId: string, workspaceId: string) =>
  clientAccountRequest<{ agency_owner_access_enabled: boolean }>("agency-owner-access", userId, workspaceId, "PATCH", { enabled })

export const deleteOwnedWorkspace = (confirmation: string, userId: string, workspaceId: string) =>
  clientAccountRequest("workspace", userId, workspaceId, "DELETE", { confirmation })

export async function createOrganization(
  payload: string | OrganizationCreatePayload,
  userId: string,
  userEmail?: string
): Promise<OrganizationRecord> {
  const cleanPayload =
    typeof payload === "string"
      ? {
          name: payload,
        }
      : payload

  const response =
    await fetchOrganizationRequest(
      `${API_URL}/organizations/`,
      {
        method: "POST",
        headers: await organizationOwnerJsonHeaders(
          userId,
          userEmail
        ),
        body: JSON.stringify(
          cleanPayload
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to create organization"
    )
  }

  invalidateApiReadCache([
    `organization:${userId.trim()}`,
    `organization-workspaces:${userId.trim()}`,
  ])

  return response.json()
}

export async function createClientWorkspace(
  payload: ClientWorkspaceCreatePayload,
  userId: string
): Promise<OrganizationWorkspaceRecord | ExistingClientInvitationResult> {
  const response =
    await fetchOrganizationRequest(
      `${API_URL}/organizations/client-workspaces`,
      {
        method: "POST",
        headers: await workspaceJsonHeaders(userId),
        body: JSON.stringify(payload),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to create client workspace"
    )
  }

  invalidateApiReadCache([
    `organization-workspaces:${userId.trim()}`,
  ])

  return response.json()
}

export async function updateClientWorkspaceStatus(
  organizationId: number,
  isPaused: boolean,
  userId: string
): Promise<OrganizationWorkspaceRecord> {
  const id = cleanPositiveIntegerId(organizationId, "Client workspace id")
  const response = await fetchOrganizationRequest(
    `${API_URL}/organizations/client-workspaces/${id}`,
    {
      method: "PATCH",
      headers: { ...await organizationOwnerHeaders(userId), "Content-Type": "application/json" },
      body: JSON.stringify({ is_paused: isPaused }),
    }
  )
  if (!response.ok) await throwApiError(response, "Unable to change client account status")
  invalidateApiReadCache([`organization-workspaces:${userId.trim()}`])
  return response.json()
}

export async function deleteClientWorkspace(
  organizationId: number,
  userId: string
) {
  const cleanOrganizationId = cleanPositiveIntegerId(
    organizationId,
    "Client workspace id"
  )
  const response = await fetchOrganizationRequest(
    `${API_URL}/organizations/client-workspaces/${cleanOrganizationId}`,
    {
      method: "DELETE",
      headers: await organizationOwnerHeaders(userId),
    }
  )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to delete client workspace"
    )
  }

  invalidateApiReadCache([
    `organization-workspaces:${userId.trim()}`,
  ])

  return response.json()
}

export async function saveRegionalSettings(userId: string, workspaceId: string,
  settings: { workspace_timezone: string; default_currency: string | null }) {
  const response = await fetchOrganizationRequest(`${API_URL}/organizations/regional-settings`, {
    method: "PUT", headers: await workspaceJsonHeaders(userId, workspaceId), body: JSON.stringify(settings),
  })
  if (!response.ok) await throwApiError(response, "Could not save regional settings.")
  invalidateApiReadCache([`organization-workspaces:${userId.trim()}`])
}

export async function updateMyOrganization(
  payload: string | OrganizationBrandingPayload,
  userId: string
): Promise<OrganizationRecord> {
  const cleanPayload =
    typeof payload === "string"
      ? {
          name: payload,
        }
      : payload

  const response =
    await fetchOrganizationRequest(
      `${API_URL}/organizations/me`,
      {
        method: "PATCH",
        headers: await workspaceJsonHeaders(userId),
        body: JSON.stringify(
          cleanPayload
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to update organization"
    )
  }

  invalidateApiReadCache([
    `organization:${userId.trim()}`,
    `organization-workspaces:${userId.trim()}`,
  ])

  return response.json()
}

export async function getOrganizationMembers(
  userId: string,
  workspaceId?: string
): Promise<OrganizationMemberRecord[]> {
  const response =
    await fetchOrganizationRequest(
      `${API_URL}/organizations/members`,
      {
        headers: await workspaceHeaders(
          userId,
          workspaceId
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to load organization members"
    )
  }

  return response.json()
}

export async function getAgencyClientRoster(userId: string, workspaceId: string): Promise<AgencyClientRoster[]> {
  const response = await fetchOrganizationRequest(`${API_URL}/organizations/client-roster`, {
    headers: await workspaceHeaders(userId, workspaceId),
    cache: "no-store",
  })
  if (!response.ok) await throwApiError(response, "Unable to load client owners and users")
  return response.json()
}

export async function getOrganizationWorkspaces(
  userId: string,
  userEmail?: string,
  options?: {
    includeManagedClientWorkspaces?: boolean
    includePortalOrigins?: boolean
    forceRefresh?: boolean
  }
): Promise<OrganizationWorkspaceRecord[]> {
  const includeManagedClientWorkspaces =
    options?.includeManagedClientWorkspaces === true
  const includePortalOrigins = options?.includePortalOrigins === true
  const query = [
    includeManagedClientWorkspaces && "include_managed_client_workspaces=true",
    includePortalOrigins && "include_portal_origins=true",
  ].filter(Boolean).join("&")
  const cacheKey =
    `organization-workspaces:${userId.trim()}:${userEmail?.trim() || ""}:${includeManagedClientWorkspaces}${includePortalOrigins ? ":portal-origins" : ""}`
  if (options?.forceRefresh) {
    // A fresh read must not broadcast another access change to its own listeners.
    apiReadCache.invalidate([cacheKey])
  }

  return getCachedRead(
    cacheKey,
    async () => {
      const response =
        await fetchOrganizationRequest(
          `${API_URL}/organizations/workspaces${query ? `?${query}` : ""}`,
          {
            headers: await organizationOwnerHeaders(
              userId,
              userEmail
            ),
          }
        )

      if (!response.ok) {
        await throwApiError(
          response,
          "Failed to load organization workspaces"
        )
      }

      return response.json()
    }
  )
}

export async function getOrganizationInvites(
  userId: string,
  workspaceId?: string
): Promise<OrganizationInviteRecord[]> {
  const response =
    await fetchOrganizationRequest(
      `${API_URL}/organizations/invites`,
      {
        headers: await workspaceHeaders(
          userId,
          workspaceId
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to load organization invites"
    )
  }

  return response.json()
}

export async function addOrganizationInvite(
  payload: OrganizationInviteCreatePayload,
  userId: string,
  workspaceId?: string
): Promise<OrganizationInviteRecord> {
  const response =
    await fetchOrganizationRequest(
      `${API_URL}/organizations/invites`,
      {
        method: "POST",
        headers: await workspaceJsonHeaders(
          userId,
          workspaceId
        ),
        body: JSON.stringify(
          payload
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to add organization invite"
    )
  }

  return response.json()
}

export async function sendOrganizationInvite(
  inviteId: number,
  userId: string,
  workspaceId?: string
): Promise<OrganizationInviteRecord> {
  const id = cleanPositiveIntegerId(inviteId, "Invitation id")
  const response = await fetchOrganizationRequest(`${API_URL}/organizations/invites/${id}/send`, {
    method: "POST",
    headers: await workspaceJsonHeaders(userId, workspaceId),
  })
  if (!response.ok) await throwApiError(response, "Invitation email could not be sent")
  return response.json()
}

export async function removeOrganizationInvite(
  inviteId: number,
  userId: string,
  workspaceId?: string
) {
  const response =
    await fetchOrganizationRequest(
      `${API_URL}/organizations/invites/${inviteId}`,
      {
        method: "DELETE",
        headers: await workspaceHeaders(
          userId,
          workspaceId
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to remove organization invite"
    )
  }

  return response.json()
}

export async function updateOrganizationMemberRole(
  memberId: number,
  role: string,
  userId: string,
  workspaceId?: string
): Promise<OrganizationMemberRecord> {
  const response =
    await fetchOrganizationRequest(
      `${API_URL}/organizations/members/${memberId}`,
      {
        method: "PATCH",
        headers: await workspaceJsonHeaders(
          userId,
          workspaceId
        ),
        body: JSON.stringify({
          role,
        }),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to update organization member"
    )
  }

  invalidateApiReadCache([
    `organization-workspaces:${userId.trim()}`,
  ])

  return response.json()
}

export async function removeOrganizationMember(
  memberId: number,
  userId: string,
  workspaceId?: string
) {
  const response =
    await fetchOrganizationRequest(
      `${API_URL}/organizations/members/${memberId}`,
      {
        method: "DELETE",
        headers: await workspaceHeaders(
          userId,
          workspaceId
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to remove organization member"
    )
  }

  invalidateApiReadCache([
    `organization-workspaces:${userId.trim()}`,
  ])

  return response.json()
}

/* =========================
   Forecast API For Dataset Metric Predictions
========================= */

export async function getDatasetDimensions(
  datasetId: number, userId: string, workspaceId?: string,
  options: { column?: string; search?: string; offset?: number; signal?: AbortSignal; groupMetric?: string; pairedDataset?: { id: number; column: string } } = {},
): Promise<DimensionOptions> {
  const identity = cleanPositiveIntegerId(datasetId, "Dataset id")
  const query = new URLSearchParams()
  if (options.column) query.set("column", options.column)
  if (options.search) query.set("search", options.search)
  if (options.offset) query.set("offset", String(options.offset))
  if (options.groupMetric !== undefined) query.set("group_metric", options.groupMetric)
  if (options.pairedDataset) {
    query.set("paired_dataset_id", String(cleanPositiveIntegerId(options.pairedDataset.id, "Paired dataset id")))
    query.set("paired_column", options.pairedDataset.column)
  }
  const response = await apiFetch(`${API_URL}/datasets/${identity}/dimensions?${query}`, {
    signal: options.signal, headers: await workspaceHeaders(userId, workspaceId),
  })
  if (!response.ok) await throwApiError(response, "Dimension values could not be loaded")
  return response.json()
}

export async function getDashboardGroupSeries(
  datasetId: number, userId: string, workspaceId: string | undefined,
  query: DashboardGroupQuery, signal?: AbortSignal,
): Promise<DashboardGroupResult> {
  const identity = cleanPositiveIntegerId(datasetId, "Dataset id")
  const response = await apiFetch(`${API_URL}/datasets/${identity}/dashboard-groups`, {
    method: "POST", signal, body: JSON.stringify(query),
    headers: { ...await workspaceHeaders(userId, workspaceId), "Content-Type": "application/json" },
  }, datasetDetailsRequestTimeoutMs, false)
  if (!response.ok) await throwApiError(response, "The group comparison could not be loaded.")
  return response.json()
}

export async function getForecast(
  datasetId: number,
  userId: string,
  metric?: string,
  workspaceId?: string,
  options?: ForecastQueryOptions
): Promise<ForecastResponse> {
  const cleanDatasetId =
    cleanPositiveIntegerId(
      datasetId,
      "Dataset id"
    )
  const cleanMetric =
    metric?.trim() || ""
  const queryParams = new URLSearchParams()

  if (cleanMetric) {
    queryParams.set("metric", cleanMetric)
  }

  if (options?.dateColumn) {
    queryParams.set("date_column", options.dateColumn)
  }

  if (options?.startDate) {
    queryParams.set("start_date", options.startDate)
  }

  if (options?.periodFilter) {
    queryParams.set("period_filter", options.periodFilter)
  }

  if (options?.aggregation) {
    queryParams.set("aggregation", options.aggregation)
  }

  if (options?.aggregationType) {
    queryParams.set(
      "aggregation_type",
      options.aggregationType
    )
  }

  queryParams.set("seasonal_business", String(options?.seasonalBusiness ?? false))
  if (options?.includeSaveToken) queryParams.set("include_save_token", "true")
  const query = queryParams.toString()
  const forecastQuery = query ? `?${query}` : ""
  const dimensionBody = options?.dimensionFilter ? JSON.stringify(options.dimensionFilter) : ""
  const cacheKey =
    `forecast:${getWorkspaceCacheIdentity(
      userId,
      workspaceId
    )}:${cleanDatasetId}:${query}:${dimensionBody}`

  return getCachedRead(
    cacheKey,
    async () => {
      const response =
        await apiFetch(
          `${API_URL}/forecasting/${cleanDatasetId}${forecastQuery}`,
          {
            method: dimensionBody ? "POST" : "GET",
            headers: { ...await workspaceHeaders(userId, workspaceId), ...(dimensionBody ? { "Content-Type": "application/json" } : {}) },
            ...(dimensionBody ? { body: dimensionBody } : {}),
          }
        )

      if (!response.ok) {
        await throwApiError(
          response,
          "Failed to load forecast"
        )
      }

      const result: ForecastResponse = await response.json()
      if (options?.dateColumn && result.forecast.date_column !== options.dateColumn) {
        throw new ApiError("The selected date column could not be applied. Please try again shortly.", 503)
      }
      if (options?.dimensionFilter && (result.dimension_filter?.column !== options.dimensionFilter.column
        || JSON.stringify(result.dimension_filter?.values) !== JSON.stringify(options.dimensionFilter.values))) {
        throw new ApiError("The selected dimension filter could not be applied. Please try again shortly.", 503)
      }
      if (options?.seasonalBusiness && !result.forecast.seasonality?.requested) {
        throw new ApiError("Seasonal forecasting is temporarily unavailable. Please try again shortly.", 503)
      }
      return result
    }
  )
}

/* =========================
   Dataset Preference API For Selected Dataset Metrics And Dashboard State
========================= */

export async function getDashboardPreference(
  userId: string,
  workspaceId?: string
): Promise<SelectedDashboardPreference> {
  const cacheKey =
    `dashboard-preference:${getWorkspaceCacheIdentity(
      userId,
      workspaceId
    )}`

  return getCachedRead(
    cacheKey,
    async () => {
      let response: Response

      try {
        response =
          await apiFetch(
            `${API_URL}/organizations/preferences/dashboard`,
            {
              headers: await workspaceHeaders(
                userId,
                workspaceId
              ),
            },
            preferenceRequestTimeoutMs
          )
      } catch (error) {
        rethrowApiFetchError(
          error,
          "Dashboard preference service is unavailable."
        )
      }

      if (!response.ok) {
        await throwApiError(
          response,
          "Failed to load dashboard preference"
        )
      }

      return getSafeDashboardPreference(
        await response.json()
      )
    }
  )
}

export async function updateDashboardPreference(
  selectedDashboard: string,
  userId: string,
  workspaceId?: string
): Promise<SelectedDashboardPreference> {
  const safeSelectedDashboard =
    isDashboardKey(selectedDashboard)
      ? selectedDashboard
      : defaultDashboardKey
  let response: Response

  try {
    response =
      await apiFetch(
        `${API_URL}/organizations/preferences/dashboard`,
        {
          method: "PATCH",
          headers: await workspaceJsonHeaders(
            userId,
            workspaceId
          ),
          body: JSON.stringify({
            selected_dashboard: safeSelectedDashboard,
          }),
        },
        preferenceRequestTimeoutMs
      )
  } catch (error) {
    rethrowApiFetchError(
      error,
      "Dashboard preference service is unavailable."
    )
  }

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to update dashboard preference"
    )
  }

  const preference =
    getSafeDashboardPreference(
      await response.json()
    )

  invalidateApiReadCache([
    `dashboard-preference:${getWorkspaceCacheIdentity(
      userId,
      workspaceId
    )}`,
  ])

  return preference
}

export async function getDatasetPreference(
  userId: string,
  workspaceId?: string
): Promise<DatasetPreferenceResponse> {
  const cacheKey =
    `dataset-preference:${getWorkspaceCacheIdentity(
      userId,
      workspaceId
    )}`

  return getCachedRead(
    cacheKey,
    async () => {
      let response: Response

      try {
        response =
          await apiFetch(
            `${API_URL}/organizations/preferences/dataset`,
            {
              headers: await workspaceHeaders(
                userId,
                workspaceId
              ),
            },
            preferenceRequestTimeoutMs
          )
      } catch (error) {
        rethrowApiFetchError(
          error,
          "Dataset preference service is unavailable."
        )
      }

      if (!response.ok) {
        await throwApiError(
          response,
          "Failed to load dataset preference"
        )
      }

      return response.json()
    }
  )
}

export async function updateDatasetPreference(
  datasetId: number,
  userId: string,
  selectedMetric?: string,
  metricTargets?: Record<string, Record<string, number>>,
  dashboardPreferences?: Record<string, DashboardPreferencePayload>,
  workspaceId?: string,
  dashboardDatasetIds?: Record<string, number>,
  dashboardViews?: Record<
    string,
    Record<string, DashboardPreferencePayload>
  >
): Promise<DatasetPreferenceResponse> {
  const cleanDatasetId =
    cleanPositiveIntegerId(
      datasetId,
      "Dataset id"
    )

  const body: {
    dataset_id: number
    selected_metric?: string | null
    metric_targets?: Record<string, Record<string, number>>
    dashboard_preferences?: Record<string, DashboardPreferencePayload>
    dashboard_dataset_ids?: Record<string, number>
    dashboard_views?: Record<
      string,
      Record<string, DashboardPreferencePayload>
    >
  } = {
    dataset_id: cleanDatasetId,
  }

  if (selectedMetric !== undefined) {
    body.selected_metric =
      selectedMetric.trim() || null
  }

  if (metricTargets !== undefined) {
    body.metric_targets =
      cleanMetricTargets(metricTargets)
  }

  if (dashboardPreferences !== undefined) {
    body.dashboard_preferences =
      cleanDashboardPreferences(
        dashboardPreferences
      )
  }

  if (dashboardDatasetIds !== undefined) {
    body.dashboard_dataset_ids =
      dashboardDatasetIds
  }

  if (dashboardViews !== undefined) {
    body.dashboard_views = dashboardViews
  }

  const cacheKey =
    `dataset-preference:${getWorkspaceCacheIdentity(
      userId,
      workspaceId
    )}`

  return enqueueDatasetPreferenceWrite(
    cacheKey,
    async () => {
      const response =
        await apiFetch(
          `${API_URL}/organizations/preferences/dataset`,
          {
            method: "POST",
            headers: await workspaceJsonHeaders(
              userId,
              workspaceId
            ),
            body: JSON.stringify(body),
          },
          preferenceRequestTimeoutMs
        )

      if (!response.ok) {
        await throwApiError(
          response,
          "Failed to update dataset preference"
        )
      }

      invalidateApiReadCache([cacheKey])

      return response.json()
    }
  )
}

/* =========================
   Decision List API For Workspace Portfolio Filtering And Pagination
========================= */

export async function getDecisions(
  userId: string,
  workspaceId?: string,
  options?: DecisionListOptions
): Promise<DecisionRecord[]> {
  const response =
    await apiFetch(
      `${API_URL}/decisions/${buildDecisionListQuery(
        options
      )}`,
      {
        headers: await decisionHeaders(
          userId,
          workspaceId
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to load decisions"
    )
  }

  return response.json()
}

export async function exportDecisions(
  userId: string,
  workspaceId: string | undefined,
  format: "csv" | "json",
  options?: DecisionListOptions
): Promise<Blob> {
  const listQuery = buildDecisionListQuery(options)
  const separator = listQuery ? "&" : "?"
  const response =
    await apiFetch(
      `${API_URL}/decisions/export${listQuery}${separator}format=${format}`,
      {
        headers: await decisionHeaders(
          userId,
          workspaceId
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to export decisions"
    )
  }

  return response.blob()
}

/* =========================
   Decision Portfolio Summary API For Metrics And Filter Counts
========================= */

export async function getDecisionSummary(
  userId: string,
  workspaceId?: string,
  datasetId?: number,
  mine = false
): Promise<DecisionSummary> {
  const cleanDatasetId =
    datasetId === undefined
      ? undefined
      : cleanPositiveIntegerId(
          datasetId,
          "Dataset id"
        )
  const params = new URLSearchParams()
  if (cleanDatasetId) {
    params.set(
      "dataset_id",
      String(cleanDatasetId)
    )
  }
  if (mine) {
    params.set(
      "mine",
      "true"
    )
  }
  const queryString = params.toString()
  const query = queryString
    ? `?${queryString}`
    : ""
  const response =
    await apiFetch(
      `${API_URL}/decisions/summary${query}`,
      {
        headers: await decisionHeaders(
          userId,
          workspaceId
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to load decision summary"
    )
  }

  return response.json()
}

/* =========================
   Workspace Decision Activity Feed API For Recent Portfolio Changes
========================= */

export async function getDecisionActivityFeed(
  userId: string,
  workspaceId?: string,
  limit = 20,
  offset = 0
): Promise<DecisionActivityFeedItem[]> {
  const cleanLimit =
    cleanPaginationLimit(limit, 20)
  const cleanOffset =
    cleanPaginationOffset(offset)
  const params =
    new URLSearchParams({
      limit: String(cleanLimit),
      offset: String(cleanOffset),
    })

  const response =
    await apiFetch(
      `${API_URL}/decisions/activities?${params.toString()}`,
      {
        headers: await decisionHeaders(
          userId,
          workspaceId
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to load decision activity feed"
    )
  }

  return response.json()
}

/* =========================
   Decision Create And Basic Status Update API
========================= */

export async function createDecision(
  payload: DecisionCreatePayload,
  userId: string,
  workspaceId?: string,
  idempotencyKey?: string
): Promise<DecisionRecord> {
  const cleanPayload = {
    ...payload,
    dataset_id:
      cleanPositiveIntegerId(
        payload.dataset_id,
        "Dataset id"
      ),
  }

  const response =
    await apiFetch(
      `${API_URL}/decisions/`,
      {
        method: "POST",

        headers: {
          ...await decisionHeaders(userId, workspaceId),
          ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
        },

        body: JSON.stringify(
          cleanPayload
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to create decision"
    )
  }

  return response.json()
}

export async function getDecisionTemplates(
  userId: string,
  workspaceId?: string
): Promise<DecisionTemplate[]> {
  const response =
    await apiFetch(
      `${API_URL}/decisions/templates`,
      {
        headers: await decisionHeaders(
          userId,
          workspaceId
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to load decision templates"
    )
  }

  return response.json()
}

/* =========================
   Decision Detail Consolidated Edit API For Overview And Details Cards
========================= */

export async function updateDecisionOverview(
  decisionId: number,
  payload: DecisionOverviewPayload,
  userId: string,
  workspaceId?: string
): Promise<DecisionRecord> {
  const cleanDecisionId =
    cleanPositiveIntegerId(
      decisionId,
      "Decision id"
    )

  const response =
    await apiFetch(
      `${API_URL}/decisions/${cleanDecisionId}/overview`,
      {
        method: "PATCH",

        headers: await decisionHeaders(
          userId,
          workspaceId
        ),

        body: JSON.stringify(
          payload
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to update decision overview"
    )
  }

  return response.json()
}

export async function updateDecisionDetails(
  decisionId: number,
  payload: DecisionDetailsPayload,
  userId: string,
  workspaceId?: string
): Promise<DecisionRecord> {
  const cleanDecisionId =
    cleanPositiveIntegerId(
      decisionId,
      "Decision id"
    )

  const response =
    await apiFetch(
      `${API_URL}/decisions/${cleanDecisionId}/details`,
      {
        method: "PATCH",

        headers: await decisionHeaders(
          userId,
          workspaceId
        ),

        body: JSON.stringify(
          payload
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to update decision details"
    )
  }

  return response.json()
}

/* =========================
   Decision Detail Timeline API For One Decision
========================= */

export async function getDecisionActivities(
  decisionId: number,
  userId: string,
  workspaceId?: string,
  limit = 20,
  offset = 0
): Promise<DecisionActivity[]> {
  const cleanDecisionId =
    cleanPositiveIntegerId(
      decisionId,
      "Decision id"
    )
  const cleanLimit =
    cleanPaginationLimit(limit, 20)
  const cleanOffset =
    cleanPaginationOffset(offset)
  const params =
    new URLSearchParams({
      limit: String(cleanLimit),
      offset: String(cleanOffset),
    })

  const response =
    await apiFetch(
      `${API_URL}/decisions/${cleanDecisionId}/activities?${params.toString()}`,
      {
        headers: await decisionHeaders(
          userId,
          workspaceId
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to load decision activities"
    )
  }

  return response.json()
}

/* =========================
   Decision Lifecycle API For Archive And Restore Actions
========================= */

export async function archiveDecision(
  decisionId: number,
  userId: string,
  workspaceId?: string
): Promise<DecisionRecord> {
  const cleanDecisionId =
    cleanPositiveIntegerId(
      decisionId,
      "Decision id"
    )

  const response =
    await apiFetch(
      `${API_URL}/decisions/${cleanDecisionId}/archive`,
      {
        method: "PATCH",
        headers: await decisionHeaders(
          userId,
          workspaceId
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to archive decision"
    )
  }

  return response.json()
}

export async function restoreDecision(
  decisionId: number,
  userId: string,
  workspaceId?: string
): Promise<DecisionRecord> {
  const cleanDecisionId =
    cleanPositiveIntegerId(
      decisionId,
      "Decision id"
    )

  const response =
    await apiFetch(
      `${API_URL}/decisions/${cleanDecisionId}/restore`,
      {
        method: "PATCH",
        headers: await decisionHeaders(
          userId,
          workspaceId
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to restore decision"
    )
  }

  return response.json()
}

export async function deleteDecision(
  decisionId: number,
  userId: string,
  workspaceId?: string
): Promise<void> {
  const cleanDecisionId =
    cleanPositiveIntegerId(
      decisionId,
      "Decision id"
    )

  const response =
    await apiFetch(
      `${API_URL}/decisions/${cleanDecisionId}`,
      {
        method: "DELETE",
        headers: await decisionHeaders(
          userId,
          workspaceId
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to delete decision"
    )
  }
}

/* =========================
   Decision Detail Read API For One Decision
========================= */

export async function getDecision(
  decisionId: number,
  userId: string,
  workspaceId?: string
): Promise<DecisionRecord> {
  const cleanDecisionId =
    cleanPositiveIntegerId(
      decisionId,
      "Decision id"
    )

  const response =
    await apiFetch(
      `${API_URL}/decisions/${cleanDecisionId}`,
      {
        headers: await decisionHeaders(
          userId,
          workspaceId
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to load decision"
    )
  }

  return response.json()
}

export async function getDecisionLifecycleAccess(
  decisionId: number,
  userId: string,
  workspaceId?: string
): Promise<DecisionLifecycleAccess> {
  const cleanDecisionId =
    cleanPositiveIntegerId(
      decisionId,
      "Decision id"
    )

  const response =
    await apiFetch(
      `${API_URL}/decisions/${cleanDecisionId}/lifecycle-access`,
      {
        headers: await decisionHeaders(
          userId,
          workspaceId
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to load decision ownership"
    )
  }

  return response.json()
}

export async function getDecisionOutcomeAnalysis(
  decisionId: number,
  userId: string,
  workspaceId?: string,
  metricColumn?: string | null
): Promise<DecisionOutcomeAnalysisResponse> {
  const cleanDecisionId =
    cleanPositiveIntegerId(
      decisionId,
      "Decision id"
    )

  const query = new URLSearchParams()
  if (metricColumn !== undefined && metricColumn !== null) {
    query.set("metric_column", metricColumn)
  }
  const queryString = query.toString()

  const response =
    await apiFetch(
      `${API_URL}/decisions/${cleanDecisionId}/outcome-analysis${
        queryString ? `?${queryString}` : ""
      }`,
      {
        headers: await decisionHeaders(
          userId,
          workspaceId
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to generate decision outcome analysis"
    )
  }

  return response.json()
}

/* =========================
   Decision Detail Notes Outcome And Learning Edit API
========================= */

export async function updateDecisionNotes(
  decisionId: number,
  notes: string | null,
  userId: string,
  workspaceId?: string
): Promise<DecisionRecord> {
  const cleanDecisionId =
    cleanPositiveIntegerId(
      decisionId,
      "Decision id"
    )

  const response =
    await apiFetch(
      `${API_URL}/decisions/${cleanDecisionId}/notes`,
      {
        method: "PATCH",
        headers: await decisionHeaders(
          userId,
          workspaceId
        ),

        body: JSON.stringify({
          notes,
        }),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to update notes"
    )
  }

  return response.json()
}

export async function updateDecisionOutcome(
  decisionId: number,
  payload: DecisionOutcomePayload,
  userId: string,
  workspaceId?: string
): Promise<DecisionRecord> {
  const cleanDecisionId =
    cleanPositiveIntegerId(
      decisionId,
      "Decision id"
    )

  const response =
    await apiFetch(
      `${API_URL}/decisions/${cleanDecisionId}/outcome`,
      {
        method: "PATCH",

        headers: await decisionHeaders(
          userId,
          workspaceId
        ),

        body: JSON.stringify(
          payload
        ),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to update outcome"
    )
  }

  return response.json()
}

export async function updateDecisionAssignee(
  decisionId: number,
  payload: DecisionAssigneePayload,
  userId: string,
  workspaceId?: string
): Promise<DecisionRecord> {
  const cleanDecisionId = cleanPositiveIntegerId(decisionId, "Decision id")
  const response = await apiFetch(
    `${API_URL}/decisions/${cleanDecisionId}/assignee`,
    {
      method: "PATCH",
      headers: {
        ...(await decisionHeaders(userId, workspaceId)),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    }
  )
  if (!response.ok) {
    await throwApiError(response, "Failed to update decision owner")
  }
  return response.json()
}

export async function measureDecisionOutcome(
  decisionId: number,
  userId: string,
  workspaceId?: string
): Promise<DecisionRecord> {
  const cleanDecisionId = cleanPositiveIntegerId(decisionId, "Decision id")
  const response = await apiFetch(
    `${API_URL}/decisions/${cleanDecisionId}/outcome/measure`,
    {
      method: "POST",
      headers: await decisionHeaders(userId, workspaceId),
    }
  )
  if (!response.ok) {
    await throwApiError(response, "Failed to measure decision outcome")
  }
  return response.json()
}

export async function updateDecisionLearning(
  decisionId: number,
  lessonsLearned: string | null,
  userId: string,
  workspaceId?: string
): Promise<DecisionRecord> {
  const cleanDecisionId =
    cleanPositiveIntegerId(
      decisionId,
      "Decision id"
    )

  const response =
    await apiFetch(
      `${API_URL}/decisions/${cleanDecisionId}/learning`,
      {
        method: "PATCH",

        headers: await decisionHeaders(
          userId,
          workspaceId
        ),

        body: JSON.stringify({
          lessons_learned:
            lessonsLearned,
        }),
      }
    )

  if (!response.ok) {
    await throwApiError(
      response,
      "Failed to update learning"
    )
  }

  return response.json()
}

/* =========================
   Support Requests
========================= */

export async function askProductGuidance(
  question: string,
  history: GuidanceTurn[],
  userId: string,
  workspaceId: string,
  signal: AbortSignal,
): Promise<GuidanceResponse> {
  const response = await apiFetch(`${API_URL}/support/chat`, {
    method: "POST",
    headers: await workspaceJsonHeaders(userId, workspaceId),
    body: JSON.stringify({ question, history, use_ai_reasoning: true }),
    signal,
    cache: "no-store",
  }, 25000, false)
  if (!response.ok) await throwApiError(response, "Product guidance is unavailable. Please try again or contact support.")
  return response.json()
}

export async function submitSupportRequest(
  payload: SupportRequestPayload,
  userId: string,
  workspaceId?: string,
  userEmail?: string
): Promise<SupportRequestResponse> {
  const response = await apiFetch(
    `${API_URL}/support/requests`,
    {
      method: "POST",
      headers: await workspaceJsonHeaders(
        userId,
        workspaceId,
        userEmail
      ),
      body: JSON.stringify(payload),
    }
  )

  if (!response.ok) {
    await throwApiError(
      response,
      "Unable to send support request."
    )
  }

  return response.json()
}
