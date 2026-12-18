import type { DashboardAggregation, DashboardValueAggregation } from "@/features/dashboards/dashboard-registry"
import type { DashboardDateRange } from "../date-window"
import {
  finalizeSummaryAggregation,
  getSummaryAggregationState,
  mergeSummaryAggregationState,
  type SummaryAggregationState,
} from "./summary-aggregation"

type Row = Record<string, string | number | Date | null | undefined>
type DatedRow = Row & { __periodDate: Date }

/**
 * Both dashboards use the same inclusive calendar window. Each caller supplies
 * its date reader because legacy owner data and public demo rows use different
 * fallback dates. Resolve the date once and carry it into chart aggregation.
 */
export function filterRowsByDateRange(
  rows: Row[], xKey: string, range: DashboardDateRange,
  readDate: (row: Row, key: string, index: number) => Date | null,
): DatedRow[] {
  const start = new Date(`${range.start}T00:00:00`)
  const end = new Date(`${range.end}T00:00:00`)
  // Advance by one local calendar day, not 24 hours, across clock changes.
  end.setDate(end.getDate() + 1)
  const selected: DatedRow[] = []
  rows.forEach((row, index) => {
    const date = readDate(row, xKey, index)
    if (date && date >= start && date < end) selected.push({ ...row, __periodDate: date })
  })
  return selected
}

export function dashboardDateCoverage(rows: Row[], xKey: string,
  readDate: (row: Row, key: string, index: number) => Date | null, now = new Date(),
): DashboardDateRange | undefined {
  const today = formatDateKey(now)
  let start = "", end = ""
  rows.forEach((row, index) => {
    const date = readDate(row, xKey, index)
    if (!date || !Number.isFinite(date.getTime())) return
    const day = formatDateKey(date)
    if (day > today) return
    if (!start || day < start) start = day
    if (!end || day > end) end = day
  })
  return start && end ? { start, end } : undefined
}

export function aggregateRowsByDate(
  rows: DatedRow[], xKey: string, aggregation: DashboardAggregation,
  metrics: string[], valueAggregation: DashboardValueAggregation,
) {
  const buckets = new Map<string, { date: Date; values: Map<string, SummaryAggregationState> }>()
  for (const row of rows) {
    const date = bucketStart(row.__periodDate, aggregation)
    const key = formatDateKey(date)
    const bucket = buckets.get(key) ?? { date, values: new Map<string, SummaryAggregationState>() }
    for (const metric of metrics) {
      const state = getSummaryAggregationState(row, metric)
      if (state) bucket.values.set(metric, mergeSummaryAggregationState(bucket.values.get(metric), state))
    }
    buckets.set(key, bucket)
  }
  return Array.from(buckets.values()).sort((a, b) => a.date.getTime() - b.date.getTime())
    .map(({ date, values }) => ({
      [xKey]: formatAggregationLabel(date, aggregation),
      ...Object.fromEntries(metrics.map(metric =>
        [metric, finalizeSummaryAggregation(values.get(metric), valueAggregation)])),
    }))
}

function bucketStart(value: Date, aggregation: DashboardAggregation) {
  const date = new Date(value.getFullYear(), value.getMonth(), value.getDate())
  if (aggregation === "weekly") date.setDate(date.getDate() - (date.getDay() + 6) % 7)
  if (aggregation === "monthly" || aggregation === "quarterly") date.setDate(1)
  if (aggregation === "quarterly") date.setMonth(Math.floor(date.getMonth() / 3) * 3)
  return date
}

export function formatDateKey(value: Date) {
  return [
    value.getFullYear(),
    String(value.getMonth() + 1).padStart(2, "0"),
    String(value.getDate()).padStart(2, "0"),
  ].join("-")
}

function formatAggregationLabel(
  value: Date,
  aggregation: DashboardAggregation
) {
  const dateKey = formatDateKey(value)

  if (aggregation === "weekly") return `Week of ${dateKey}`
  if (aggregation === "quarterly") return `${value.getFullYear()} Q${Math.floor(value.getMonth() / 3) + 1}`
  if (aggregation === "monthly") return dateKey.slice(0, 7)
  return dateKey
}
