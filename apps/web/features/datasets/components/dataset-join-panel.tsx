"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { GitMerge, LoaderCircle, X } from "lucide-react"
import { useDecisionateText } from "@/app/use-decisionate-language"
import { SearchableSelect } from "@/components/searchable-select"
import { DatasetDimensionFilter } from "@/features/datasets/components/dimension-filter"
import { getDatasetJoinMetadata, saveJoinedDataset, type DashboardValueAggregation, type DatasetJoinMetadata, type DatasetJoinSelection, type DatasetSummary, type ForecastPeriodFilter } from "@/lib/api"

const aggregationOptions = { sum: "Sum", count: "Count", avg: "Average", min: "Minimum", max: "Maximum" } as const
const input = "mt-1 min-h-10 w-full min-w-0 rounded-md border border-gray-300 bg-white px-2 text-sm text-gray-950"
const secondary = "inline-flex min-h-10 items-center rounded-md border border-gray-300 bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50"

export function savedJoinDefinition(dataset: DatasetSummary | undefined) {
  if (dataset?.source_type !== "joined") return undefined
  try {
    const definition = JSON.parse(dataset.source_config || "{}")?.join_definition
    if (!Array.isArray(definition?.selections) || definition.selections.length < 2 || definition.selections.length > 5 ||
      definition.selections.some((item: DatasetJoinSelection) => !Number.isSafeInteger(item?.dataset_id) || item.dataset_id < 1) ||
      new Set(definition.selections.map((item: DatasetJoinSelection) => item.dataset_id)).size !== definition.selections.length) return undefined
    return definition as { selections: DatasetJoinSelection[]; start_date?: string; end_date?: string; join_period?: "daily" | "monthly"; aggregation_type?: DashboardValueAggregation; period_filter?: ForecastPeriodFilter | "all" }
  } catch {
    return undefined
  }
}

export function DatasetJoinPanel({ datasets, from, userId, workspaceId }: {
  datasets: DatasetSummary[]; from?: DatasetSummary; userId: string; workspaceId?: string
}) {
  const { t } = useDecisionateText()
  const router = useRouter()
  const sources = datasets.filter(dataset => dataset.source_type !== "joined")
  const [initial] = useState(() => savedJoinDefinition(from))
  const editId = initial ? from?.id : undefined
  const [ids, setIds] = useState(() => initial?.selections.map(item => item.dataset_id).filter(id => sources.some(source => source.id === id)) ||
    (from && from.source_type !== "joined" ? [from.id] : []))
  const [selections, setSelections] = useState<Record<number, DatasetJoinSelection>>(() => Object.fromEntries(
    (initial?.selections || []).map(item => [item.dataset_id, { ...item, metric_columns: item.metric_columns || (item.metric_column ? [item.metric_column] : undefined) }]),
  ))
  const [start, setStart] = useState(initial?.start_date || "")
  const [end, setEnd] = useState(initial?.end_date || "")
  const [match, setMatch] = useState<"auto" | "daily" | "monthly">(initial ? initial.join_period ?? "monthly" : "auto")
  const [aggregation, setAggregation] = useState<DashboardValueAggregation>(initial?.aggregation_type || "sum")
  const [periodFilter, setPeriodFilter] = useState(initial?.period_filter ?? "all")
  const [nameOverride, setNameOverride] = useState<string>()
  const [metadata, setMetadata] = useState<DatasetJoinMetadata[]>([])
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [retry, setRetry] = useState(0)
  const pending = useRef(false)
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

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
  }

  function updateSource(id: number, patch: Partial<DatasetJoinSelection>) {
    setSelections(current => ({ ...current, [id]: { ...current[id], ...patch, dataset_id: id } }))
  }

  const chosen = ids.map(id => selections[id]).filter(Boolean)
  const precision = chosen.map(item => metadata.find(source => source.dataset_id === item.dataset_id)?.date_periods?.[item.date_column || ""])
  const monthlySource = precision.includes("monthly")
  const automatic = monthlySource ? "monthly" : precision.length >= 2 && precision.every(value => value === "daily") ? "daily" : null
  const daily = match === "daily" || (match === "auto" && automatic === "daily")
  const conflict = match === "daily" && monthlySource
  const complete = ids.length >= 2 && chosen.length === ids.length && !loading &&
    ids.every(id => metadata.some(item => item.dataset_id === id)) &&
    chosen.every(item => item.date_column && item.metric_columns?.length && (!item.dimension_filter || item.dimension_filter.values.length))
  const validDates = !start || !end || start <= end
  const automaticName = editId ? (from?.original_file_name ?? from?.file_name)?.replace(/\.parquet$/i, "") ?? ""
    : ids.length >= 2 ? `joined-${[...ids].sort((a, b) => a - b).join("-")}` : ""
  const datasetName = nameOverride?.trim() || automaticName
  const validName = datasetName.length <= 120 && ![".", "..", ".parquet"].includes(datasetName.toLowerCase()) && !/[\\/\p{C}]/u.test(datasetName)

  async function save() {
    if (!complete || !validDates || !validName || pending.current) return
    pending.current = true
    setBusy(true)
    setError("")
    try {
      const joined = await saveJoinedDataset({ selections: chosen, dataset_name: datasetName || undefined, aggregation: match,
        start_date: start || undefined, end_date: end || undefined,
        period_filter: periodFilter, aggregation_type: aggregation }, userId, workspaceId, editId)
      const id = joined.derived_dataset_id ?? joined.derived_dataset?.id
      if (!id || (editId !== undefined && id !== editId)) throw new Error(t("The joined dataset was not saved."))
      if (mounted.current) {
        if (editId === undefined) router.push(`/datasets/${id}`)
        else router.replace(`/datasets/${id}`)
      }
    } catch (failure) {
      pending.current = false
      if (mounted.current) {
        setError(failure instanceof Error ? failure.message : t("Unable to join the selected datasets."))
        setBusy(false)
      }
    }
  }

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
      <label className="block max-w-md text-xs font-medium text-gray-600">{t("Dataset name")}
        <input className={input} value={nameOverride ?? automaticName} maxLength={120}
          placeholder={t("Automatic name")} onChange={event => setNameOverride(event.target.value)} />
      </label>
      {!validName && <p role="status" className="text-sm text-red-700">{t("Choose a dataset name without file paths or non-printing characters (up to 120 characters).")}</p>}
      <div className="grid max-w-4xl gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-xs font-medium text-gray-600">{t("Join by")}
          <select aria-label={t("Join by")} className={input} value={match} onChange={event => setMatch(event.target.value as typeof match)}>
            <option value="auto">{t("Automatic")}</option>
            <option value="daily">{t("Daily")}</option>
            <option value="monthly">{t("Monthly")}</option>
          </select>
        </label>
        <label className="text-xs font-medium text-gray-600">{t("Start date")}<input className={input} type="date" value={start} max={end || undefined} onChange={event => setStart(event.target.value)} /></label>
        <label className="text-xs font-medium text-gray-600">{t("End date")}<input className={input} type="date" value={end} min={start || undefined} onChange={event => setEnd(event.target.value)} /></label>
        <label className="text-xs font-medium text-gray-600">{t("Aggregate")}<select aria-label={t("Aggregate")} className={input} value={aggregation} onChange={event => setAggregation(event.target.value as DashboardValueAggregation)}>
          {Object.entries(aggregationOptions).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
        </select></label>
        {initial?.period_filter && initial.period_filter !== "all" && <label className="text-xs font-medium text-gray-600">{t("Period")}
          <select className={input} value={periodFilter} onChange={event => setPeriodFilter(event.target.value as ForecastPeriodFilter | "all")}>
            {Object.entries({ all: "All dates", "1m": "1 month", "1q": "1 quarter", "6m": "6 months", "1y": "1 year", "2y": "2 years", "3y": "3 years", "5y": "5 years" }).map(([value, label]) =>
              <option key={value} value={value}>{t(label)}</option>)}
          </select></label>}
      </div>
      {conflict ? <p role="alert" className="text-sm text-red-700">{t("Daily matching needs a full date in every source. Choose another date column or select Monthly.")}</p>
        : ids.length >= 2 && !loading && (match !== "auto" || automatic) && <p role="status" className="text-sm text-gray-600">
          {t(daily ? "Daily: one row for each year, month and day shared by all sources."
            : "Monthly: one row for each year and month shared by all sources.")}
        </p>}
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
      <button type="button" onClick={() => void save()} disabled={busy || !complete || !validDates || !validName || conflict}
        className="inline-flex min-h-10 items-center gap-2 rounded-md bg-[var(--decisionate-brand-primary)] px-4 text-sm font-medium text-[var(--decisionate-brand-primary-surface-text)] disabled:opacity-50">
        {busy ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> : <GitMerge size={16} aria-hidden="true" />}
        {t(busy ? editId ? "Saving..." : "Creating joined dataset..." : editId ? "Save changes" : "Create joined dataset")}
      </button>
    </fieldset>
    {error && <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-red-700"><p>{error}</p>
      {ids.some(id => !metadata.some(item => item.dataset_id === id)) && <button type="button" onClick={() => setRetry(value => value + 1)} className={secondary}>{t("Retry")}</button>}
    </div>}
  </div>
}
