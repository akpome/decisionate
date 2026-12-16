"use client"

import { useMemo, useState } from "react"
import { Dot, type DotItemDotProps } from "recharts"
import { useDecisionateText } from "@/app/use-decisionate-language"
import { DashboardTrendChart, FullscreenChartArea, type TrendChartType } from "@/features/dashboard/components/dashboard-chart"
import { formatReportValue, type BusinessReport } from "./types"
import { indexedMetricTrends, type IndexedTrendRow, type IndexedTrendSeries } from "./indexed-trends"
import { ChartScaleControl, type ChartScale } from "./chart-scale-control"

const indexFormat = new Intl.NumberFormat("en", { maximumFractionDigits: 1 })
const axisFormat = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 })
const scientificFormat = new Intl.NumberFormat("en", { notation: "scientific", maximumFractionDigits: 1 })
const dateFormat = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" })
const periodLabel = (period: string) => {
  const date = new Date(`${period}T00:00:00Z`)
  return Number.isFinite(date.getTime()) ? dateFormat.format(date) : period
}

function originalTrendValue(value: number | null, currency?: string | null) {
  if (value !== null && Number.isFinite(value) && value !== 0 && Math.abs(value) < .01) {
    return new Intl.NumberFormat("en", { notation: "scientific", maximumFractionDigits: 4,
      ...(currency && /^[A-Z]{3}$/.test(currency) ? { style: "currency", currency } : {}),
    }).format(value)
  }
  return formatReportValue(value, currency)
}

function SeriesSwatch({ series, chartType }: { series: IndexedTrendSeries; chartType?: TrendChartType }) {
  if (chartType === "bar") return <span aria-hidden="true" className="mt-1 h-2 w-6 shrink-0 rounded-t-sm" style={{ backgroundColor: series.color }} />
  return <span aria-hidden="true" className="mt-2 inline-block w-6 shrink-0 border-t-[3px]" style={{ borderColor: series.color, borderTopStyle: series.dash === "2 3" ? "dotted" : series.dash ? "dashed" : "solid" }} />
}

function trendDots(rows: IndexedTrendRow[], series: IndexedTrendSeries, scale: ChartScale) {
  const key = scale === "indexed" ? "indexed" : "raw"
  if ((key === "indexed" ? series.points : series.rawPoints) <= 24) return { r: 2 }
  const isolated = new Set<number>()
  for (let index = 0; index < rows.length; index++) {
    if (rows[index][key][series.key] != null && rows[index - 1]?.[key][series.key] == null && rows[index + 1]?.[key][series.key] == null) isolated.add(index)
  }
  // An isolated value has no line segment when gaps are not connected.
  return isolated.size ? ({ index, cx, cy }: DotItemDotProps) => isolated.has(index)
    ? <Dot cx={cx} cy={cy} r={2} fill={series.color} /> : null : false
}

export function IndexedTrendTooltip({ active, row, series, scale = "indexed", chartType }: { active: boolean; row?: IndexedTrendRow; series: IndexedTrendSeries[]; scale?: ChartScale; chartType?: TrendChartType }) {
  const { t } = useDecisionateText()
  if (!active || !row) return null
  return <div tabIndex={0} role="group" aria-label={t(scale === "indexed" ? "Indexed values" : "Actual values")} onMouseMove={event => event.stopPropagation()} className="max-h-64 w-72 max-w-[65vw] space-y-3 overflow-y-auto overscroll-contain rounded-md border border-gray-200 bg-white p-3 text-xs shadow-md print:hidden">
    <p className="font-semibold">{row.period} / {t(scale === "indexed" ? "Index (base 100)" : "Actual values")}</p>
    {series.map(item => {
      const value = row.indexed[item.key]
      return <div key={item.key} className="flex min-w-0 items-start gap-2">
        <SeriesSwatch series={item} chartType={chartType} />
        <div className="min-w-0"><p className="break-words font-medium">{item.label}</p>{scale === "indexed" && <p className="mt-1 text-gray-600">{t("Index")}: {value === null ? t("Unavailable") : indexFormat.format(value)}</p>}<p className="mt-1 text-gray-600">{t("Original value")}: {originalTrendValue(row.raw[item.key], item.metric.currency)} / {item.metric.currency || item.metric.unit}</p></div>
      </div>
    })}
  </div>
}

export function MetricTrends({ report }: { report: BusinessReport }) {
  const { t } = useDecisionateText()
  const [preferredScale, setScale] = useState<ChartScale>("indexed")
  const [chartType, setChartType] = useState<TrendChartType>("line")
  const data = useMemo(() => indexedMetricTrends(report.metrics), [report.metrics])
  const byPeriod = useMemo(() => new Map(data.rows.map(row => [row.period, row])), [data.rows])
  const indexedAvailable = data.plotted.length > 0
  const scale = indexedAvailable ? preferredScale : "actual"
  const plotted = scale === "indexed" ? data.plotted : data.actual
  const chartRows = useMemo(() => data.rows.map(row => ({
    period: row.period, ...row[scale === "indexed" ? "indexed" : "raw"],
  })), [data.rows, scale])
  const title = t(scale === "indexed" ? "Indexed metric comparison" : "Actual metric comparison")
  const legend = <ul aria-label={t("Chart legend")} className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-3">
    {plotted.map(item => <li key={item.key} className="flex min-w-0 items-start gap-2 text-xs">
      <SeriesSwatch series={item} chartType={chartType} />
      <div className="min-w-0">
        <p className="break-words font-medium">{item.label}</p>
        <p className="mt-1 break-words text-gray-500">{scale === "indexed" ? t("100 = {value} on {date}").replace("{value}", originalTrendValue(item.baseline, item.metric.currency)).replace("{date}", data.baselinePeriod ?? "") : `${item.metric.currency || item.metric.unit} / ${item.metric.aggregation}`}</p>
        {scale === "indexed" && item.overflow > 0 && <p className="mt-1 text-amber-800">{t("Some values are outside the supported index range.")}</p>}
      </div>
    </li>)}
  </ul>
  return <section className="min-w-0 space-y-5" aria-label={t("Metric comparisons")}>
    <div className={`grid min-w-0 gap-4 md:grid-cols-2 ${report.metrics.length >= 3 ? "xl:grid-cols-3" : ""}`}>
      {data.series.map(item => {
        const metric = item.metric
        return <article key={metric.id} className="min-w-0 rounded-md border border-gray-200 bg-white p-4">
          <h3 className="flex min-w-0 items-start gap-2 text-sm font-semibold"><SeriesSwatch series={item} /><span className="min-w-0 break-words">{metric.label}</span></h3>
          <p className="mt-1 break-words text-xs text-gray-500">{metric.dataset_label} / {metric.currency || metric.unit} / {metric.aggregation}</p>
          <p className="mt-3 break-words text-2xl font-semibold tabular-nums">{formatReportValue(metric.value, metric.currency)}</p>
          <p className="mt-1 text-sm text-gray-600">{metric.change_percent === null ? t("Percentage change unavailable") : `${metric.change_percent >= 0 ? "+" : ""}${metric.change_percent.toFixed(1)}% ${t("versus previous period")}`}</p>
          <p className="mt-1 text-xs text-gray-500">{t("Previous")}: {formatReportValue(metric.previous_value, metric.currency)} / {t("Coverage")}: {metric.observations}/{metric.expected_periods}</p>
          {metric.warnings.length > 0 && <details className="mt-2 text-xs text-amber-800"><summary className="cursor-pointer">{t("Coverage notes")}</summary><ul className="mt-2 list-disc space-y-1 pl-4">{metric.warnings.map((warning, index) => <li key={index} className="break-words">{warning}</li>)}</ul></details>}
        </article>
      })}
    </div>
    <figure className="min-w-0 space-y-4 border-t border-gray-200 pt-5" aria-label={title}>
      <figcaption className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-base font-semibold">{title}</h3>
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            {plotted.length > 0 && <label className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-600">
              {t("Chart type")}
              <select className="min-h-9 bg-transparent text-sm text-gray-900" value={chartType} onChange={event => setChartType(event.target.value as TrendChartType)}>
                <option value="line">{t("Line")}</option><option value="bar">{t("Bar")}</option><option value="area">{t("Area")}</option>
              </select>
            </label>}
            <ChartScaleControl value={scale} onChange={setScale} indexedAvailable={indexedAvailable} />
          </div>
        </div>
        {scale === "indexed" ? data.baselinePeriod && <p className="text-sm text-gray-600">{t("Indexed scale: {date} = 100 for every plotted metric. Values are indexed, not original units.").replace("{date}", data.baselinePeriod)}</p> : <p className="text-sm text-gray-600">{t("Actual scale: original values, not indexed. Each metric's units are shown in the legend; different units are not directly comparable.")}</p>}
        {!indexedAvailable && data.actual.length > 0 && <p className="text-xs text-gray-600">{t("Showing actual values because the metrics have no shared positive baseline period.")}</p>}
      </figcaption>
      {plotted.length > 0 ? <>
        <FullscreenChartArea title={title} ariaLabel={`${title}: ${plotted.map(item => item.label).join("; ")}.${scale === "indexed" ? ` ${data.baselinePeriod} = 100.` : ""}`}
          className="h-80 min-w-0 sm:h-96" fullscreenLegend={legend}>
          <DashboardTrendChart rows={chartRows} series={plotted.map(item => ({
            dataKey: item.key, label: item.label, color: item.color, dash: item.dash,
            dot: chartType === "bar" ? undefined : trendDots(data.rows, item, scale),
          }))} chartType={chartType} xKey="period" xLabel={t("Period")} xTickFormatter={periodLabel} yAxisWidth={60}
            yTickFormatter={value => (Math.abs(value) >= 1e12 ? scientificFormat : axisFormat).format(value)}
            yLabel={t(scale === "indexed" ? "Index" : "Actual value")} indexBaseline={scale === "indexed" ? 100 : undefined}
            animate={false} responsive showLegend={false}
            tooltip={{ filterNull: false, isAnimationActive: false, wrapperStyle: { pointerEvents: "auto", zIndex: 20 },
              content: ({ active, label }) => <IndexedTrendTooltip active={active} row={byPeriod.get(String(label))} series={plotted} scale={scale} chartType={chartType} /> }} />
        </FullscreenChartArea>
        {legend}
      </> : <p role="status" className="border-l-2 border-amber-500 py-2 pl-3 text-sm text-amber-900">{t("No actual values are available in this reporting window.")}</p>}
      {scale === "indexed" && data.excluded.length > 0 && <ul aria-label={t("Metrics not indexed")} className="space-y-2 text-xs text-amber-900">{data.excluded.map(item => <li key={item.key} className="break-words"><span className="font-medium">{item.label}</span>: {t("Not indexed: no positive baseline value in this reporting window.")}</li>)}</ul>}
    </figure>
  </section>
}
