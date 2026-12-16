"use client"

import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from "recharts"

import { useDecisionateText } from "@/app/use-decisionate-language"
import { forecastWeekEnd, type ForecastChartRow } from "../lib/forecast-chart-data"

interface ForecastChartProps {
  data: ForecastChartRow[]
  weekly?: boolean
}

type ForecastTooltipPayload = {
  color?: string
  dataKey?: string | number
  name?: string | number
  value?: string | number | null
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

  return (
    <div className="rounded-xl border bg-white p-3 text-sm shadow-lg">
      <p className="mb-2 font-medium text-gray-900">
        {label == null ? "" : periodLabel(String(label), weekly)}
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
  const weekFormatter = weekly ? new Intl.DateTimeFormat(language, { month: "short", day: "numeric", timeZone: "UTC" }) : null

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
          data={data}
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
            dataKey="period"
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
            tickFormatter={weekFormatter ? (period: string) => {
              const end = forecastWeekEnd(period)
              return end ? weekFormatter.formatRange(new Date(period), new Date(end)) : period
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

          <Line
            type="monotone"
            dataKey="historicalValue"
            name={t("Historical")}
            stroke="var(--decisionate-brand-primary)"
            strokeWidth={3}
            dot={{ r: 3, strokeWidth: 0, fill: "var(--decisionate-brand-primary)" }}
            activeDot={{
              r: 5,
            }}
            connectNulls={false}
          />

          <Line
            type="monotone"
            dataKey="forecastValue"
            name={t("Forecast")}
            stroke="var(--decisionate-brand-accent)"
            strokeWidth={3}
            strokeDasharray="6 4"
            dot={{ r: 3, strokeWidth: 0, fill: "var(--decisionate-brand-accent)" }}
            activeDot={{
              r: 5,
            }}
            connectNulls={false}
          />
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
