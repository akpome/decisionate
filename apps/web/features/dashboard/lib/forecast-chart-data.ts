import type { ForecastResponse } from "@/lib/api"

export type ForecastChartRow = {
  period: string
  historicalValue: number | null
  forecastValue: number | null
}

const DAY_MS = 86_400_000
const WEEK_MS = 7 * DAY_MS

export function toFiniteForecastNumber(value: unknown) {
  if (value == null || (typeof value === "string" && !value.trim())) return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

export function makeForecastChartRows({ historical, forecast }: Pick<ForecastResponse, "historical" | "forecast">): ForecastChartRow[] {
  const history = historical.flatMap(row => {
    const value = toFiniteForecastNumber(row[forecast.value_column])
    return value === null ? [] : [{ period: String(row[forecast.date_column]), historicalValue: value, forecastValue: null }]
  })
  const projection = forecast.forecast.flatMap((value, index) => {
    const number = toFiniteForecastNumber(value)
    return number === null ? [] : [{ period: forecast.forecast_periods?.[index] ?? `F${index + 1}`, historicalValue: null, forecastValue: number }]
  })
  return [...history, ...projection]
}

export function forecastWeekEnd(period: string) {
  const start = weekStart(period)
  return Number.isFinite(start) ? new Date(start + 6 * DAY_MS).toISOString().slice(0, 10) : null
}

function weekStart(period: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(period) ? Date.parse(`${period}T00:00:00Z`) : NaN
}

export function forecastWeekFrame(data: ForecastChartRow[]) {
  const rows = data.map(row => ({ ...row, time: weekStart(row.period) }))
  const first = rows[0]
  if (!first || rows.some((row, index) =>
    (row.time - first.time) % WEEK_MS !== 0 || (index > 0 && row.time <= rows[index - 1].time)
  )) return null

  const points = rows.flatMap((row, index) => {
    const previous = rows[index - 1]
    if (!previous || previous.time + WEEK_MS === row.time) return [row]
    // Empty points break the curve and keep gaps from inheriting a neighboring tooltip.
    const missing = new Set([previous.time + WEEK_MS, row.time - WEEK_MS])
    return [...Array.from(missing, time => ({
      period: new Date(time).toISOString().slice(0, 10), time,
      historicalValue: null, forecastValue: null,
    })), row]
  })
  return { points, ticks: rows.map(row => row.time), domain: [first.time, rows[rows.length - 1].time] as [number, number] }
}
