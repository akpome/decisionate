"use client"

import { useState } from "react"
import { Plus, Trash2 } from "lucide-react"
import { useDecisionateText } from "@/app/use-decisionate-language"
import type { DatasetMergeValueMapping, DimensionFilter } from "@/lib/api"
import { DatasetDimensionFilter, dimensionValueLabel } from "./dimension-filter"

type Side = DatasetMergeValueMapping["side"]
type Source = { id: number; name: string; column: string }
type MappingProps = {
  sources: Record<Side, Source>; userId: string; workspaceId?: string; entries: DatasetMergeValueMapping[]
  remaining: number; disabled: boolean; onChange: (entries: DatasetMergeValueMapping[]) => void
}
const input = "mt-1 min-h-10 w-full min-w-0 rounded-md border border-gray-300 bg-white px-2 text-sm text-gray-950"
const action = "inline-flex min-h-10 items-center gap-2 rounded-md border border-gray-300 bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"

export function MergeValueMapping(props: MappingProps) {
  const { t } = useDecisionateText()
  const [open, setOpen] = useState(false)
  const count = props.entries.length
  return <details className="col-span-full min-w-0 border-l border-gray-200 pl-3" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer py-2 text-sm font-medium text-blue-700">
      {t("Value mapping")}{count ? ` (${count})` : ""}
    </summary>
    {open && <MappingEditor {...props} />}
  </details>
}

function MappingEditor({ sources, userId, workspaceId, entries, remaining, disabled, onChange }: MappingProps) {
  const { t } = useDecisionateText()
  const [side, setSide] = useState<Side>(entries[0]?.side ?? "left")
  const [selection, setSelection] = useState<DimensionFilter>()
  const [targetSelection, setTargetSelection] = useState<DimensionFilter>()
  const targetSide = side === "left" ? "right" : "left"
  const source = sources[side]
  const target = sources[targetSide]
  const value = selection?.values[0]
  const targetValue = targetSelection?.values[0]
  const existing = entries.findIndex(entry => entry.side === side && entry.source_value === value)
  const ready = value !== undefined && (value === null || value.length <= 1000) &&
    typeof targetValue === "string" && targetValue.length <= 1000 && (existing !== -1 || remaining > 0)
  const originalLabel = (value: string | null) => value === null || value === "" ? t(dimensionValueLabel(value)) : value

  function addMapping() {
    if (!ready || value === undefined || typeof targetValue !== "string" || disabled) return
    const entry = { side, source_value: value, output_value: targetValue }
    onChange(existing === -1 ? [...entries, entry] : entries.map((previous, index) => index === existing ? entry : previous))
    setSelection(undefined)
  }

  return <div className="min-w-0 space-y-3 py-2">
    <div className="grid min-w-0 items-start gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
      <label className="block text-xs font-medium text-gray-600">{t("Mapping source")}
        <select className={input} value={side} disabled={disabled || entries.length > 0} onChange={event => {
          setSide(event.target.value as Side)
          setSelection(undefined)
          setTargetSelection(undefined)
        }}>
          <option value="left">{t("First dataset")}: {sources.left.name}</option>
          <option value="right">{t("Second dataset")}: {sources.right.name}</option>
        </select>
      </label>
      <DatasetDimensionFilter key={`source:${side}`} datasetId={source.id} userId={userId} workspaceId={workspaceId}
        value={selection} onChange={setSelection} fixedColumn={source.column} valueLabel={t("Original value")} singleValue embedded disabled={disabled} />
      <div className="min-w-0">
        <DatasetDimensionFilter key={`target:${targetSide}`} datasetId={target.id} userId={userId} workspaceId={workspaceId}
          value={targetSelection} onChange={setTargetSelection} fixedColumn={target.column} valueLabel={t("Target value")}
          allowMissing={false} singleValue embedded disabled={disabled} />
        <p className="mt-1 text-xs break-words text-gray-600">{target.name}</p>
      </div>
      <button type="button" disabled={!ready || disabled} onClick={addMapping} className={`${action} md:mt-5`}>
        <Plus size={16} aria-hidden="true" />{t(existing === -1 ? "Add mapping" : "Update mapping")}
      </button>
    </div>
    {!!entries.length && <div className="min-w-0 overflow-x-auto">
      <table className="w-full table-fixed text-left text-sm">
        <thead className="border-b border-gray-200"><tr>
          <th scope="col" className="p-2">{t("Original value")}</th>
          <th scope="col" className="p-2">{t("Target value")}</th>
          <th scope="col" className="w-12"><span className="sr-only">{t("Actions")}</span></th>
        </tr></thead>
        <tbody>{entries.map(entry => {
          const key = JSON.stringify([entry.side, entry.source_value])
          return <tr key={key} className="border-b border-gray-200">
            <td className="p-2 [overflow-wrap:anywhere]">{originalLabel(entry.source_value)}</td>
            <td className="p-2 [overflow-wrap:anywhere]">{originalLabel(entry.output_value)}</td>
            <td><button type="button" disabled={disabled} className="grid h-10 w-10 place-items-center rounded hover:bg-gray-100"
              title={t("Remove mapping")} aria-label={`${t("Remove mapping")}: ${originalLabel(entry.source_value)}`}
              onClick={() => onChange(entries.filter(item => item !== entry))}><Trash2 size={16} aria-hidden="true" /></button></td>
          </tr>
        })}</tbody>
      </table>
    </div>}
  </div>
}
