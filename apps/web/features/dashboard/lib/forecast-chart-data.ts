import type { ForecastResponse } from "@/lib/api"

export type ForecastChartRow = {
  period: string
  historicalValue: number | null
  forecastValue: number | null
}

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
  // Do not add the final actual to the projection just to connect the lines.
  return [...history, ...projection]
}

export function forecastWeekEnd(period: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(period)) return null
  const date = new Date(`${period}T00:00:00Z`)
  if (!Number.isFinite(date.getTime())) return null
  date.setUTCDate(date.getUTCDate() + 6)
  return date.toISOString().slice(0, 10)
}
