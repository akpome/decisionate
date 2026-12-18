"use client"

import Link from "next/link"
import { useEffect, useState } from "react"
import { SearchableSelect } from "@/components/searchable-select"
import { getDatasets, type DatasetSummary } from "@/lib/api"
import { command, field, type SourceContext } from "./amount-source"
import type { ProductSalesCoverage, ProductSalesDefinition, RetentionDefinition } from "./types"

type LinkedSetup = ProductSalesDefinition | RetentionDefinition
type LinkContract = {
  entity_type: "product" | "customer"
  entity_history: {
    metric_totals?: { name: string; unit: string; currency: string | null }[]
    date_columns: Record<string, string | null>
    fields: { column: string }[]
    purchase_columns?: Record<string, string[]>
  }
}

function contractFor(dataset: DatasetSummary) {
  if (dataset.source_type !== "entity_matching") return null
  try {
    const config = JSON.parse(dataset.source_config ?? "{}") as LinkContract
    return config?.entity_history?.date_columns ? config : null
  } catch { return null }
}

export function LinkedAnalysisSetup({ value, onChange, context, coverage, coverageError, retryCoverage }: {
  value: LinkedSetup; onChange: (definition: LinkedSetup) => void; context: SourceContext
  coverage?: ProductSalesCoverage; coverageError?: string; retryCoverage?: () => void
}) {
  const [datasets, setDatasets] = useState<DatasetSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let current = true
    void getDatasets(context.userId, context.workspaceId).then(items => {
      if (current) { setDatasets(items); setError("") }
    }).catch(() => { if (current) setError("Linked datasets could not be loaded.") })
      .finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [context.userId, context.workspaceId, revision])
  const product = value.kind === "product_sales"
  const links = datasets.flatMap(dataset => {
    const contract = contractFor(dataset)
    return contract?.entity_type === (product ? "product" : "customer") ? [{ dataset, contract }] : []
  })
  const selected = links.find(item => item.dataset.id === value.source.dataset_id)
  const history = selected?.contract.entity_history
  const orderSources = Object.entries(history?.date_columns ?? {})
  function chooseLinked(id: string) {
    const source = { dataset_id: Number(id), date_column: "record_date" }
    if (source.dataset_id === value.source.dataset_id) return
    if (value.kind === "product_sales") {
      const totals = links.find(item => item.dataset.id === source.dataset_id)?.contract.entity_history.metric_totals
      onChange({ ...value, source, total_name: totals?.length === 1 ? totals[0].name : "", date_range: { start: "", end: "" } })
    } else {
      onChange({ ...value, source, customer_column: undefined, order_column: undefined, linked_order_columns: {} })
    }
  }
  return <section className="min-w-0 space-y-4">
    <div className="grid min-w-0 items-end gap-3 md:grid-cols-2">
      <SearchableSelect label={product ? "Linked products" : "Linked customers"} value={value.source.dataset_id ? String(value.source.dataset_id) : null}
        onChange={chooseLinked} options={links.map(({ dataset }) => ({ value: String(dataset.id), label: dataset.file_name }))} loading={loading}
        placeholder={product ? "Choose linked products" : "Choose linked customers"} />
      <Link className={`${command} w-fit`} href={`/datasets/entity-matching?for=${value.kind}`}>{product ? "Match product datasets" : "Match customer datasets"}</Link>
    </div>
    {error && <p role="alert" className="text-sm text-red-700">{error} <button type="button" className={command} onClick={() => { setLoading(true); setRevision(current => current + 1) }}>Retry</button></p>}
    {product && <label className="block max-w-md text-xs font-medium text-gray-600">Rank products by
      <select className={field} disabled={!history?.metric_totals?.length} value={value.total_name} onChange={event => onChange({ ...value, total_name: event.target.value })}>
        <option value="">Choose a combined sales measure</option>
        {history?.metric_totals?.map(metric => <option key={metric.name} value={metric.name}>{metric.name}{metric.currency ? ` (${metric.currency})` : ""}</option>)}
      </select>
    </label>}
    {product && selected && !history?.metric_totals?.length && <p role="status" className="text-sm text-amber-800">This older match has no combined sales measure. Use Match product datasets to rebuild it with a sales column from each source.</p>}
    {product && coverageError && <p role="alert" className="text-sm text-red-700">{coverageError} <button type="button" className={command} onClick={retryCoverage}>Retry</button></p>}
    {product && coverage && <div className="space-y-2 text-sm">
      <p className="font-medium">Recorded dates by source</p>
      <dl className="grid gap-x-6 gap-y-1 text-gray-600 sm:grid-cols-[minmax(0,auto)_1fr]">
        {coverage.sources.map(source => <div key={source.id} className="contents">
          <dt className="break-words">{source.name}</dt>
          <dd>{source.start && source.end ? `${source.start} to ${source.end}` : "No usable dates"}{source.invalid_dates > 0 ? ` (${source.invalid_dates} invalid dates)` : ""}</dd>
        </div>)}
      </dl>
      {coverage.suggested_range ? <div className="flex flex-wrap items-center gap-3">
        <p className="text-gray-600">Suggested comparison: {coverage.suggested_range.start} to {coverage.suggested_range.end}</p>
        <button type="button" className={command} onClick={() => onChange({ ...value, date_range: coverage.suggested_range! })}>Use available dates</button>
      </div> : <p className="text-amber-800">No shared recorded date range is available. Review each source before choosing dates.</p>}
    </div>}
    {!product && orderSources.length > 0 && <div className="grid min-w-0 gap-3 md:grid-cols-2">{orderSources.map(([id, date]) => {
      const prefix = `source_${id}__`
      const label = datasets.find(dataset => String(dataset.id) === id)?.file_name ?? `Dataset #${id}`
      return <label key={id} className="min-w-0 break-words text-xs font-medium text-gray-600">Purchase ID in {label}
        <select className={field} required value={value.linked_order_columns?.[id] ?? ""} onChange={event => {
          const columns = Object.fromEntries(orderSources.map(([source]) => [source, value.linked_order_columns?.[source] ?? ""]))
          onChange({ ...value, linked_order_columns: { ...columns, [id]: event.target.value } })
        }}>
          <option value="">Choose a purchase ID</option>
          {(history?.purchase_columns?.[id] ?? history?.fields.map(item => item.column).filter(column => column.startsWith(prefix) && column !== prefix + date))?.map(column =>
            <option key={column} value={column}>{column.slice(prefix.length)}</option>)}
        </select></label>
    })}</div>}
    <div className="grid min-w-0 gap-3 sm:grid-cols-3">
      <label className="text-xs font-medium text-gray-600">{product ? "From" : "First recorded purchases from"}<input className={field} type="date" required value={value.date_range.start} onChange={event => onChange({ ...value, date_range: { ...value.date_range, start: event.target.value } })} /></label>
      <label className="text-xs font-medium text-gray-600">{product ? "To" : "History through"}<input className={field} type="date" required min={value.date_range.start} value={value.date_range.end} onChange={event => onChange({ ...value, date_range: { ...value.date_range, end: event.target.value } })} /></label>
      {!product && <label className="text-xs font-medium text-gray-600">Time to buy again<select className={field} value={value.return_days} onChange={event => onChange({ ...value, return_days: Number(event.target.value) as RetentionDefinition["return_days"] })}>{[30, 60, 90].map(days => <option key={days} value={days}>{days} days</option>)}</select></label>}
    </div>
  </section>
}
