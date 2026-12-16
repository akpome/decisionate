"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { GitMerge, LoaderCircle, X } from "lucide-react"
import { useDecisionateText } from "@/app/use-decisionate-language"
import { SearchableSelect } from "@/components/searchable-select"
import { DatasetDimensionFilter } from "@/features/datasets/components/dimension-filter"
import { getDatasetJoinMetadata, saveJoinedDataset, type DashboardValueAggregation, type DatasetJoinMetadata, type DatasetJoinResult, type DatasetJoinSelection, type DatasetSummary } from "@/lib/api"

const aggregationOptions = { sum: "Sum", count: "Count", avg: "Average", min: "Minimum", max: "Maximum" } as const
const input = "mt-1 min-h-10 w-full min-w-0 rounded-md border border-gray-300 bg-white px-2 text-sm text-gray-950"
const secondary = "inline-flex min-h-10 items-center rounded-md border border-gray-300 bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50"
const format = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })

export function savedJoinDefinition(dataset: DatasetSummary | undefined) {
  if (dataset?.source_type !== "joined") return undefined
  try {
    const definition = JSON.parse(dataset.source_config || "{}")?.join_definition
    if (!Array.isArray(definition?.selections) || definition.selections.length < 2) return undefined
    return definition as { selections: DatasetJoinSelection[]; start_date?: string; end_date?: string; aggregation_type?: DashboardValueAggregation }
  } catch {
    return undefined
  }
}

export function DatasetJoinPanel({ datasets, from, userId, workspaceId }: {
  datasets: DatasetSummary[]; from?: DatasetSummary; userId: string; workspaceId?: string
}) {
  const { t } = useDecisionateText()
  const sources = datasets.filter(dataset => dataset.source_type !== "joined")
  const [initial] = useState(() => savedJoinDefinition(from))
  const [ids, setIds] = useState(() => initial?.selections.map(item => item.dataset_id).filter(id => sources.some(source => source.id === id)) ||
    (from && from.source_type !== "joined" ? [from.id] : []))
  const [selections, setSelections] = useState<Record<number, DatasetJoinSelection>>(() => Object.fromEntries(
    (initial?.selections || []).map(item => [item.dataset_id, { ...item, metric_columns: item.metric_columns || (item.metric_column ? [item.metric_column] : undefined) }]),
  ))
  const [start, setStart] = useState(initial?.start_date || "")
  const [end, setEnd] = useState(initial?.end_date || "")
  const [aggregation, setAggregation] = useState<DashboardValueAggregation>(initial?.aggregation_type || "sum")
  const [metadata, setMetadata] = useState<DatasetJoinMetadata[]>([])
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<DatasetJoinResult | null>(null)
  const [error, setError] = useState("")
  const [retry, setRetry] = useState(0)
  const pending = useRef(false)

  useEffect(() => {
    if (!ids.length) return
    let current = true
    queueMicrotask(() => { if (current) { setLoading(true); setError("") } })
    void getDatasetJoinMetadata(ids, userId, workspaceId).then(response => {
      if (!current) return
      setMetadata(response.datasets)
      setSelections(previous => {
        const next = { ...previous }
        for (const item of response.datasets) {
          const saved = previous[item.dataset_id]
          const date = saved?.date_column && item.date_columns.includes(saved.date_column) ? saved.date_column : item.default_date_column || ""
          const columns = saved?.metric_columns ?? (item.numeric_columns.length ? item.numeric_columns : item.columns)
          next[item.dataset_id] = { dataset_id: item.dataset_id, date_column: date, dimension_filter: saved?.dimension_filter,
            metric_columns: columns.filter(column => column !== date && item.columns.includes(column)) }
        }
        return next
      })
    }).catch(failure => {
      if (current) {
        setMetadata([])
        setError(failure instanceof Error ? failure.message : t("Unable to load joinable dataset fields."))
      }
    }).finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [ids, userId, workspaceId, retry, t])

  function toggleSource(id: number) {
    if (ids.includes(id)) setIds(ids.filter(item => item !== id))
    else if (ids.length < 5) setIds([...ids, id])
    setResult(null)
  }

  function updateSource(id: number, patch: Partial<DatasetJoinSelection>) {
    setSelections(current => ({ ...current, [id]: { ...current[id], ...patch, dataset_id: id } }))
    setResult(null)
  }

  const chosen = ids.map(id => selections[id]).filter(Boolean)
  const complete = ids.length >= 2 && chosen.length === ids.length && !loading &&
    ids.every(id => metadata.some(item => item.dataset_id === id)) &&
    chosen.every(item => item.date_column && item.metric_columns?.length && (!item.dimension_filter || item.dimension_filter.values.length))
  const validDates = !start || !end || start <= end

  async function save() {
    if (!complete || !validDates || pending.current) return
    pending.current = true
    setBusy(true)
    setError("")
    try {
      const joined = await saveJoinedDataset({ selections: chosen, start_date: start || undefined, end_date: end || undefined,
        period_filter: "all", aggregation_type: aggregation }, userId, workspaceId)
      if (!joined.derived_dataset_id && !joined.derived_dataset?.id) throw new Error(t("The joined dataset was not saved."))
      setResult(joined)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t("Unable to join the selected datasets."))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  const resultId = result?.derived_dataset_id ?? result?.derived_dataset?.id
  if (sources.length < 2) return <p role="status" className="text-sm text-gray-600">{t("Add at least two source datasets before joining.")}</p>

  return <div className="min-w-0 space-y-5">
    <fieldset disabled={busy} className="min-w-0 space-y-5">
      <div className="max-w-xl space-y-2">
        <SearchableSelect label={t("Source datasets")} options={sources.map(source => ({
          value: String(source.id), label: source.file_name, disabled: ids.length >= 5 && !ids.includes(source.id),
        }))} value={ids.map(String)} placeholder={t("Choose 2 to 5 datasets")} onChange={value => toggleSource(Number(value))} />
        {!!ids.length && <ul aria-label={t("Selected datasets")} className="flex flex-wrap gap-2">
          {ids.map(id => {
            const name = sources.find(item => item.id === id)?.file_name ?? String(id)
            return <li key={id} className="flex max-w-full min-w-0 items-center rounded-md border border-gray-200 bg-white pl-2 text-xs">
              <span className="min-w-0 break-words">{name}</span>
              <button type="button" aria-label={`${t("Remove dataset")}: ${name}`} className="grid h-9 w-9 shrink-0 place-items-center rounded hover:bg-gray-100" onClick={() => toggleSource(id)}><X size={14} aria-hidden="true" /></button>
            </li>
          })}
        </ul>}
      </div>
      <div className="grid max-w-3xl gap-3 sm:grid-cols-3">
        <label className="text-xs font-medium text-gray-600">{t("Start date")}<input className={input} type="date" value={start} max={end || undefined} onChange={event => { setStart(event.target.value); setResult(null) }} /></label>
        <label className="text-xs font-medium text-gray-600">{t("End date")}<input className={input} type="date" value={end} min={start || undefined} onChange={event => { setEnd(event.target.value); setResult(null) }} /></label>
        <label className="text-xs font-medium text-gray-600">{t("Aggregate")}<select aria-label={t("Aggregate")} className={input} value={aggregation} onChange={event => { setAggregation(event.target.value as DashboardValueAggregation); setResult(null) }}>
          {Object.entries(aggregationOptions).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
        </select></label>
      </div>
      {!validDates && <p role="status" className="text-sm text-red-700">{t("Start date must be on or before end date.")}</p>}
      {ids.length > 0 && loading && <p role="status" className="text-sm text-gray-600">{t("Inspecting dataset columns...")}</p>}
      <div className="grid min-w-0 gap-5 lg:grid-cols-2">
        {ids.map(id => {
          const item = metadata.find(source => source.dataset_id === id)
          const current = selections[id]
          if (!item || !current) return null
          const columns = item.columns.filter(column => column !== current.date_column)
          return <fieldset disabled={loading} className="min-w-0 space-y-3 border-t border-gray-200 pt-3" key={id}>
            <legend className="max-w-full break-words text-sm font-semibold">{item.file_name}</legend>
            <p className="text-xs text-gray-500">{item.date_range?.start ?? t("Unknown start")} {t("to")} {item.date_range?.end ?? t("unknown end")}</p>
            <div className="grid min-w-0 items-start gap-3 sm:grid-cols-2">
              <label className="block text-xs font-medium text-gray-600">{t("Date column")}
                <select className={input} value={current.date_column || ""} onChange={event => updateSource(id, { date_column: event.target.value,
                  metric_columns: current.metric_columns?.filter(column => column !== event.target.value) })}>
                  <option value="">{t("Choose date")}</option>
                  {item.date_columns.map(column => <option key={column}>{column}</option>)}
                </select>
              </label>
              <DatasetDimensionFilter datasetId={id} userId={userId} workspaceId={workspaceId} embedded value={current.dimension_filter}
                onChange={dimension_filter => updateSource(id, { dimension_filter })} />
            </div>
            <fieldset className="min-w-0 space-y-2">
              <legend className="text-xs font-medium text-gray-600">{t("Metrics or columns to include")}</legend>
              <div className="flex flex-wrap gap-x-4 text-xs">
                <button type="button" className="min-h-8 text-blue-700 underline" onClick={() => updateSource(id, { metric_columns: [] })}>{t("Unselect all")}</button>
                <button type="button" className="min-h-8 text-blue-700 underline" onClick={() => updateSource(id, { metric_columns: (item.numeric_columns.length ? item.numeric_columns : columns).filter(column => column !== current.date_column) })}>{t("Reset to default")}</button>
              </div>
              <div className="grid max-h-44 gap-1 overflow-auto rounded-md border border-gray-200 px-2 py-1 sm:grid-cols-2">
                {columns.map(column => <label key={column} className="flex min-w-0 items-start gap-2 py-1 text-sm">
                  <input className="mt-1 shrink-0" type="checkbox" checked={current.metric_columns?.includes(column) ?? false} onChange={event => {
                    const selected = current.metric_columns || []
                    updateSource(id, { metric_columns: event.target.checked ? [...selected, column] : selected.filter(item => item !== column) })
                  }} />
                  <span className="min-w-0 break-words [overflow-wrap:anywhere]">{column}</span>
                </label>)}
              </div>
            </fieldset>
          </fieldset>
        })}
      </div>
      <button type="button" onClick={() => void save()} disabled={busy || !complete || !validDates}
        className="inline-flex min-h-10 items-center gap-2 rounded-md bg-[var(--decisionate-brand-primary)] px-4 text-sm font-medium text-[var(--decisionate-brand-primary-surface-text)] disabled:opacity-50">
        {busy ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> : <GitMerge size={16} aria-hidden="true" />}
        {t(busy ? "Creating joined dataset..." : "Create joined dataset")}
      </button>
    </fieldset>
    {error && <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-red-700"><p>{error}</p>
      {ids.some(id => !metadata.some(item => item.dataset_id === id)) && <button type="button" onClick={() => setRetry(value => value + 1)} className={secondary}>{t("Retry")}</button>}
    </div>}
    {result && resultId && <section aria-label={t("Joined dataset saved")} className="min-w-0 space-y-3 border-t border-gray-200 pt-5">
      <h2 className="text-base font-semibold">{t("Joined dataset saved")}</h2>
      <p className="text-sm text-gray-600">{result.matched_period_count} {t("shared periods from")} {result.dataset_ids.length} {t("datasets")}</p>
      <Link href={`/datasets/${resultId}`} className={secondary}>{t("Open joined dataset")}</Link>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-gray-200"><tr><th scope="col" className="px-2 py-2">{t("Period")}</th>
            {result.datasets.map(item => <th key={item.label} scope="col" className="px-2 py-2">{item.label}</th>)}</tr></thead>
          <tbody>{result.rows.slice(-8).map(row => <tr key={row.period} className="border-b border-gray-200">
            <th scope="row" className="px-2 py-2 font-medium">{row.period}</th>
            {result.datasets.map(item => <td className="px-2 py-2" key={item.label}>{typeof row[item.label] === "number" ? format.format(row[item.label] as number) : row[item.label] ?? "-"}</td>)}
          </tr>)}</tbody>
        </table>
      </div>
    </section>}
  </div>
}
