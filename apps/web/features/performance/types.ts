import type { DimensionFilter } from "@/lib/api"
import type { RevenueBreakdown } from "@/features/reports/revenue-breakdown"

export type AmountSelection = {
  dataset_id: number; metric_key: string; date_column: string
  records: "daily" | "monthly" | "transactions"; dimension_filter?: DimensionFilter
}
export type PerformanceItem = { name: string; revenue: AmountSelection; additional_revenue?: AmountSelection[]; costs: AmountSelection[] }
export type ReturnView = "combined" | "by_channel"
export type PerformanceDefinition = {
  kind: "return" | "profit"; currency: string; date_range: { start: string; end: string }
  items: PerformanceItem[]; group_column: string | null; group_filter?: DimensionFilter | null
  return_view?: ReturnView
  business_revenue?: AmountSelection
  revenue_basis: "assigned_sales" | "platform_reported"; amounts_confirmed: boolean
}
export type PerformanceRow = {
  name: string; revenue: number | null; costs: number | null; return_per_dollar: number | null
  money_left: number | null; margin_percent: number | null; ready: boolean; issues: string[]
}
export type PerformanceResult = {
  analysis_id?: string; decision_id?: number; name: string; generated_at: string
  source_labels?: Record<number, string>
  status: "ready" | "partial" | "needs_data"; definition: PerformanceDefinition
  rows: PerformanceRow[]; headline: string; next_action: string; winner: string | null; basis: string; limitations: string[]
  revenue_breakdown?: ({ kind: "modeled"; grain?: "daily" | "weekly"; metrics?: { id: string; label: string; dataset_label: string; currency: string }[] } & RevenueBreakdown)
    | { kind: "recorded"; status: "unavailable"; reason: string }
    | { kind: "recorded"; status: "ready"; observed: number; unallocated: { amount: number; percent: number }; channels: { name: string; amount: number; percent: number }[] }
}
export type RecordSource = { dataset_id: number; date_column: string; dimension_filter?: DimensionFilter }
export type RetentionDefinition = {
  kind: "retention"; source: RecordSource; customer_column?: string; order_column?: string; linked_order_columns?: Record<string, string>
  date_range: { start: string; end: string }; return_days: 30 | 60 | 90; amounts_confirmed: boolean
}
export type ProductSalesDefinition = {
  kind: "product_sales"; source: RecordSource; total_name: string
  date_range: { start: string; end: string }; amounts_confirmed: boolean
}
export type ProductSalesCoverage = {
  sources: { id: string; name: string; start: string | null; end: string | null; invalid_dates: number }[]
  suggested_range: ProductSalesDefinition["date_range"] | null
}

export function productDateIssue(value: ProductSalesDefinition, coverage: ProductSalesCoverage) {
  if (!coverage.sources.length || coverage.sources.some(source => !source.start || !source.end || source.invalid_dates)) {
    return "Some matched sources have missing or invalid dates. Check the saved product match."
  }
  const { start, end } = value.date_range
  if (!start || !end || start > end) return ""
  if (Date.parse(end) - Date.parse(start) > 1096 * 86_400_000) return "Choose up to three years of sales records."
  const outside = coverage.sources.find(source => end < source.start! || start > source.end!)
  return outside ? `${outside.name} has no records in these dates. Choose dates within the available history.` : ""
}
export type ConversionDefinition = {
  kind: "conversion"; source: RecordSource; date_range: { start: string; end: string }
  records: "daily" | "monthly" | "transactions"; steps: { name: string; metric_key: string }[]
  group_column: string | null; amounts_confirmed: boolean
}
export type CashFlowDefinition = {
  kind: "cashflow"; source: RecordSource; incoming_metric: string; outgoing_metric: string
  outgoing_source?: RecordSource | null
  additional_incoming?: AmountSelection[]
  additional_outgoing?: AmountSelection[]
  start_date: string; weeks: 4 | 8 | 13 | 26; currency: string; opening_balance: number; reserve: number
  income_change_percent: number; cost_change_percent: number; collection_delay_days: number; amounts_confirmed: boolean
}
export type GrowthDefinition = RetentionDefinition | ConversionDefinition | CashFlowDefinition | ProductSalesDefinition
export type ToolDefinition = PerformanceDefinition | GrowthDefinition
export type ToolKind = ToolDefinition["kind"]
export type ValueFormat = "count" | "percent" | "money" | "text"
export type GrowthResult = {
  analysis_id?: string; decision_id?: number; name: string; generated_at: string
  source_labels?: Record<number, string>
  status: "ready" | "partial" | "needs_data"; definition: GrowthDefinition; period: { start: string; end: string }
  rows: ({ name: string; ready: boolean; issues: string[] } & Record<string, string | number | null | boolean | string[]>)[]
  columns: { key: string; label: string; format: ValueFormat }[]
  highlights: { label: string; value: number | string | null; format: ValueFormat }[]
  chart: { label: string; format: ValueFormat; points: { name: string; value: number; baseline?: number }[] } | null
  product_sales?: {
    metric_name: string; currency: string | null; ranked_count: number; grain: "day" | "week" | "month"; warnings: string[]
    sources: { id: string; name: string }[]
    totals?: { combined: number; source_values: Record<string, number> }
    products: { id: string; name: string; total: number; source_values: Record<string, number>
      trend: { date: string; value: number | null; source_values: Record<string, number> }[]; records: { date: string; source: string; row: string; value: number }[] }[]
  }
  retention_paths?: { first: string; next: string; count: number }[]
  headline: string; next_action: string; limitations: string[]
}
export type ToolResult = PerformanceResult | GrowthResult
export const toolLabels: Record<ToolKind, string> = { return: "Return on spend", profit: "Profitability", product_sales: "Product sales", retention: "Customer retention", conversion: "Sales conversion", cashflow: "Cash flow planning" }
export const isMoneyDefinition = (value: ToolDefinition): value is PerformanceDefinition => value.kind === "return" || value.kind === "profit"
export const maxSideSources = 4
export const blankAmount = (records: AmountSelection["records"] = "daily"): AmountSelection => ({ dataset_id: 0, metric_key: "", date_column: "", records })
export const blankItem = (name: string): PerformanceItem => ({ name, revenue: blankAmount(), costs: [blankAmount()] })
export const revenueSources = (item: PerformanceItem) => [item.revenue, ...(item.additional_revenue || [])]
export const itemSources = (item: PerformanceItem) => [...revenueSources(item), ...item.costs]
export const returnView = (definition: PerformanceDefinition): ReturnView => definition.return_view ??
  (definition.group_column || definition.items.length > 1 || definition.revenue_basis === "platform_reported" ? "by_channel" : "combined")
export const firstComparisonName = (definition: PerformanceDefinition) => definition.kind === "return"
  ? returnView(definition) === "combined" ? "Combined return" : "Channel 1"
  : "Business"

function amountsOverlap(a: AmountSelection, b: AmountSelection) {
  if (a.dataset_id !== b.dataset_id || a.metric_key !== b.metric_key) return false
  const left = a.dimension_filter, right = b.dimension_filter
  return !left || !right || left.column !== right.column || left.values.some(value => right.values.includes(value))
}

const incompleteSource = (source: AmountSelection) => !source.dataset_id || !source.metric_key || !source.date_column
const incompleteFilter = (source: AmountSelection) => source.dimension_filter && !source.dimension_filter.values.length
const overlappingSources = (sources: AmountSelection[]) =>
  sources.some((source, index) => sources.slice(0, index).some(other => amountsOverlap(source, other)))

export function scheduledAmount(source: RecordSource, metric_key: string): AmountSelection {
  return { ...source, metric_key, records: "transactions" }
}

export function moneySources(value: ToolDefinition) {
  if (isMoneyDefinition(value)) return [...value.items.flatMap(itemSources), ...(value.business_revenue ? [value.business_revenue] : [])]
  if (value.kind !== "cashflow") return []
  return [scheduledAmount(value.source, value.incoming_metric),
    scheduledAmount(value.outgoing_source || value.source, value.outgoing_metric),
    ...(value.additional_incoming || []), ...(value.additional_outgoing || [])]
}

export function newPerformance(kind: ToolKind, currency = ""): ToolDefinition {
  const source = { dataset_id: 0, date_column: "" }, date_range = { start: "", end: "" }
  if (kind === "product_sales") return { kind, source: { ...source, date_column: "record_date" }, date_range, total_name: "", amounts_confirmed: false }
  if (kind === "retention") return { kind, source, date_range, customer_column: "", order_column: "", return_days: 90, amounts_confirmed: false }
  if (kind === "conversion") return { kind, source, date_range, records: "daily", group_column: null, steps: [{ name: "Enquiries", metric_key: "" }, { name: "Sales", metric_key: "" }], amounts_confirmed: false }
  if (kind === "cashflow") return { kind, source, outgoing_source: null, incoming_metric: "", outgoing_metric: "", start_date: "", weeks: 13, currency, opening_balance: 0, reserve: 0, income_change_percent: 0, cost_change_percent: 0, collection_delay_days: 0, amounts_confirmed: false }
  return { kind, currency, date_range: { start: "", end: "" }, items: [blankItem(kind === "return" ? "Combined return" : "Business")],
    ...(kind === "return" ? { return_view: "combined" } : {}),
    group_column: null, revenue_basis: "assigned_sales", amounts_confirmed: false }
}
export function missingSetup(value: ToolDefinition, layout?: "one" | "separate") {
  if (!isMoneyDefinition(value)) {
    if (value.kind === "cashflow") {
      if (!value.start_date) return "Choose when the cash plan starts."
      if (!value.incoming_metric || !value.outgoing_metric) return "Choose the expected money in and money out columns."
      if (value.outgoing_source) {
        if (!value.outgoing_source.dataset_id || !value.outgoing_source.date_column) return "Choose the outgoing payments dataset and its payment date column."
        if (value.source.dataset_id === value.outgoing_source.dataset_id) return "Choose different datasets, or use Both in the same dataset."
        if (value.outgoing_source.dimension_filter && !value.outgoing_source.dimension_filter.values.length) return "Choose a value for the outgoing payments filter."
      } else if (value.incoming_metric === value.outgoing_metric) return "Choose separate amounts for money in and money out."
      const additional = [...(value.additional_incoming || []), ...(value.additional_outgoing || [])]
      if (additional.some(incompleteSource)) return "Choose a dataset, date column and amount for each additional payment source."
      if (additional.some(incompleteFilter)) return "Choose a filter value for each additional payment source."
      if (overlappingSources([scheduledAmount(value.source, value.incoming_metric),
        scheduledAmount(value.outgoing_source || value.source, value.outgoing_metric), ...additional])) {
        return "Choose non-overlapping payment sources."
      }
    } else {
      if (!value.date_range.start || !value.date_range.end) return "Choose the dates to compare."
      if (value.date_range.start > value.date_range.end) return "The end date must be on or after the start date."
    }
    if (!value.source.dataset_id || !value.source.date_column) return "Choose a dataset and its date column."
    if (value.source.dimension_filter && !value.source.dimension_filter.values.length) return "Choose a value for the selected filter."
    if (value.kind === "retention") {
      if (value.linked_order_columns) {
        if (Object.values(value.linked_order_columns).filter(Boolean).length < 2 || Object.values(value.linked_order_columns).some(column => !column)) return "Choose the purchase ID from each linked source."
      } else {
        if (!value.customer_column || !value.order_column) return "Choose the customer ID and purchase ID columns."
        if (new Set([value.customer_column, value.order_column, value.source.date_column]).size !== 3) return "Customer ID, purchase ID and date need different columns."
      }
    }
    if (value.kind === "product_sales" && !value.total_name) return "Choose a saved combined sales measure."
    if (value.kind === "conversion") {
      if (value.steps.some(step => !step.name.trim() || !step.metric_key)) return "Name each step and choose its count."
      if (new Set(value.steps.map(step => step.metric_key)).size !== value.steps.length) return "Choose a different count for each step."
      if (new Set(value.steps.map(step => step.name.trim().toLowerCase())).size !== value.steps.length) return "Give each step a different name."
    }
    return value.amounts_confirmed ? "" : "Confirm the selected records below."
  }
  if (!value.date_range.start || !value.date_range.end) return "Choose the dates to compare."
  if (value.date_range.start > value.date_range.end) return "The end date must be on or after the start date."
  if (value.items.some(item => !item.name.trim())) return "Name each comparison."
  const sources = [...value.items.flatMap(itemSources), ...(value.business_revenue ? [value.business_revenue] : [])]
  if (sources.length > 30) return "Choose up to 30 amounts across all comparisons."
  if (value.kind === "return" && value.return_view === "combined" && (value.items.length !== 1 || value.group_column)) {
    return "Combined return needs one comparison with no channel grouping."
  }
  if (value.kind === "return" && value.return_view === "by_channel" && layout === "one" && !value.group_column) {
    return "Choose the column that identifies the channels for both revenue and spending."
  }
  if (value.kind === "return" && (value.group_column || (value.return_view === "by_channel" && layout === "one")) && value.items[0].costs.length !== 1) {
    return "Choose one spending column when grouping by channel in a single dataset."
  }
  if (value.kind === "return" && value.return_view === "by_channel" && value.items.some(item => item.costs.length !== 1)) {
    return "Choose one spending source per channel. Use Add channel for a different channel, or Combined return to total the spending sources."
  }
  if (value.kind === "return" && value.revenue_basis === "platform_reported" &&
      (value.return_view === "combined" || value.items.some(item => item.additional_revenue?.length || item.costs.length > 1))) {
    return "Platform-reported sales must stay separate. Choose one revenue and one spending source per comparison."
  }
  if (sources.some(incompleteSource)) return "Choose a dataset, date column and amount for revenue and costs."
  if (sources.some(incompleteFilter)) return "Choose a value for each selected filter."
  if (value.business_revenue && value.items.some(item => item.costs.some(cost => amountsOverlap(cost, value.business_revenue!)))) return "Choose a business-wide sales total, not a selected spending column."
  if (value.items.some(item => overlappingSources(itemSources(item)))) return "Choose non-overlapping revenue and costs."
  if (overlappingSources(value.items.flatMap(revenueSources)) || overlappingSources(value.items.flatMap(item => item.costs))) {
    return "Each comparison needs its own sales and costs."
  }
  if (!value.amounts_confirmed) return "Confirm that you have checked these figures."
  return ""
}
export const performancePath = (kind: ToolKind) => `/business-analysis/${{ return: "returns", profit: "profitability", product_sales: "product-sales", retention: "retention", conversion: "conversion", cashflow: "cash-flow" }[kind]}`
export function sameDatasetLayout(value: ToolDefinition) {
  if (value.kind === "cashflow") return !value.outgoing_source
  if (!isMoneyDefinition(value)) return true
  if (value.items.length !== 1) return false
  if (value.kind === "return" && returnView(value) === "by_channel" && !value.group_column) return false
  if (value.items[0].additional_revenue?.length || (value.kind === "return" && !value.return_view && value.items[0].costs.length > 1)) return false
  const first = value.items[0].revenue
  return value.items[0].costs.every(source => source.dataset_id === first.dataset_id && source.date_column === first.date_column && source.records === first.records && JSON.stringify(source.dimension_filter) === JSON.stringify(first.dimension_filter))
}
