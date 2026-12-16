"use client"

import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Curve,
  Tooltip,
  useXAxisScale,
  useYAxisScale,
} from "recharts"

import { useDecisionateText } from "@/app/use-decisionate-language"
import { forecastWeekEnd, forecastWeekFrame, type ForecastChartRow } from "../lib/forecast-chart-data"

interface ForecastChartProps {
  data: ForecastChartRow[]
  weekly?: boolean
  fillHeight?: boolean
  formatValue?: (value: number) => string
}

type ForecastTooltipPayload = {
  color?: string
  dataKey?: string | number
  name?: string | number
  value?: string | number | null
  payload?: ForecastChartRow
}

type ForecastTooltipProps = {
  active?: boolean
  label?: string | number
  payload?: ForecastTooltipPayload[]
  weekly?: boolean
  formatValue: (value: number) => string
}

function periodLabel(period: string, weekly: boolean) {
  const end = weekly && forecastWeekEnd(period)
  return end ? `${period} to ${end}` : period
}

function formatChartNumber(
  value: unknown
) {
  const numericValue =
    typeof value === "number"
      ? value
      : Number(value)

  if (!Number.isFinite(numericValue)) {
    return "—"
  }

  return numericValue.toLocaleString(
    undefined,
    {
      maximumFractionDigits: 2,
    }
  )
}

function formatAxisNumber(
  value: string | number
) {
  const numericValue = Number(value)

  if (!Number.isFinite(numericValue)) {
    return String(value)
  }

  return numericValue.toLocaleString(
    undefined,
    {
      notation: "compact",
      maximumFractionDigits: 1,
    }
  )
}

function ForecastTooltip({
  active,
  label,
  payload,
  weekly = false,
  formatValue,
}: ForecastTooltipProps) {
  const visiblePayload = (
    payload ?? []
  ).filter(
    (item) =>
      item.value !== null &&
      item.value !== undefined &&
      item.value !== ""
  )

  if (
    !active ||
    !visiblePayload.length
  ) {
    return null
  }
  const period = visiblePayload[0].payload?.period ?? label

  return (
    <div className="rounded-xl border bg-white p-3 text-sm shadow-lg">
      <p className="mb-2 font-medium text-gray-900">
        {period == null ? "" : periodLabel(String(period), weekly)}
      </p>

      <div className="space-y-1.5">
        {visiblePayload.map((item, index) => (
          <div
            key={`${item.dataKey ?? item.name ?? "series"}-${index}`}
            className="flex items-center justify-between gap-6"
          >
            <span className="flex items-center gap-2 text-gray-600">
              <span
                className="h-2.5 w-2.5 rounded-full"
                style={{
                  backgroundColor:
                    item.color ||
                    "var(--decisionate-brand-primary)",
                }}
              />
              {item.name}
            </span>

            <span className="font-semibold text-gray-900">
              {formatValue(Number(item.value))}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

function ForecastCurve({ rows, valueKey, color, dash, weekly }: {
  rows: (ForecastChartRow & { time?: number })[]
  valueKey: "historicalValue" | "forecastValue"
  color: string
  dash?: string
  weekly: boolean
}) {
  const x = useXAxisScale()
  const y = useYAxisScale()
  if (!x || !y) return null

  const points = rows.map((row, index) => {
    // For weekly totals, keep the connecting stroke solid until the next
    // Monday. This anchor affects only the curve, not dots or tooltip data.
    let value = row[valueKey]
    if (weekly && valueKey === "historicalValue" && rows[index - 1]?.historicalValue != null) {
      value ??= row.forecastValue
    } else if (!weekly && valueKey === "forecastValue" && rows[index + 1]?.forecastValue != null) {
      value ??= row.historicalValue
    }
    return value === null ? { x: null, y: null } : { x: x(row.time ?? row.period) ?? null, y: y(value) ?? null }
  })

  return <Curve className={`forecast-curve-${valueKey}`} type="monotoneX" points={points}
    stroke={color} strokeWidth={3} strokeDasharray={dash} fill="none" pointerEvents="none" />
}

export function ForecastChart({
  data,
  weekly = false,
  fillHeight = false,
  formatValue = formatChartNumber,
}: ForecastChartProps) {
  const { t } = useDecisionateText()

  if (!data.length) {
    return (
      <div
        role="status"
        aria-live="polite"
        className={`flex items-center justify-center rounded-lg border bg-white ${fillHeight ? "h-full" : "h-[350px]"}`}
      >
        <p className="text-sm text-gray-500">
          {t("No forecast data available")}
        </p>
      </div>
    )
  }

  const chartDescription =
    getForecastChartDescription(data, weekly, formatValue)
  const lastActual = data.filter(row => row.historicalValue !== null).at(-1)
  const firstForecast = data.find(row => row.forecastValue !== null)
  const frame = weekly ? forecastWeekFrame(data) : null
  const rows = frame?.points ?? data
  const series = [
    { key: "historicalValue", name: t("Historical"), color: "var(--decisionate-brand-primary)", dash: undefined },
    { key: "forecastValue", name: t("Forecast"), color: "var(--decisionate-brand-accent)", dash: "6 4" },
  ] as const

  return (
    <div className={fillHeight ? "flex h-full min-h-0 min-w-0 flex-col" : "min-w-0"}>
      <div className={`mb-4 flex shrink-0 flex-wrap items-start gap-x-6 gap-y-2 text-sm text-gray-600 ${fillHeight ? "pr-12" : ""}`}>
        <div className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[var(--decisionate-brand-primary)]" />
          <span>{t("Historical")}{weekly && lastActual && <small className="block">{t("Last week recorded")}: {periodLabel(lastActual.period, true)}</small>}</span>
        </div>

        <div className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[var(--decisionate-brand-accent)]" />
          <span>{t("Forecast")}{weekly && firstForecast && <small className="block">{t("First week projected")}: {periodLabel(firstForecast.period, true)}</small>}</span>
        </div>
      </div>

      <div
        className={fillHeight ? "min-h-0 min-w-0 flex-1" : "h-[350px] min-w-0"}
        role="img"
        aria-label={chartDescription}
      >
        <LineChart
          responsive
          style={{ width: "100%", height: "100%" }}
          data={rows}
          margin={{
            top: 12,
            right: 18,
            left: 8,
            bottom: 12,
          }}
        >
          <CartesianGrid
            stroke="#e5e7eb"
            strokeDasharray="3 3"
            vertical={false}
          />

          <XAxis
            dataKey={frame ? "time" : "period"}
            type={frame ? "number" : "category"}
            domain={frame?.domain}
            ticks={frame?.ticks}
            axisLine={{
              stroke: "#e5e7eb",
            }}
            tick={{
              fill: "#6b7280",
              fontSize: 12,
            }}
            tickLine={false}
            tickMargin={10}
            minTickGap={24}
            tickFormatter={frame ? (time: number) => new Date(time).toISOString().slice(0, 10) : undefined}
          />

          <YAxis
            axisLine={false}
            tick={{
              fill: "#6b7280",
              fontSize: 12,
            }}
            tickFormatter={
              formatAxisNumber
            }
            tickLine={false}
            width={64}
          />

          <Tooltip
            content={
              <ForecastTooltip weekly={weekly} formatValue={formatValue} />
            }
            cursor={{
              stroke: "#d1d5db",
              strokeDasharray: "4 4",
            }}
          />

          {series.map(item => <ForecastCurve key={item.key} rows={rows} valueKey={item.key} color={item.color} dash={item.dash} weekly={weekly} />)}
          {series.map(item => (
            <Line key={item.key} type="monotone" dataKey={item.key} name={item.name}
              stroke={item.color} strokeWidth={0} isAnimationActive={false}
              dot={{ r: 3, strokeWidth: 0, fill: item.color }} activeDot={{ r: 5 }} connectNulls={false} />
          ))}
        </LineChart>
      </div>
    </div>
  )
}

function getForecastChartDescription(
  data: ForecastChartRow[],
  weekly: boolean,
  formatValue: (value: number) => string,
) {
  const firstPeriod = data[0].period
  const lastStart = data[data.length - 1].period
  const lastPeriod = (weekly && forecastWeekEnd(lastStart)) || lastStart
  const latestHistoricalValue =
    getLatestSeriesValue(
      data,
      "historicalValue"
    )
  const latestForecastValue =
    getLatestSeriesValue(
      data,
      "forecastValue"
    )

  return `Forecast chart across ${data.length} period${
    data.length === 1 ? "" : "s"
  } from ${firstPeriod} to ${lastPeriod}. Latest historical value is ${latestHistoricalValue === null ? "unknown" : formatValue(latestHistoricalValue)}. Latest forecast value is ${latestForecastValue === null ? "unknown" : formatValue(latestForecastValue)}.`
}

function getLatestSeriesValue(
  data: ForecastChartRow[],
  key: "historicalValue" | "forecastValue"
) {
  for (
    let index = data.length - 1;
    index >= 0;
    index -= 1
  ) {
    const value = data[index]?.[key]

    if (value != null) {
      return value
    }
  }

  return null
}
