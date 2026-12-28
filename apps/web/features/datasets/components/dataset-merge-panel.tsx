"use client"

import { useEffect, useId, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { Layers2, LoaderCircle, Plus, RefreshCw, X } from "lucide-react"
import { useDecisionateText } from "@/app/use-decisionate-language"
import { SearchableSelect } from "@/components/searchable-select"
import { resolveMergeValueDraft, type MergeValueDraft } from "@/features/datasets/lib/merge-value-draft"
import { getDatasetJoinMetadata, saveMergedDataset, type DatasetJoinMetadata, type DatasetMergeColumn, type DatasetMergeDefinition, type DatasetMergeSource, type DatasetMergeValuePair, type DatasetSummary } from "@/lib/api"
import { HistoryRange, type HistoryDates } from "./history-range"
import { MergeValueMapping } from "./merge-value-mapping"

const input = "mt-1 min-h-10 w-full min-w-0 rounded-md border border-gray-300 bg-white px-2 text-sm text-gray-950"
const button = "inline-flex min-h-10 items-center gap-2 rounded-md border border-gray-300 bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
const sides = ["left", "right"] as const
type Side = typeof sides[number]
type ColumnPair = DatasetMergeColumn & { key: number; mapValues: boolean; draft?: MergeValueDraft }
const emptyPair = (key: number): ColumnPair => ({ key, left_column: "", right_column: "", output_name: "", mapValues: false })
const maxDatasetNameLength = 120
const fileStem = (name: string) => name.replace(/\.(?:parquet|pq|jsonl?|ndjson|csv|tsv|xlsx?)$/i, "")

export function DatasetMergePanel({ datasets, initial, editId, editFileName, userId, workspaceId }: {
  datasets: DatasetSummary[]; initial?: DatasetMergeDefinition; editId?: number; editFileName?: string; userId: string; workspaceId?: string
}) {
  const { t } = useDecisionateText()
  const [ids, setIds] = useState<Record<Side, string>>(() => initial
    ? { left: String(initial.left.dataset_id), right: String(initial.right.dataset_id) }
    : { left: "", right: "" })
  const [nameOverride, setNameOverride] = useState<string>()
  const [busy, setBusy] = useState(false)
  if (datasets.length < 2) return <p role="status" className="text-sm text-gray-600">{t("Add at least two datasets before merging.")}</p>
  const savedFields = initial && sides.every(side => ids[side] === String(initial[side].dataset_id)) ? initial : undefined
  const sourceNames = sides.map(side => datasets.find(dataset => String(dataset.id) === ids[side])?.file_name ?? "")
  const suggestedName = editFileName ? fileStem(editFileName) : sourceNames.every(Boolean) ? sourceNames.map(name =>
    fileStem(name).replace(/[\p{C}\p{Z}\\/]+/gu, " ").trim().slice(0, 58).replace(/[\uD800-\uDBFF]$/, "").trim() || t("Dataset"),
  ).join(" + ") : ""
  const datasetName = nameOverride?.trim() || (editId ? undefined : suggestedName || undefined)

  return <div className="min-w-0 space-y-5">
    <div className="grid max-w-5xl gap-4 sm:grid-cols-2">
      {sides.map(side => {
        const other = side === "left" ? "right" : "left"
        return <SearchableSelect key={side} label={t(side === "left" ? "First dataset" : "Second dataset")}
          placeholder={t("Choose a dataset")} disabled={busy} value={ids[side]}
          options={datasets.filter(item => String(item.id) !== ids[other]).map(item => ({
            value: String(item.id), label: item.file_name, searchText: `${item.file_name} ${item.id}`,
          }))} onChange={value => setIds(current => ({ ...current, [side]: value }))} />
      })}
    </div>
    <label className="block max-w-sm text-xs font-medium text-gray-600">{t("Dataset name")}
      <input className={input} value={nameOverride ?? suggestedName} maxLength={maxDatasetNameLength} disabled={busy}
        placeholder={suggestedName || t("Automatic name")} onChange={event => setNameOverride(event.target.value)} />
    </label>
    {ids.left && ids.right && <MergeFields key={`${ids.left}:${ids.right}`} ids={ids} userId={userId} workspaceId={workspaceId}
      initial={savedFields} datasetName={datasetName} editId={editId} busy={busy} setBusy={setBusy} />}
  </div>
}

function MergeFields({ ids, initial, datasetName, editId, userId, workspaceId, busy, setBusy }: {
  ids: Record<Side, string>; initial?: DatasetMergeDefinition; datasetName?: string; editId?: number
  userId: string; workspaceId?: string; busy: boolean; setBusy: (busy: boolean) => void
}) {
  const { t } = useDecisionateText()
  const router = useRouter()
  const dateNameId = useId()
  const [metadata, setMetadata] = useState<Record<Side, DatasetJoinMetadata> | null>(null)
  const [selectedDates, setDates] = useState<Record<Side, string> | undefined>(() => initial && { left: initial.left.date_column, right: initial.right.date_column })
  const [orders, setOrders] = useState<Record<Side, DatasetMergeSource["date_order"]>>(() => ({
    left: initial?.left.date_order || "month_first", right: initial?.right.date_order || "month_first",
  }))
  const [range, setRange] = useState<HistoryDates>(initial?.start_date || initial?.end_date
    ? { start: initial.start_date ?? "", end: initial.end_date ?? "" } : null)
  const [dateName, setDateName] = useState(initial?.date_name ?? "")
  const [pairs, setPairs] = useState<ColumnPair[]>(() => initial?.columns.map((pair, key) => ({
    ...pair, key, mapValues: !!pair.value_mappings?.length,
  })) || [emptyPair(0)])
  const nextKey = useRef(pairs.length)
  const pending = useRef(false)
  const mounted = useRef(false)
  const [retry, setRetry] = useState(0)
  const [loadError, setLoadError] = useState("")
  const [saveError, setSaveError] = useState("")
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  useEffect(() => {
    let active = true
    const leftId = Number(ids.left), rightId = Number(ids.right)
    void getDatasetJoinMetadata([leftId, rightId], userId, workspaceId, { includeDimensions: true }).then(({ datasets }) => {
      if (!active) return
      const left = datasets.find(row => row.dataset_id === leftId), right = datasets.find(row => row.dataset_id === rightId)
      if (!left || !right) throw new Error(t("Could not load the selected dataset columns."))
      setMetadata({ left, right })
    }).catch(error => {
      if (active) setLoadError(error instanceof Error ? error.message : t("Could not load the selected dataset columns."))
    })
    return () => { active = false }
  }, [ids.left, ids.right, userId, workspaceId, retry, t])

  const dates = selectedDates ?? { left: metadata?.left.default_date_column || "", right: metadata?.right.default_date_column || "" }
  const outputNames = [dateName.trim() || "date", ...pairs.map(pair => pair.output_name?.trim() || pair.left_column), "source_dataset"]
  const duplicateName = new Set(outputNames.map(name => name.trim().toLowerCase())).size < outputNames.length
  const available = (side: Side) => (metadata?.[side].columns || []).filter(column => column !== dates[side])
  const ready = metadata && sides.every(side => {
    const columns = new Set(available(side))
    return metadata[side].columns.includes(dates[side]) && pairs.every(pair => columns.has(pair[`${side}_column`]))
  })
  const canAdd = pairs.length < Math.min(498, available("left").length, available("right").length)
  const mappingResults = pairs.map(pair => pair.mapValues ? resolveMergeValueDraft(pair.value_mappings ?? [], pair.draft) : null)
  const savedMappings = pairs.reduce((count, pair) => count + (pair.mapValues ? pair.value_mappings?.length ?? 0 : 0), 0)
  const unfinishedMapping = mappingResults.some(mapping => mapping && (!mapping.entries.length || (mapping.active && !mapping.complete)))
  const overPairLimit = mappingResults.some(mapping => mapping && mapping.entries.length > 200)
  const overMappingLimit = mappingResults.reduce((count, mapping) => count + (mapping?.entries.length ?? 0), 0) > 1000
  const rangeIssue = !range ? "" : !range.start || !range.end ? "Choose both a start date and an end date."
    : range.start > range.end ? "Start date must be on or before end date." : ""
  const canSave = ready && !rangeIssue && !duplicateName && !unfinishedMapping && !overPairLimit && !overMappingLimit

  function changed() {
    setSaveError("")
  }

  function changeDate(side: Side, column: string) {
    setDates({ ...dates, [side]: column })
    const field = `${side}_column` as const
    setPairs(current => current.map(pair => pair[field] === column
      ? { ...pair, [field]: "", mapValues: false, value_mappings: undefined, draft: undefined }
      : pair))
    changed()
  }

  function changePair(key: number, field: "left_column" | "right_column" | "output_name", value: string) {
    setPairs(current => current.map(pair => pair.key === key ? {
      ...pair, [field]: value,
      ...(field === "output_name" ? {} : { mapValues: false, value_mappings: undefined, draft: undefined }),
    } : pair))
    changed()
  }

  function changeMappings(key: number, entries: DatasetMergeValuePair[], draft?: MergeValueDraft) {
    setPairs(current => current.map(pair => pair.key === key ? { ...pair, value_mappings: entries, draft } : pair))
    changed()
  }

  function changeMappingDraft(key: number, draft?: MergeValueDraft) {
    setPairs(current => current.map(pair => pair.key === key ? { ...pair, draft } : pair))
    changed()
  }

  function changeValueMode(key: number, mapValues: boolean) {
    setPairs(current => current.map(pair => pair.key === key ? { ...pair, mapValues } : pair))
    changed()
  }

  async function save() {
    if (!canSave || pending.current) return
    pending.current = true
    setBusy(true)
    setSaveError("")
    try {
      const source = (side: Side) => ({ dataset_id: Number(ids[side]), date_column: dates[side], date_order: orders[side] })
      const result = await saveMergedDataset({
        ...(range && { start_date: range.start, end_date: range.end }),
        left: source("left"), right: source("right"), date_name: outputNames[0], dataset_name: datasetName,
        columns: pairs.map(({ left_column, right_column, output_name }, index) => ({
          left_column, right_column, output_name: output_name?.trim() || undefined,
          value_mappings: mappingResults[index]?.entries,
        })),
      }, userId, workspaceId, editId)
      if (mounted.current) {
        if (editId === undefined) router.push(`/datasets/${result.id}`)
        else router.replace(`/datasets/${editId}`)
      }
    } catch (error) {
      pending.current = false
      if (mounted.current) {
        setSaveError(error instanceof Error ? error.message : t("Unable to merge the datasets."))
        setBusy(false)
      }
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
      <HistoryRange value={range} onChange={next => { setRange(next); changed() }} />
      {rangeIssue && <p role="alert" className="text-sm text-red-700">{t(rangeIssue)}</p>}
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
              draft={pair.draft} onDraftChange={draft => changeMappingDraft(pair.key, draft)}
              canAdd={(pair.value_mappings?.length ?? 0) < 200 && savedMappings < 1000}
              disabled={busy} onChange={(entries, draft) => changeMappings(pair.key, entries, draft)} />}
          </>}
        </fieldset>)}
        <button type="button" disabled={!dates.left || !dates.right || !canAdd} className={button}
          onClick={() => { const pair = emptyPair(nextKey.current++); setPairs(current => [...current, pair]); changed() }}>
          <Plus size={16} aria-hidden="true" />{t("Add column pair")}
        </button>
      </fieldset>
      {!range && <p className="text-sm text-gray-600">{t("Dates use YYYY-MM-DD, oldest first. Rows without dates appear last.")}</p>}
      {ready && duplicateName && <p role="alert" className="text-sm text-red-700">{t("Use a different name for each output column. source_dataset is reserved.")}</p>}
      {unfinishedMapping && <p role="status" className="text-sm text-amber-800">{t("Finish the value mappings, or choose Keep original values for those column pairs.")}</p>}
      {overPairLimit && <p role="alert" className="text-sm text-red-700">{t("A column pair can contain at most 200 value mappings.")}</p>}
      {overMappingLimit && <p role="alert" className="text-sm text-red-700">{t("A merge can contain at most 1,000 value mappings.")}</p>}
      <button type="submit" disabled={busy || !canSave}
        className="inline-flex min-h-10 items-center gap-2 rounded-md bg-[var(--decisionate-brand-primary)] px-4 text-sm font-medium text-[var(--decisionate-brand-primary-surface-text)] disabled:opacity-50">
        {busy ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> : <Layers2 size={16} aria-hidden="true" />}
        {t(busy ? "Merging datasets..." : editId ? "Save changes" : "Create merged dataset")}
      </button>
    </fieldset>
    {saveError && <p role="alert" className="text-sm text-red-700">{saveError}</p>}
  </form>
}
