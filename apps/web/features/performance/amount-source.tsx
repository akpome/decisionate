"use client"

import { useEffect, useState } from "react"
import { ChevronDown, Plus, RefreshCw, Trash2 } from "lucide-react"
import { SearchableSelect } from "@/components/searchable-select"
import { DatasetDimensionFilter } from "@/features/datasets/components/dimension-filter"
import type { CatalogDataset } from "@/features/relationships/types"
import type { DetectedCurrency } from "@/components/analysis-currency"
import { correlationRequest, getDatasetDimensions } from "@/lib/api"
import { blankAmount, maxSideSources, type AmountSelection } from "./types"

export const field = "mt-1 min-h-10 w-full min-w-0 rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-950 disabled:opacity-50"
const buttonBase = "inline-flex min-h-10 items-center justify-center gap-2 rounded-md border px-3 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
export const command = `${buttonBase} border-gray-300 bg-white`
export const primary = `${buttonBase} border-[var(--decisionate-brand-primary)] bg-[var(--decisionate-brand-primary)] text-[var(--decisionate-brand-primary-surface-text)] hover:opacity-90`
export type SourceContext = { userId: string; workspaceId?: string; rememberCurrency?: (dataset: CatalogDataset) => void; detectedCurrency?: DetectedCurrency }
type Catalog = { datasets: CatalogDataset[]; next_offset: number | null }

export function WrappingSelect({ label, value, options, onChange }: {
  label: string; value: string; options: { value: string; label: string }[]; onChange: (value: string) => void
}) {
  return <label className="block min-w-0 text-xs font-medium text-gray-600">{label}
    <span className="relative mt-1 block rounded-md focus-within:ring-2 focus-within:ring-blue-100">
      <select aria-label={label} className={`${field} peer block mt-0! opacity-0!`} value={value} onChange={event => onChange(event.target.value)}>
        {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
      <span aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center gap-2 rounded-md border border-gray-300 bg-white px-3 py-0.5 text-sm font-normal leading-4 text-gray-950 peer-focus:border-blue-600 peer-disabled:opacity-50">
        <span className="min-w-0 flex-1 break-words">{options.find(option => option.value === value)?.label}</span><ChevronDown size={16} className="shrink-0" />
      </span>
    </span>
  </label>
}

export function useAmountDataset(datasetId: number, { userId, workspaceId, rememberCurrency }: SourceContext) {
  const [dataset, setDataset] = useState<CatalogDataset | null>(null)
  const [error, setError] = useState("")
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    if (!datasetId) return
    const controller = new AbortController()
    void correlationRequest<Catalog>(userId, `/business-reports/catalog?dataset_id=${datasetId}`, { signal: controller.signal }, workspaceId)
      .then(data => {
        if (controller.signal.aborted) return
        if (!data.datasets[0] || data.datasets[0].error_code) throw new Error("Dataset details could not be loaded.")
        rememberCurrency?.(data.datasets[0])
        setDataset(data.datasets[0]); setError("")
      }).catch(failure => { if (!controller.signal.aborted) setError(failure.message) })
    return () => controller.abort()
  }, [datasetId, userId, workspaceId, revision, rememberCurrency])
  return { dataset: dataset?.dataset_id === datasetId ? dataset : null, error, retry: () => setRevision(value => value + 1) }
}

export function DatasetChoice({ label, value, selectedLabel, onChange, userId, workspaceId }: SourceContext & {
  label: string; value: number; selectedLabel?: string; onChange: (id: number) => void
}) {
  const [search, setSearch] = useState("")
  const [offset, setOffset] = useState(0)
  const [page, setPage] = useState<Catalog>({ datasets: [], next_offset: null })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const timer = setTimeout(() => {
      setLoading(true)
      void correlationRequest<Catalog>(userId, `/business-reports/catalog?metadata_only=true&offset=${offset}&search=${encodeURIComponent(search)}`, { signal: controller.signal }, workspaceId)
        .then(data => { if (!controller.signal.aborted) { setPage(previous => ({ ...data, datasets: offset ? [...previous.datasets, ...data.datasets] : data.datasets })); setError("") } })
        .catch(failure => { if (!controller.signal.aborted) setError(failure.message) })
        .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    }, search ? 200 : 0)
    return () => { clearTimeout(timer); controller.abort() }
  }, [userId, workspaceId, search, offset, revision])
  return <SearchableSelect label={label} value={value ? String(value) : null} selectedLabel={selectedLabel}
    options={page.datasets.map(item => ({ value: String(item.dataset_id), label: item.dataset_label }))} loading={loading}
    placeholder="Choose or search datasets" onSearchChange={text => { setSearch(text); setOffset(0) }} onChange={id => onChange(Number(id))}
    footer={error ? <div role="alert" className="text-sm text-red-700">{error}<button type="button" title="Retry datasets" aria-label="Retry datasets" className={command} onClick={() => setRevision(value => value + 1)}><RefreshCw size={16} /></button></div>
      : page.next_offset !== null ? <button type="button" className={command} disabled={loading} onClick={() => setOffset(page.next_offset!)}>Load more datasets</button> : null} />
}

export function AmountChoice({ label, value, dataset, onChange }: {
  label: string; value: string; dataset: CatalogDataset | null; onChange: (key: string) => void
}) {
  const metrics = dataset?.metrics.filter(metric => ["currency", "number"].includes(metric.unit) && ["sum", "policy"].includes(metric.aggregation)) || []
  return <label className="block min-w-0 text-xs font-medium text-gray-600">{label}<select aria-label={label} required className={field} value={value} disabled={!dataset} onChange={event => onChange(event.target.value)}>
    <option value="">{dataset && !metrics.length ? "No eligible money columns" : "Choose a column"}</option>
    {metrics.map(metric => <option key={metric.metric_key} value={metric.metric_key}>{metric.label}</option>)}
  </select></label>
}

export function SourceDetails({ value, dataset, onChange, context, scheduled, dateLabel = "Date column" }: {
  value: AmountSelection; dataset: CatalogDataset | null; onChange: (value: AmountSelection) => void; context: SourceContext
  scheduled?: boolean; dateLabel?: string
}) {
  const dateColumn = value.date_column || dataset?.date_columns[0] || ""
  return <div className="grid min-w-0 items-start gap-4 md:grid-cols-2">
    <div className={`grid min-w-0 gap-4 ${scheduled ? "" : "sm:grid-cols-2"}`}>
      <label className="text-xs font-medium text-gray-600">{dateLabel}<select aria-label={dateLabel} className={field} value={dateColumn} onChange={event => onChange({ ...value, date_column: event.target.value })}>
        {!dateColumn && <option value="">Choose a date column</option>}{dataset?.date_columns.map(column => <option key={column}>{column}</option>)}
      </select></label>
      {!scheduled && <label className="text-xs font-medium text-gray-600">Records contain<select aria-label="Records contain" className={field} value={value.records} onChange={event => onChange({ ...value, date_column: dateColumn, records: event.target.value as AmountSelection["records"] })}>
        <option value="daily">Daily totals</option><option value="monthly">Monthly totals</option><option value="transactions">Individual transactions</option>
      </select></label>}
    </div>
    <DatasetDimensionFilter embedded singleValue datasetId={value.dataset_id} {...context} value={value.dimension_filter} onChange={dimension_filter => onChange({ ...value, date_column: dateColumn, dimension_filter })} />
  </div>
}

function AmountSource({ label, number, value, onChange, context, scheduled }: {
  label: string; number?: number; value: AmountSelection; onChange: (value: AmountSelection) => void; context: SourceContext; scheduled?: boolean
}) {
  const { dataset, error, retry } = useAmountDataset(value.dataset_id, context)
  const suffix = number === undefined ? "" : ` ${number}`
  return <div className="min-w-0 space-y-3">
    <div className="grid min-w-0 gap-4 sm:grid-cols-2"><DatasetChoice {...context} label={`${label} dataset${suffix}`} value={value.dataset_id} selectedLabel={dataset?.dataset_label} onChange={dataset_id => onChange({ ...blankAmount(scheduled ? "transactions" : "daily"), dataset_id })} />
      <AmountChoice label={`${label} column${suffix}`} dataset={dataset} value={value.metric_key} onChange={metric_key => onChange({ ...value, metric_key, date_column: value.date_column || dataset?.date_columns[0] || "" })} /></div>
    {value.dataset_id > 0 && <details className="text-sm"><summary className="min-h-10 cursor-pointer content-center text-gray-600">Dates and filters{value.dimension_filter ? ` / ${value.dimension_filter.values.join(", ")}` : ""}</summary>
      <SourceDetails context={context} value={value} dataset={dataset} onChange={onChange} scheduled={scheduled} dateLabel={`${label} date column${suffix}`} /></details>}
    {error && <div role="alert" className="text-sm text-red-700">{error} <button type="button" className={command} onClick={retry}><RefreshCw size={16} />Retry</button></div>}
  </div>
}

export function AmountSources({ label, sources, onChange, context, scheduled, limit = maxSideSources }: {
  label: string; sources: AmountSelection[]; onChange: (sources: AmountSelection[]) => void
  context: SourceContext; scheduled?: boolean; limit?: number
}) {
  return <section aria-label={`${label} sources`} className="min-w-0 space-y-3">
    <h4 className="text-sm font-semibold">{label} sources</h4>
    {sources.map((value, index) => <div key={index} className="flex min-w-0 items-start gap-2 border-b border-gray-100 pb-3">
      <div className="min-w-0 flex-1">
        <AmountSource label={label} number={sources.length > 1 ? index + 1 : undefined} context={context}
          value={value} scheduled={scheduled} onChange={amount => onChange(sources.map((item, at) => at === index ? amount : item))} />
      </div>
      {sources.length > 1 && <button type="button" className={`${command} mt-5 shrink-0`}
        aria-label={`Remove ${label.toLowerCase()} source ${index + 1}`} title={`Remove ${label.toLowerCase()} source ${index + 1}`}
        onClick={() => onChange(sources.filter((_, at) => at !== index))}><Trash2 size={16} /></button>}
    </div>)}
    {limit > 1 && <button type="button" className={command} disabled={sources.length >= limit}
      onClick={() => onChange([...sources, blankAmount(scheduled ? "transactions" : "daily")])}><Plus size={16} />Add {label.toLowerCase()} source</button>}
  </section>
}

export function GroupChoice({ datasetId, value, onChange, context, requireChannel = false }: {
  datasetId: number; value: string | null; onChange: (value: string | null) => void; context: SourceContext; requireChannel?: boolean
}) {
  const [state, setState] = useState<{ id: number; columns: { column: string; label: string }[] }>({ id: 0, columns: [] })
  const [error, setError] = useState("")
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    if (!datasetId) return
    const controller = new AbortController()
    void getDatasetDimensions(datasetId, context.userId, context.workspaceId, { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) { setState({ id: datasetId, columns: data.columns }); setError("") } })
      .catch(failure => { if (!controller.signal.aborted) setError(failure.message) })
    return () => controller.abort()
  }, [datasetId, context.userId, context.workspaceId, revision])
  return <div><label className="block text-xs font-medium text-gray-600">Show separate results for<select aria-label="Show separate results for" className={field} value={value || ""} disabled={!datasetId} onChange={event => onChange(event.target.value || null)}>
    <option value="">{requireChannel ? "Choose a channel column" : "All records combined"}</option>{state.id === datasetId && state.columns.map(column => <option key={column.column} value={column.column}>{column.label}</option>)}
  </select></label>{error && <p role="alert" className="text-sm text-red-700">{error} <button type="button" className={command} onClick={() => setRevision(value => value + 1)}>Retry</button></p>}</div>
}
