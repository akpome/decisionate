"use client"

import Link from "next/link"
import { useEffect, useRef, useState } from "react"
import { CartesianGrid, Line, LineChart, Tooltip, XAxis, YAxis } from "recharts"
import { money } from "./performance-results"
import type { GrowthResult, ProductSalesDefinition } from "./types"

export function ProductSalesResults({ result, sales }: { result: GrowthResult; sales: NonNullable<GrowthResult["product_sales"]> }) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [trendSource, setTrendSource] = useState("")
  const detail = useRef<HTMLElement>(null)
  const selected = sales.products.find(product => product.id === selectedId)
  useEffect(() => { if (selected) detail.current?.scrollIntoView({ block: "nearest" }) }, [selected])
  const measure = (value: number) => sales.currency ? money(value, sales.currency) : value.toLocaleString(undefined, { maximumFractionDigits: 2 })
  const visibleTotals = {
    combined: sales.products.reduce((sum, product) => sum + product.total, 0),
    source_values: Object.fromEntries(sales.sources.flatMap(source => {
      const amounts = sales.products.flatMap(product => product.source_values[source.id] == null ? [] : [product.source_values[source.id]])
      return amounts.length ? [[source.id, amounts.reduce((sum, amount) => sum + amount, 0)]] : []
    })),
  }
  const truncated = sales.ranked_count > sales.products.length
  // Older saved results contain only the displayed products. Do not imply
  // that their subtotal includes any products missing from the snapshot.
  const totalRows = truncated
    ? [{ label: "Subtotal (shown products)", ...visibleTotals }, ...(sales.totals ? [{ label: "Total (all ranked products)", ...sales.totals }] : [])]
    : [{ label: "Total", ...(sales.totals ?? visibleTotals) }]
  const definition = result.definition as ProductSalesDefinition
  const trend = selected?.trend.map(point => ({ date: point.date, value: trendSource ? point.source_values[trendSource] ?? null : point.value })) ?? []
  const trendValues = trend.filter(point => point.value !== null)
  return <div className="min-w-0 space-y-5" aria-label="Product sales results">
    <section className="border-b border-gray-200 pb-4">
      <p className="mb-2 text-sm text-gray-600">{result.period.start} to {result.period.end}{sales.currency && ` / ${sales.currency}`}</p>
      <h2 className="break-words text-xl font-semibold">{result.headline}</h2>
      <p className="mt-2 text-sm text-gray-700">{result.next_action}</p>
    </section>
    {sales.warnings.length > 0 && <ul className="space-y-1 border-l-2 border-amber-400 pl-3 text-sm text-amber-900" aria-label="Record checks">{sales.warnings.map(warning => <li key={warning}>{warning}</li>)}</ul>}
    <section aria-label="Ranked products" className="min-w-0 space-y-2">
      <h3 className="text-sm font-semibold">Products by {sales.metric_name}</h3>
      {truncated && <p className="text-xs text-gray-600">Showing {sales.products.length} of {sales.ranked_count.toLocaleString()} ranked products</p>}
      <div className="max-h-[30rem] overflow-auto border-y border-gray-200" tabIndex={0} role="region" aria-label="Product ranking table">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-gray-50"><tr><th scope="col" className="px-3 py-2 text-left">Product</th><th scope="col" className="px-3 py-2 text-right">Combined</th>
            {sales.sources.map(source => <th scope="col" className="min-w-28 max-w-48 break-words px-3 py-2 text-right" key={source.id}>{source.name}</th>)}</tr></thead>
          <tbody>{sales.products.map(product => <tr key={product.id} className="border-t border-gray-100">
            <th scope="row" className="min-w-32 max-w-60 break-words px-3 py-2 text-left"><button type="button" aria-expanded={selectedId === product.id} aria-controls="product-sales-details" className="text-left font-medium text-blue-700 underline-offset-2 hover:underline" onClick={() => setSelectedId(id => id === product.id ? null : product.id)}>{product.name}</button></th>
            <td className="whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums">{measure(product.total)}</td>
            {sales.sources.map(source => <td key={source.id} className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
              {product.source_values[source.id] == null ? <span className="text-gray-600">No record</span> : measure(product.source_values[source.id])}
            </td>)}
          </tr>)}</tbody>
          <tfoot className="border-t-2 border-gray-200 bg-gray-50 font-semibold">
            {totalRows.map(row => <tr key={row.label}>
              <th scope="row" className="px-3 py-3 text-left">{row.label}</th>
              <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">{measure(row.combined)}</td>
              {sales.sources.map(source => <td key={source.id} className="whitespace-nowrap px-3 py-3 text-right tabular-nums">
                {row.source_values[source.id] == null ? <span className="font-normal text-gray-600">No record</span> : measure(row.source_values[source.id])}
              </td>)}
            </tr>)}
          </tfoot>
        </table>
      </div>
    </section>
    {selected && <section id="product-sales-details" ref={detail} aria-label={`Sales details for ${selected.name}`} className="min-w-0 space-y-3 border-y border-gray-200 py-4">
      <h3 className="break-words font-semibold">{selected.name}</h3>
      <div className="flex flex-wrap items-end justify-between gap-2"><h4 className="text-sm font-medium">{sales.metric_name} by {sales.grain}</h4>
        <label className="text-xs">Trend source<select value={trendSource} onChange={event => setTrendSource(event.target.value)} className="ml-2 rounded-md border border-gray-300 bg-white px-2 py-1 text-sm"><option value="">Combined</option>{sales.sources.map(source => <option key={source.id} value={source.id}>{source.name}</option>)}</select></label></div>
      {trendValues.length > 1 ? <div className="min-w-0 w-full"><LineChart responsive style={{ width: "100%", height: 240 }} data={trend}>
        <CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="date" tick={{ fontSize: 11 }} minTickGap={36} /><YAxis width={62} tick={{ fontSize: 11 }} />
        <Tooltip formatter={value => [measure(Number(value)), sales.metric_name]} /><Line dataKey="value" stroke="#2563eb" strokeWidth={2} dot={{ r: 2 }} isAnimationActive={false} />
      </LineChart></div> : <p className="text-sm">{trendValues[0]?.value != null ? `${trendValues[0].date}: ${measure(trendValues[0].value)}` : "No recorded sales from this source."}</p>}
      <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-sm font-medium">Recent source rows</h4><Link href={`/datasets/${definition.source.dataset_id}`} className="text-sm text-blue-700 underline">Open linked dataset</Link></div>
      <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b"><th className="p-2">Date</th><th className="p-2">Source</th><th className="p-2">Row</th><th className="p-2">{sales.metric_name}</th></tr></thead>
        <tbody>{selected.records.map(record => <tr key={`${record.source}:${record.row}`} className="border-b"><td className="whitespace-nowrap p-2">{record.date}</td><td className="p-2">{record.source}</td><td className="p-2">{record.row}</td><td className="whitespace-nowrap p-2 tabular-nums">{measure(record.value)}</td></tr>)}</tbody></table></div>
    </section>}
    <details className="text-sm"><summary className="cursor-pointer font-medium">What is included</summary><ul className="list-disc space-y-1 py-2 pl-5 text-gray-600">{result.limitations.map(note => <li key={note}>{note}</li>)}</ul></details>
  </div>
}
