import type { DimensionFilter } from "@/lib/api"

export type RecordGrain = "daily" | "weekly"
export type Selection = { dataset_id: number; metric_key: string; date_column: string; dimension_filter?: DimensionFilter; data_grain: RecordGrain }
export type SpendingOption = Selection & { name: string; minimum?: number | null; maximum?: number | null }
export type BudgetDateWindow = { first_monday: string; last_monday: string; timezone: string }
export type BudgetDefinition = { name: string; mode?: "fixed_split" | "extra_spending"; contribution_margin_pct?: number | null; outcome: Selection; outcome_goal?: number | null; options: SpendingOption[]; controls: Selection[]; budget?: number | null; currency: string; start_date: string; weeks: number; comparable_spend_confirmed: boolean; business_context_confirmed: boolean }
export type SpendingTest = { name: string; increase_pct?: number; meets_goal?: boolean; first_goal_hit?: boolean; current: number; extra: number; suggested: number; suggested_result: number | null; additional_result: number | null; lower: number | null; upper: number | null; contribution_after_cost: number | null; reason: string | null }
export type SpendingPart = { amount: number; percent: number; lower?: number; upper?: number }
export type SpendingProjection = { total: number; unallocated: SpendingPart; allocated?: SpendingPart
  expenses: (SpendingPart & { name: string; spend: number; reference_spend?: number })[] }
export type SpendingResultBreakdown = { status: "unavailable"; reason: string } | {
  status: "ready"; basis: "modeled_components" | "zero_spend" | "observed_low_spend"; weeks: number; usual: SpendingProjection
  suggested?: SpendingProjection; additional_result?: number
  timing?: { name: string; lag: number; decay: number; adjusted_correlation: number }[]
  scenario_projections?: { name: string; increase_pct?: number | null; projection: SpendingProjection }[]
}
export type BudgetResult = { status: "ready" | "needs_evidence"; checks: string[]; limitations: string[]; definition: BudgetDefinition; generated_at: string; engine_version: string;
  goal_status?: "already_met" | "reached" | "not_reached" | "unsupported";
  plan_id?: string; decision_id?: number; scenarios?: SpendingTest[]; recommended_option?: string; recommended_increase_pct?: number; usual_result?: number; history: { start: string; end: string; weeks: number } | null;
  outcome: { label: string; dataset_label: string; currency: string | null } | null;
  result_breakdown?: SpendingResultBreakdown;
  allocations: { name: string; current: number; suggested: number; minimum: number; maximum: number; recent_spend?: number; reason?: string }[];
  estimate: { usual_result?: number; suggested_result?: number; additional_result: number; lower: number; upper: number } | null }
export const recordGrains = [
  { value: "daily", label: "Daily totals" },
  { value: "weekly", label: "Complete weekly totals (Monday dates)" },
] as const

export function isModeledScenario(row: SpendingTest): row is SpendingTest & Record<"suggested_result" | "additional_result" | "lower" | "upper", number> {
  return row.suggested_result != null && row.additional_result != null && row.lower != null && row.upper != null
}

export function recommendedScenario(result: BudgetResult) {
  if (result.status !== "ready") return undefined
  return result.scenarios?.filter(isModeledScenario).find(row => !row.reason && row.name === result.recommended_option
    && row.increase_pct === result.recommended_increase_pct)
}

export function scenarioProjection(result: BudgetResult, scenario: Pick<SpendingTest, "name" | "increase_pct">) {
  const breakdown = result.result_breakdown
  if (breakdown?.status !== "ready") return undefined
  return breakdown.scenario_projections?.find(row => row.name === scenario.name
    && (row.increase_pct ?? null) === (scenario.increase_pct ?? null))?.projection
}

export const blankSelection = (data_grain: RecordGrain = "daily"): Selection => ({ dataset_id: 0, metric_key: "", date_column: "", data_grain })
export function newBudgetDefinition(startDate = "", currency = ""): BudgetDefinition {
  return { name: "Budget plan", outcome: blankSelection(), options: [1, 2].map(index => ({ ...blankSelection(), name: `Option ${index}` })), controls: [], budget: 0, currency, start_date: startDate, weeks: 4, comparable_spend_confirmed: false, business_context_confirmed: false }
}

export function sharedBudgetRecordGrain(definition: BudgetDefinition): RecordGrain | null {
  const grain = definition.outcome.data_grain ?? "daily"
  return [...definition.options, ...definition.controls].every(source => (source.data_grain ?? "daily") === grain) ? grain : null
}

export function withBudgetRecordGrain(definition: BudgetDefinition, data_grain: RecordGrain): BudgetDefinition {
  const setGrain = <T extends Selection>(source: T): T => ({ ...source, data_grain })
  return { ...definition, outcome: setGrain(definition.outcome), options: definition.options.map(setGrain), controls: definition.controls.map(setGrain) }
}

export function budgetStartDateIssue(value: string, window?: BudgetDateWindow): string {
  const start = new Date(`${value}T00:00:00Z`)
  if (!value || !Number.isFinite(start.getTime()) || start.toISOString().slice(0, 10) !== value || start.getUTCDay() !== 1) return "Choose a Monday for the plan to start."
  if (window && (value < window.first_monday || value > window.last_monday)) {
    return `Choose a Monday from ${window.first_monday} through ${window.last_monday} (${window.timezone}).`
  }
  return ""
}

export function budgetSetupIssue(definition: BudgetDefinition, window?: BudgetDateWindow): string {
  // Older saved plans can have mixed formats. Keep their results viewable,
  // but require a shared format before calculating a new preview.
  if (sharedBudgetRecordGrain(definition) === null) return "Choose one record format for all sources before previewing."
  const extra = definition.mode === "extra_spending"
  if (definition.contribution_margin_pct != null && (!Number.isFinite(definition.contribution_margin_pct) || definition.contribution_margin_pct < 0 || definition.contribution_margin_pct > 100)) return "Enter a contribution margin from 0 to 100%."
  if (definition.outcome_goal != null && (!Number.isFinite(definition.outcome_goal) || definition.outcome_goal <= 0 || definition.outcome_goal > 1e12)) return "Enter a positive result goal up to 1 trillion, or leave it blank."
  if (!definition.name.trim()) return "Name this budget plan."
  if (!extra) {
    const total = definition.budget ?? 0
    if (!Number.isFinite(total) || total <= 0 || total > 1e12) return "Enter a total budget greater than zero, up to 1 trillion."
    if (Math.abs(Math.round(total * 100) / 100 - total) > 1e-6) return "Use no more than two decimal places for the budget."
  }
  if (!/^[A-Z]{3}$/.test(definition.currency)) return "Choose the currency used by all spending options."
  const dateIssue = budgetStartDateIssue(definition.start_date, window)
  if (dateIssue) return dateIssue
  if (!Number.isInteger(definition.weeks) || definition.weeks < 1 || definition.weeks > 13) return "Choose between 1 and 13 whole planning weeks."
  const selectionIssue = (item: Selection, label: string) => !item.dataset_id ? `Choose a dataset for ${label}.`
    : !item.metric_key ? `Choose a metric for ${label}.` : !item.date_column ? `Choose a date column for ${label}.`
    : item.dimension_filter && !item.dimension_filter.values.length ? `Choose at least one dimension value for ${label}.` : ""
  const outcomeIssue = selectionIssue(definition.outcome, "the result to improve")
  if (outcomeIssue) return outcomeIssue
  if (definition.options.length < (extra ? 1 : 2) || definition.options.length > 6) return extra ? "Include between 1 and 6 expenses." : "Include between 2 and 6 spending options."
  const names = new Set<string>()
  for (const [index, option] of definition.options.entries()) {
    const label = option.name.trim() || `spending option ${index + 1}`
    if (!option.name.trim()) return `Name spending option ${index + 1}.`
    if (names.has(label.toLowerCase())) return "Give each spending option a different name."
    names.add(label.toLowerCase())
    const issue = selectionIssue(option, label)
    if (issue) return issue
    if ([option.minimum, option.maximum].some(value => value != null && (!Number.isFinite(value) || value < 0 || value > 1e12))) return `Use a spending limit between zero and 1 trillion for ${label}.`
    if ((option.minimum ?? 0) > (option.maximum ?? Infinity)) return `Keep the minimum below the maximum for ${label}.`
    if (option.dataset_id === definition.outcome.dataset_id && option.metric_key === definition.outcome.metric_key) return "Choose a result metric different from your spending metrics."
    for (const other of definition.options.slice(0, index)) {
      if (option.dataset_id !== other.dataset_id || option.metric_key !== other.metric_key) continue
      const left = option.dimension_filter, right = other.dimension_filter
      if (option.date_column !== other.date_column || !left || !right || left.column !== right.column || left.values.some(value => right.values.includes(value))) return "Separate spending options using different values of the same dimension column, without overlap."
    }
  }
  for (const [index, control] of definition.controls.entries()) {
    const issue = selectionIssue(control, `business influence ${index + 1}`)
    if (issue) return issue
    if ([definition.outcome, ...definition.options].some(item => item.dataset_id === control.dataset_id && item.metric_key === control.metric_key)) return "Choose a business influence different from your spending and result metrics."
  }
  if (!definition.comparable_spend_confirmed && !definition.business_context_confirmed) return "Check both confirmations before previewing."
  if (!definition.comparable_spend_confirmed) return "Confirm that the spending options do not overlap."
  if (!definition.business_context_confirmed) return "Confirm that you have considered other business influences."
  return ""
}
export function amount(value: number, currency?: string | null) {
  return new Intl.NumberFormat(undefined, currency ? { style: "currency", currency, maximumFractionDigits: 2 } : { maximumFractionDigits: 1 }).format(value)
}
