"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"
import { Maximize2, X } from "lucide-react"
import { Area, Bar, CartesianGrid, ComposedChart, Legend, Line, ReferenceLine, Tooltip, XAxis, YAxis, type LineProps, type TooltipProps } from "recharts"

type ChartRow = Record<string, string | number | Date | null | undefined>
export type TrendChartType = "line" | "bar" | "area"
type ChartSeries = { dataKey: string; label: string; color: string; dash?: string; dot?: LineProps["dot"] }

export function indexDashboardChartRows(rows: ChartRow[], keys: string[], xKey: string) {
  const baselines = keys.map(key => rows.find(row => typeof row[key] === "number" && Number.isFinite(row[key]) && row[key] !== 0)?.[key])
  return rows.map(row => {
    const indexed: ChartRow = { [xKey]: row[xKey] }
    keys.forEach((key, i) => {
      const baseline = baselines[i]
      const value = row[key]
      const ratio = typeof value === "number" && typeof baseline === "number" ? value / baseline * 100 : NaN
      indexed[key] = Number.isFinite(ratio) ? ratio : null
    })
    return indexed
  })
}

export function DashboardTrendChart({
  rows, series, chartType, xKey, xLabel, margin = { top: 0, right: 32, left: 8, bottom: 42 }, yAxisWidth = 70,
  target = 0, extendTargetDomain = false, animate = true, responsive = false, showLegend = true,
  xTickFormatter, yTickFormatter, yLabel, tooltip, indexBaseline,
}: {
  rows: ChartRow[]
  series: ChartSeries[]
  chartType: TrendChartType
  xKey: string
  xLabel: string
  margin?: { top: number; right: number; left: number; bottom: number }
  yAxisWidth?: number
  target?: number
  extendTargetDomain?: boolean
  animate?: boolean
  responsive?: boolean
  showLegend?: boolean
  xTickFormatter?: (value: string) => string
  yTickFormatter?: (value: number) => string
  yLabel?: string
  tooltip?: TooltipProps
  indexBaseline?: number
}) {
  return (
    <ComposedChart data={rows} margin={margin} responsive={responsive} barGap={chartType === "bar" && series.length > 5 ? 0 : undefined}
      style={responsive ? { width: "100%", height: "100%" } : undefined} accessibilityLayer>
      <CartesianGrid strokeDasharray="3 3" />
      <XAxis dataKey={xKey} angle={-35} textAnchor="end" height={48} tickLine={false} tickMargin={8} tickFormatter={xTickFormatter}
        label={{ value: xLabel, position: "insideBottom", offset: -28, style: { fill: "#6b7280", fontSize: 10 } }} />
      <YAxis width={yAxisWidth} tickLine={false} tickFormatter={yTickFormatter}
        label={yLabel ? { value: yLabel, angle: -90, position: "insideLeft", style: { fill: "var(--color-gray-600)", fontSize: 11 } } : undefined}
        domain={chartType === "bar" ? [min => Math.min(0, min), max => Math.max(0, max)] : ["auto", "auto"]} />
      <Tooltip formatter={value => typeof value === "number" ? value.toLocaleString(undefined, { maximumFractionDigits: 2 }) : value} {...tooltip} />
      {showLegend && <Legend verticalAlign="top" wrapperStyle={{ overflowWrap: "anywhere", paddingRight: 34 }} />}
      {target > 0 && <ReferenceLine y={target} ifOverflow={extendTargetDomain ? "extendDomain" : "discard"}
        stroke="var(--decisionate-brand-primary)" strokeDasharray="4 4"
        label={{ value: "Target", position: "insideTopRight", fill: "var(--decisionate-brand-primary)", fontSize: 12 }} />}
      {indexBaseline !== undefined && <ReferenceLine y={indexBaseline} stroke="var(--color-gray-500)" strokeDasharray="4 4" ifOverflow="extendDomain"
        label={{ value: String(indexBaseline), position: "insideTopRight", style: { fontSize: 11, fill: "var(--color-gray-600)" } }} />}
      {series.map(({ dataKey, label, color, dash, dot }, i) => {
        const props = { dataKey, name: label, isAnimationActive: animate }
        if (chartType === "bar") return <Bar key={dataKey} {...props} fill={color} radius={[8, 8, 0, 0]} />
        const pointStyle = dot ?? (rows.some((row, j) =>
          typeof row[dataKey] === "number" && rows[j - 1]?.[dataKey] == null && rows[j + 1]?.[dataKey] == null) ? { r: 2 } : false)
        const curve = { ...props, type: "monotone" as const, stroke: color, strokeDasharray: dash, dot: pointStyle, connectNulls: false }
        return chartType === "area"
          ? <Area key={dataKey} {...curve} fill={color} strokeWidth={i === 0 ? 4 : 3} fillOpacity={i === 0 ? 0.18 : 0.1} />
          : <Line key={dataKey} {...curve} strokeWidth={i === 0 ? 5 : 4} activeDot={{ r: 7 }} />
      })}
    </ComposedChart>
  )
}

export function FullscreenChartArea({
  title,
  ariaLabel,
  className,
  fullscreenLegend,
  children,
}: {
  title: string
  ariaLabel: string
  className: string
  fullscreenLegend?: ReactNode
  children: ReactNode
}) {
  const [isFullscreen, setIsFullscreen] =
    useState(false)
  const expandButton = useRef<HTMLButtonElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)

  useEffect(() => {
    if (!isFullscreen) {
      if (restoreFocus.current) expandButton.current?.focus()
      restoreFocus.current = false
      return
    }

    closeButton.current?.focus()
    const previousOverflow =
      document.body.style.overflow
    document.body.style.overflow = "hidden"

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setIsFullscreen(false)
      }
    }

    window.addEventListener("keydown", handleKeyDown)

    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener("keydown", handleKeyDown)
    }
  }, [isFullscreen])

  return (
    <>
      <div className={`relative ${className}`}>
        {!isFullscreen && (
          <button
            ref={expandButton}
            type="button"
            onClick={() => { restoreFocus.current = true; setIsFullscreen(true) }}
            title={`View ${title} full screen`}
            aria-label={`View ${title} full screen`}
            className="dashboard-print-hidden absolute right-2 top-2 z-10 inline-flex h-8 w-8 items-center justify-center rounded-md border border-gray-200 bg-white/95 text-gray-500 shadow-sm transition hover:bg-white hover:text-gray-900 print:hidden"
          >
            <Maximize2 size={15} />
          </button>
        )}

        {!isFullscreen && <div className="absolute inset-0" role="group" aria-label={ariaLabel}>{children}</div>}
      </div>

      {isFullscreen && (
        <div
          className="dashboard-print-hidden fixed inset-0 z-[80] flex items-center justify-center bg-gray-950/60 p-3 sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-label={`${title} full screen chart`}
          onMouseDown={event => {
            if (event.target === event.currentTarget) {
              setIsFullscreen(false)
            }
          }}
        >
          <div className="flex h-full w-full max-w-[96rem] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
            <div className="flex shrink-0 items-start justify-between gap-4 border-b border-gray-200 px-4 py-3 sm:px-6 sm:py-4">
              <h2 className="truncate text-base font-semibold text-gray-950 sm:text-lg">
                {title}
              </h2>

              <button
                ref={closeButton}
                type="button"
                onClick={() => setIsFullscreen(false)}
                title="Close full screen chart"
                aria-label="Close full screen chart"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-gray-200 text-gray-500 transition hover:bg-gray-50 hover:text-gray-900"
              >
                <X size={18} />
              </button>
            </div>

            {fullscreenLegend && <div className="max-h-[25%] shrink-0 overflow-auto border-b border-gray-200 px-4 py-3 sm:px-6">{fullscreenLegend}</div>}
            <div className="min-h-0 flex-1 p-4 sm:p-8">
              <div className="h-full min-h-0 w-full" role="group" aria-label={ariaLabel}>
                {children}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
