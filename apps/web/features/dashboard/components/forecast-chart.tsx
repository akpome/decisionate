"use client"

import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  ReferenceLine,
  Tooltip,
} from "recharts"

import { useDecisionateText } from "@/app/use-decisionate-language"
import { forecastWeekEnd, forecastWeekFrame, type ForecastChartRow } from "../lib/forecast-chart-data"

interface ForecastChartProps {
  data: ForecastChartRow[]
  weekly?: boolean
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
              {formatChartNumber(
                item.value
              )}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

export function ForecastChart({
  data,
  weekly = false,
}: ForecastChartProps) {
  const { language, t } = useDecisionateText()

  if (!data.length) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex h-[350px] items-center justify-center rounded-lg border bg-white"
      >
        <p className="text-sm text-gray-500">
          {t("No forecast data available")}
        </p>
      </div>
    )
  }

  const chartDescription =
    getForecastChartDescription(data, weekly)
  const lastActual = data.filter(row => row.historicalValue !== null).at(-1)
  const firstForecast = data.find(row => row.forecastValue !== null)
  const frame = weekly ? forecastWeekFrame(data) : null
  const weekFormatter = new Intl.DateTimeFormat(language, { month: "short", day: "numeric", timeZone: "UTC" })
  const series = [
    { key: "historicalValue", name: t("Historical"), color: "var(--decisionate-brand-primary)" },
    { key: "forecastValue", name: t("Forecast"), color: "var(--decisionate-brand-accent)", dash: "6 4" },
  ] as const

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-start gap-x-6 gap-y-2 text-sm text-gray-600">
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
        className="h-[350px] min-w-0"
        role="img"
        aria-label={chartDescription}
      >
        <LineChart
          responsive
          style={{ width: "100%", height: "100%" }}
          data={frame?.points ?? data}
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
            dataKey={frame ? "center" : "period"}
            type={frame ? "number" : "category"}
            domain={frame?.domain}
            ticks={frame?.rows.map(row => row.center)}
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
            tickFormatter={frame ? (center: number) => {
              const period = frame.rows.find(row => row.center === center)?.period
              const end = period && forecastWeekEnd(period)
              return period && end ? weekFormatter.formatRange(new Date(period), new Date(end)) : ""
            } : undefined}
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
              <ForecastTooltip weekly={weekly} />
            }
            cursor={{
              stroke: "#d1d5db",
              strokeDasharray: "4 4",
            }}
          />

          {series.map(item => (
            <Line key={item.key} type="monotone" dataKey={item.key} name={item.name}
              stroke={item.color} strokeWidth={frame ? 0 : 3} strokeDasharray={"dash" in item ? item.dash : undefined}
              dot={{ r: 3, strokeWidth: 0, fill: item.color }} activeDot={{ r: 5 }} connectNulls={false} />
          ))}
          {frame?.rows.flatMap((row, index) => series.flatMap(item => {
            const value = row[item.key]
            if (value === null) return []
            const previous = frame.rows[index - 1]
            const before = previous?.end === row.start ? previous[item.key] : null
            const strokeDasharray = "dash" in item ? item.dash : undefined
            return [
              <ReferenceLine key={`${item.key}-${row.period}`} className={`forecast-week-${item.key}`}
                segment={[{ x: row.start, y: value }, { x: row.end, y: value }]}
                stroke={item.color} strokeWidth={3} strokeDasharray={strokeDasharray} />,
              ...(before !== null && before !== value ? [
                <ReferenceLine key={`${item.key}-step-${row.period}`}
                  segment={[{ x: row.start, y: before }, { x: row.start, y: value }]}
                  stroke={item.color} strokeWidth={3} strokeDasharray={strokeDasharray} />,
              ] : []),
            ]
          }))}
        </LineChart>
      </div>
    </div>
  )
}

function getForecastChartDescription(
  data: ForecastChartRow[],
  weekly: boolean,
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
  } from ${firstPeriod} to ${lastPeriod}. Latest historical value is ${formatForecastChartValue(
    latestHistoricalValue
  )}. Latest forecast value is ${formatForecastChartValue(
    latestForecastValue
  )}.`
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

function formatForecastChartValue(
  value: number | null,
) {
  return value === null ? "unknown" : formatChartNumber(value)
}
