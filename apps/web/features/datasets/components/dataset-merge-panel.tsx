"use client"

import { useEffect, useId, useRef, useState } from "react"
import Link from "next/link"
import { Layers2, LoaderCircle, Plus, RefreshCw, X } from "lucide-react"
import { useDecisionateText } from "@/app/use-decisionate-language"
import { SearchableSelect } from "@/components/searchable-select"
import { getDatasetJoinMetadata, saveMergedDataset, type DatasetJoinMetadata, type DatasetMergeColumn, type DatasetMergeSource, type DatasetMergeValuePair, type DatasetSummary, type MergedDataset } from "@/lib/api"
import { MergeValueMapping } from "./merge-value-mapping"

const input = "mt-1 min-h-10 w-full min-w-0 rounded-md border border-gray-300 bg-white px-2 text-sm text-gray-950"
const button = "inline-flex min-h-10 items-center gap-2 rounded-md border border-gray-300 bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
const sides = ["left", "right"] as const
type Side = typeof sides[number]
type ColumnPair = DatasetMergeColumn & { key: number; mapValues: boolean }
const emptyPair = (key: number): ColumnPair => ({ key, left_column: "", right_column: "", output_name: "", mapValues: false })

export function DatasetMergePanel({ datasets, userId, workspaceId }: {
  datasets: DatasetSummary[]; userId: string; workspaceId?: string
}) {
  const { t } = useDecisionateText()
  const [ids, setIds] = useState<Record<Side, string>>({ left: "", right: "" })
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<MergedDataset | null>(null)
  if (datasets.length < 2) return <p role="status" className="text-sm text-gray-600">{t("Add at least two datasets before merging.")}</p>

  return <div className="min-w-0 space-y-5">
    <div className="grid max-w-5xl gap-4 sm:grid-cols-2">
      {sides.map(side => {
        const other = side === "left" ? "right" : "left"
        return <SearchableSelect key={side} label={t(side === "left" ? "First dataset" : "Second dataset")}
          placeholder={t("Choose a dataset")} disabled={busy} value={ids[side]}
          options={datasets.filter(item => String(item.id) !== ids[other]).map(item => ({
            value: String(item.id), label: item.file_name, searchText: `${item.file_name} ${item.id}`,
          }))} onChange={value => { setIds(current => ({ ...current, [side]: value })); setResult(null) }} />
      })}
    </div>
    {ids.left && ids.right && <MergeFields key={`${ids.left}:${ids.right}`} ids={ids} userId={userId} workspaceId={workspaceId}
      busy={busy} setBusy={setBusy} result={result} setResult={setResult} />}
    {result && <section className="space-y-3 border-t border-gray-200 pt-4" aria-label={t("Merged dataset saved")}>
      <div role="status">
        <h2 className="text-base font-semibold">{t("Merged dataset saved")}</h2>
        <p className="break-words text-sm text-gray-600">{result.file_name} · {result.row_count.toLocaleString()} {t("rows")}</p>
        {result.missing_date_rows > 0 && <p className="text-sm text-amber-800">{result.missing_date_rows.toLocaleString()} {t(result.missing_date_rows === 1 ? "row kept without a date." : "rows kept without a date.")}</p>}
      </div>
      <Link href={`/datasets/${result.id}`} className={button}>{t("Open merged dataset")}</Link>
    </section>}
  </div>
}

function MergeFields({ ids, userId, workspaceId, busy, setBusy, result, setResult }: {
  ids: Record<Side, string>; userId: string; workspaceId?: string; busy: boolean; setBusy: (busy: boolean) => void
  result: MergedDataset | null; setResult: (result: MergedDataset | null) => void
}) {
  const { t } = useDecisionateText()
  const dateNameId = useId()
  const [metadata, setMetadata] = useState<Record<Side, DatasetJoinMetadata> | null>(null)
  const [dates, setDates] = useState<Record<Side, string>>({ left: "", right: "" })
  const [orders, setOrders] = useState<Record<Side, DatasetMergeSource["date_order"]>>({ left: "month_first", right: "month_first" })
  const [dateName, setDateName] = useState("")
  const [pairs, setPairs] = useState([emptyPair(0)])
  const nextKey = useRef(1)
  const pending = useRef(false)
  const [retry, setRetry] = useState(0)
  const [loadError, setLoadError] = useState("")
  const [saveError, setSaveError] = useState("")
  useEffect(() => {
    let active = true
    const leftId = Number(ids.left), rightId = Number(ids.right)
    void getDatasetJoinMetadata([leftId, rightId], userId, workspaceId, { includeDimensions: true }).then(({ datasets }) => {
      if (!active) return
      const left = datasets.find(row => row.dataset_id === leftId), right = datasets.find(row => row.dataset_id === rightId)
      if (!left || !right) throw new Error(t("Could not load the selected dataset columns."))
      setMetadata({ left, right })
      setDates({ left: left.default_date_column || "", right: right.default_date_column || "" })
    }).catch(error => {
      if (active) setLoadError(error instanceof Error ? error.message : t("Could not load the selected dataset columns."))
    })
    return () => { active = false }
  }, [ids.left, ids.right, userId, workspaceId, retry, t])

  const outputNames = [dateName.trim() || "date", ...pairs.map(pair => pair.output_name?.trim() || pair.left_column), "source_dataset"]
  const duplicateName = new Set(outputNames.map(name => name.trim().toLowerCase())).size < outputNames.length
  const ready = !!dates.left && !!dates.right && pairs.every(pair => pair.left_column && pair.right_column)
  const available = (side: Side) => (metadata?.[side].columns || []).filter(column => column !== dates[side])
  const canAdd = pairs.length < Math.min(498, available("left").length, available("right").length)
  const mappings = pairs.reduce((count, pair) => count + (pair.mapValues ? pair.value_mappings?.length ?? 0 : 0), 0)
  const overMappingLimit = mappings > 1000

  function changed() {
    setResult(null)
    setSaveError("")
  }

  function changeDate(side: Side, column: string) {
    setDates(current => ({ ...current, [side]: column }))
    const field = `${side}_column` as const
    setPairs(current => current.map(pair => pair[field] === column
      ? { ...pair, [field]: "", mapValues: false, value_mappings: undefined }
      : pair))
    changed()
  }

  function changePair(key: number, field: "left_column" | "right_column" | "output_name", value: string) {
    setPairs(current => current.map(pair => pair.key === key ? {
      ...pair, [field]: value,
      ...(field === "output_name" ? {} : { mapValues: false, value_mappings: undefined }),
    } : pair))
    changed()
  }

  function changeMappings(key: number, entries: DatasetMergeValuePair[]) {
    setPairs(current => current.map(pair => pair.key === key ? { ...pair, value_mappings: entries } : pair))
    changed()
  }

  function changeValueMode(key: number, mapValues: boolean) {
    setPairs(current => current.map(pair => pair.key === key ? { ...pair, mapValues } : pair))
    changed()
  }

  async function save() {
    if (!ready || duplicateName || overMappingLimit || pending.current || result) return
    pending.current = true
    setBusy(true)
    setSaveError("")
    try {
      const source = (side: Side) => ({ dataset_id: Number(ids[side]), date_column: dates[side], date_order: orders[side] })
      setResult(await saveMergedDataset({
        left: source("left"), right: source("right"), date_name: outputNames[0],
        columns: pairs.map(({ left_column, right_column, output_name, mapValues, value_mappings }) => ({
          left_column, right_column, output_name: output_name?.trim() || undefined,
          value_mappings: mapValues && value_mappings?.length ? value_mappings : undefined,
        })),
      }, userId, workspaceId))
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : t("Unable to merge the datasets."))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  if (loadError) return <div className="flex flex-wrap items-center gap-3 text-sm text-red-700">
    <p role="alert">{loadError}</p>
    <button type="button" className={button} onClick={() => { setLoadError(""); setRetry(value => value + 1) }}><RefreshCw size={16} aria-hidden="true" />{t("Retry")}</button>
  </div>
  if (!metadata) return <p role="status" className="text-sm text-gray-600">{t("Inspecting dataset columns...")}</p>

  return <form onSubmit={event => { event.preventDefault(); void save() }} className="max-w-5xl min-w-0 space-y-4">
    <fieldset disabled={busy} className="min-w-0 space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        {sides.map(side => <fieldset key={side} className="min-w-0 space-y-2 border-t border-gray-200 pt-2">
          <legend className="max-w-full break-words text-sm font-medium">{metadata[side].file_name}</legend>
          <label className="block text-xs font-medium text-gray-600">{t("Date column")}
            <select className={input} value={dates[side]} onChange={event => changeDate(side, event.target.value)}>
              <option value="">{t("Choose a date column")}</option>
              {metadata[side].columns.map(column => <option key={column} value={column}>{column}</option>)}
            </select>
          </label>
          <label className="block text-xs font-medium text-gray-600">{t("Numeric date order")}
            <select className={input} value={orders[side]} onChange={event => {
              setOrders(current => ({ ...current, [side]: event.target.value as DatasetMergeSource["date_order"] }))
              changed()
            }}>
              <option value="month_first">{t("Month / Day / Year")}</option>
              <option value="day_first">{t("Day / Month / Year")}</option>
            </select>
          </label>
        </fieldset>)}
      </div>
      <div className="max-w-sm">
        <label htmlFor={dateNameId} className="text-xs font-medium text-gray-600">{t("Combined date column name")}</label>
        <input id={dateNameId} className={input} value={dateName} placeholder="date" maxLength={500}
          onChange={event => { setDateName(event.target.value); changed() }} />
      </div>
      <fieldset className="min-w-0 space-y-3 border-t border-gray-200 pt-3">
        <legend className="text-sm font-semibold">{t("Column pairs")}</legend>
        {pairs.map((pair, index) => <fieldset key={pair.key} className="grid min-w-0 items-end gap-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
          <legend className="mb-1 text-xs font-medium text-gray-600">{t("Pair")} {index + 1}</legend>
          {sides.map(side => {
            const field = `${side}_column` as const
            return <SearchableSelect key={side} label={t(side === "left" ? "First dataset column" : "Second dataset column")}
              placeholder={t("Choose a column")} value={pair[field]} disabled={busy || !dates[side]}
              options={available(side).filter(column => !pairs.some(other => other.key !== pair.key && other[field] === column))
                .map(column => ({ value: column, label: column }))} onChange={value => changePair(pair.key, field, value)} />
          })}
          <label className="block min-w-0 text-xs font-medium text-gray-600">{t("Combined column name")}
            <input className={input} value={pair.output_name ?? ""} placeholder={pair.left_column || t("Use first column name")}
              maxLength={500} onChange={event => changePair(pair.key, "output_name", event.target.value)} />
          </label>
          <button type="button" disabled={pairs.length === 1} onClick={() => { setPairs(current => current.filter(item => item.key !== pair.key)); changed() }}
            title={t("Remove column pair")} aria-label={`${t("Remove column pair")} ${index + 1}`} className={`${button} w-10 justify-center px-0`}>
            <X size={16} aria-hidden="true" />
          </button>
          {metadata.left.dimension_columns?.includes(pair.left_column) && metadata.right.dimension_columns?.includes(pair.right_column) && <>
            <fieldset className="col-span-full flex min-w-0 flex-wrap gap-x-5 gap-y-1">
              <legend className="text-xs font-medium text-gray-600">{t("Value handling")}</legend>
              {([false, true] as const).map(mapValues => <label key={String(mapValues)} className="flex min-h-9 items-center gap-2 text-sm text-gray-700">
                <input type="radio" name={`${dateNameId}-value-mode-${pair.key}`} checked={pair.mapValues === mapValues}
                  onChange={() => changeValueMode(pair.key, mapValues)} />
                {t(mapValues ? "Map values" : "Keep original values")}
              </label>)}
            </fieldset>
            {pair.mapValues && <MergeValueMapping key={JSON.stringify([pair.left_column, pair.right_column])}
              sources={{
                left: { id: Number(ids.left), name: metadata.left.file_name, column: pair.left_column },
                right: { id: Number(ids.right), name: metadata.right.file_name, column: pair.right_column },
              }} userId={userId} workspaceId={workspaceId} entries={pair.value_mappings ?? []}
              remaining={Math.min(200 - (pair.value_mappings?.length ?? 0), 1000 - mappings)}
              disabled={busy} onChange={entries => changeMappings(pair.key, entries)} />}
          </>}
        </fieldset>)}
        <button type="button" disabled={!dates.left || !dates.right || !canAdd} className={button}
          onClick={() => { const pair = emptyPair(nextKey.current++); setPairs(current => [...current, pair]); changed() }}>
          <Plus size={16} aria-hidden="true" />{t("Add column pair")}
        </button>
      </fieldset>
      <p className="text-sm text-gray-600">{t("Dates use YYYY-MM-DD, oldest first. Rows without dates appear last.")}</p>
      {ready && duplicateName && <p role="alert" className="text-sm text-red-700">{t("Use a different name for each output column. source_dataset is reserved.")}</p>}
      {overMappingLimit && <p role="alert" className="text-sm text-red-700">{t("A merge can contain at most 1,000 value mappings.")}</p>}
      <button type="submit" disabled={busy || !ready || duplicateName || overMappingLimit || !!result}
        className="inline-flex min-h-10 items-center gap-2 rounded-md bg-[var(--decisionate-brand-primary)] px-4 text-sm font-medium text-[var(--decisionate-brand-primary-surface-text)] disabled:opacity-50">
        {busy ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> : <Layers2 size={16} aria-hidden="true" />}
        {t(busy ? "Merging datasets..." : "Create merged dataset")}
      </button>
    </fieldset>
    {saveError && <p role="alert" className="text-sm text-red-700">{saveError}</p>}
  </form>
}
