"use client"

import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, Tooltip, XAxis, YAxis } from "recharts"
import { MetricBar } from "@/components/charts/metric-bar"
import { money } from "./performance-results"
import type { GrowthResult, ValueFormat } from "./types"

const cashGroups = [
  { label: "Original schedule", keys: ["baseline_incoming", "baseline_outgoing", "baseline"] },
  { label: "With adjustments", keys: ["incoming", "outgoing", "balance"] },
] as const
const cashColumnLabels = ["Money in", "Money out", "Closing cash"] as const
const cashColumns: GrowthResult["columns"] = [
  { key: "name", label: "Week starting", format: "text" },
  ...cashGroups.flatMap(group => group.keys.map((key, index) => ({ key, label: cashColumnLabels[index], format: "money" as const }))),
]

export function GrowthResults({ result }: { result: GrowthResult }) {
  const cash = result.definition.kind === "cashflow" ? result.definition : null
  const currency = cash?.currency
  function format(value: unknown, style: ValueFormat) {
    if (value == null) return "Not yet available"
    if (typeof value !== "number") return String(value)
    if (style === "money" && currency) return money(value, currency)
    if (style === "percent") return `${value.toFixed(result.definition.kind === "conversion" ? 2 : 1)}%`
    return value.toLocaleString("en")
  }
  const chart = result.chart, points = chart?.points || [], shown = points.slice(0, 12)
  const max = Math.max(1, ...points.map(point => point.value))
  const columns = cash ? cashColumns : result.columns
  const missingOriginalAmounts = cash && result.rows.some(row => row.baseline_incoming == null || row.baseline_outgoing == null)
  return <div className="min-w-0 space-y-6" aria-label="Comparison results">
    <section className="border-b border-gray-200 pb-5">
      <p className="mb-2 text-sm text-gray-600">{result.period.start} to {result.period.end}{cash ? ` / ${currency}` : ""}</p>
      <h2 className="break-words text-xl font-semibold">{result.headline}</h2>
      <p className="mt-3 text-sm text-gray-700">{result.next_action}</p>
    </section>
    {!!result.highlights.length && <dl className="grid gap-5 border-b border-gray-200 pb-5 sm:grid-cols-2 lg:grid-cols-4">{result.highlights.map(item => <div className="min-w-0" key={item.label}>
      <dt className="text-sm text-gray-600">{item.label}</dt><dd className="mt-1 break-words text-xl font-semibold tabular-nums">{format(item.value, item.format)}</dd>
    </div>)}</dl>}
    {chart && points.length > 0 && <figure className="min-w-0 space-y-4" aria-label={cash ? "Closing cash by week" : chart.label}>
      <figcaption className="text-sm font-semibold">{cash ? "Closing cash by week" : chart.label}{!cash && points.length > shown.length ? " / first 12 groups" : ""}</figcaption>
      {cash ? <div className="min-w-0 w-full">
        <LineChart responsive style={{ width: "100%", height: 288 }} data={points} margin={{ top: 8, right: 12, bottom: 8, left: 4 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="name" tick={{ fontSize: 11 }} minTickGap={40} tickFormatter={value => String(value).slice(5)} />
          <YAxis width={64} tick={{ fontSize: 11 }} tickFormatter={value => Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(Number(value))} />
          <Tooltip formatter={value => money(Number(value), cash.currency)} labelFormatter={label => `Week starting ${label}`} /><Legend />
          <ReferenceLine y={cash.reserve} stroke="#b45309" strokeDasharray="4 4" />
          <Line name={cashGroups[1].label} dataKey="value" stroke="#2563eb" strokeWidth={2} dot={false} isAnimationActive={false} />
          <Line name={cashGroups[0].label} dataKey="baseline" stroke="#059669" strokeWidth={2} strokeDasharray="5 3" dot={false} isAnimationActive={false} />
        </LineChart>
        <p className="text-xs text-amber-900">Minimum cash: {money(cash.reserve, cash.currency)}</p>
      </div> : <div className="max-w-4xl space-y-4">{shown.map((point, index) => <div key={`${point.name}:${index}`} className="space-y-1.5">
        <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-sm"><span className="min-w-0 break-words">{point.name}</span><span className="font-semibold tabular-nums">{format(point.value, chart.format)}</span></div>
        <MetricBar value={point.value} max={chart.format === "percent" ? 100 : max} color="var(--color-emerald-600)" radius={2} />
      </div>)}</div>}
    </figure>}
    {result.rows.length > 0 && <div className="min-w-0 space-y-2">
      {cash && <p className="text-sm">Starting cash for both: <strong className="tabular-nums">{money(cash.opening_balance, cash.currency)}</strong></p>}
      {missingOriginalAmounts && <p className="text-xs text-gray-600">The original money in and out were not saved in this result. Preview again to see them.</p>}
      <div className="overflow-x-auto border-y border-gray-200" tabIndex={0} role="region" aria-label="Detailed results">
      <table className={`w-full text-left text-sm ${cash ? "min-w-[920px]" : "min-w-[640px]"}`}><caption className="sr-only">{result.name}</caption>
        {cash && <><colgroup span={1} />{cashGroups.map(group => <colgroup key={group.label} span={group.keys.length} />)}<colgroup span={1} /></>}
        <thead className="bg-gray-50">{cash ? <>
          <tr><th rowSpan={2} scope="col" className="px-3 py-3 font-medium">Week starting</th>
            {cashGroups.map((group, index) => <th key={group.label} colSpan={group.keys.length} scope="colgroup" className={`border-l border-gray-200 px-3 pt-3 font-semibold ${index === 0 ? "text-emerald-800" : "text-blue-800"}`}>{group.label}</th>)}
            <th rowSpan={2} scope="col" className="px-3 py-3 font-medium">Record checks</th></tr>
          <tr>{columns.slice(1).map((column, index) => <th key={column.key} scope="col" className={`whitespace-nowrap px-3 py-2 text-right font-medium ${index % 3 === 0 ? "border-l border-gray-200" : ""}`}>{column.label}</th>)}</tr>
        </> : <tr>{columns.map(column => <th key={column.key} scope="col" className="whitespace-nowrap px-3 py-3 font-medium">{column.label}</th>)}<th scope="col" className="px-3 py-3 font-medium">Record checks</th></tr>}</thead>
        <tbody>{result.rows.map((row, index) => <tr key={`${row.name}:${index}`} className="border-t border-gray-100 align-top">
          {columns.map((column, at) => at === 0 ? <th key={column.key} scope="row" className="min-w-32 max-w-60 break-words px-3 py-4 font-medium">{format(row[column.key], column.format)}</th>
            : <td key={column.key} className={`whitespace-nowrap px-3 py-4 tabular-nums ${cash ? "text-right" : ""} ${cash && (at === 1 || at === 4) ? "border-l border-gray-200" : ""} ${cash && (at === 3 || at === 6) ? "font-semibold" : ""} ${typeof row[column.key] === "number" && Number(row[column.key]) < 0 ? "text-rose-700" : ""}`}>
              {cash && row[column.key] == null ? "Not saved" : format(row[column.key], column.format)}</td>)}
          <td className="min-w-48 max-w-96 px-3 py-4 text-xs leading-5">{row.issues.length ? <ul className="space-y-2 text-amber-900">{row.issues.map(issue => <li key={issue}>{issue}</li>)}</ul> : row.ready ? "Complete for the selected records" : "More follow-up is needed"}</td>
        </tr>)}</tbody>
      </table>
      </div>
    </div>}
    {Boolean(result.retention_paths?.length) && <section className="space-y-2" aria-label="Where customers bought again">
      <h3 className="text-sm font-semibold">Where customers bought again</h3>
      <div className="overflow-x-auto"><table className="w-full text-left text-sm">
        <thead><tr className="border-b bg-gray-50"><th className="p-2">First purchase source</th><th className="p-2">Next purchase source</th><th className="p-2">Customers</th></tr></thead>
        <tbody>{result.retention_paths?.map(path => <tr className="border-b" key={JSON.stringify([path.first, path.next])}><td className="break-words p-2">{path.first}</td><td className="break-words p-2">{path.next}</td><td className="p-2 tabular-nums">{path.count.toLocaleString()}</td></tr>)}</tbody>
      </table></div>
    </section>}
    <details className="border-b border-gray-200 pb-4 text-sm"><summary className="cursor-pointer py-2 font-medium">What is included</summary>
      <ul className="list-disc space-y-2 py-3 pl-5 text-gray-600">{result.limitations.map(text => <li key={text}>{text}</li>)}</ul>
      <p className="text-xs text-gray-500">Calculated {result.generated_at.slice(0, 10)}. {result.analysis_id ? "Saved report; source updates do not change it." : "Unsaved preview."}</p>
    </details>
  </div>
}
