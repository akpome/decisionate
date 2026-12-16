"use client"

import { useState } from "react"
import { Plus, Trash2 } from "lucide-react"
import { useDecisionateText } from "@/app/use-decisionate-language"
import type { DatasetMergeValuePair, DimensionFilter } from "@/lib/api"
import { DatasetDimensionFilter, dimensionValueLabel } from "./dimension-filter"

type Side = "left" | "right"
type Source = { id: number; name: string; column: string }
type MappingProps = {
  sources: Record<Side, Source>; userId: string; workspaceId?: string; entries: DatasetMergeValuePair[]
  remaining: number; disabled: boolean; onChange: (entries: DatasetMergeValuePair[]) => void
}
const input = "mt-1 min-h-10 w-full min-w-0 rounded-md border border-gray-300 bg-white px-2 text-sm text-gray-950"
const action = "inline-flex min-h-10 items-center gap-2 rounded-md border border-gray-300 bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"

export function MergeValueMapping(props: MappingProps) {
  const { t } = useDecisionateText()
  const [open, setOpen] = useState(true)
  const count = props.entries.length
  return <details open={open} className="col-span-full min-w-0 border-l border-gray-200 pl-3" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer py-2 text-sm font-medium text-blue-700">
      {t("Value mapping")}{count ? ` (${count})` : ""}
    </summary>
    {open && <MappingEditor {...props} />}
  </details>
}

function MappingEditor({ sources, userId, workspaceId, entries, remaining, disabled, onChange }: MappingProps) {
  const { t } = useDecisionateText()
  const [selections, setSelections] = useState<Partial<Record<Side, DimensionFilter>>>({})
  const [sharedValue, setSharedValue] = useState("")
  const left = selections.left?.values[0], right = selections.right?.values[0]
  const output = sharedValue.trim()
  const existing = entries.findIndex(entry => entry.left_value === left && entry.right_value === right)
  const conflict = !!output && entries.some((entry, index) => index !== existing && entry.output_value !== output &&
    (entry.left_value === left || entry.right_value === right))
  const ready = typeof left === "string" && left.length <= 1000 &&
    typeof right === "string" && right.length <= 1000 && !!output && !conflict && (existing !== -1 || remaining > 0)
  const originalLabel = (value: string) => value === "" ? t(dimensionValueLabel(value)) : value
  const sides = ["left", "right"] as const
  const valueLabel = (side: Side) => t(side === "left" ? "First dataset value" : "Second dataset value")

  function addMapping() {
    if (!ready || typeof left !== "string" || typeof right !== "string" || disabled) return
    const entry = { left_value: left, right_value: right, output_value: output }
    onChange(existing === -1 ? [...entries, entry] : entries.map((previous, index) => index === existing ? entry : previous))
    setSelections({})
    setSharedValue("")
  }

  return <div className="min-w-0 space-y-3 py-2">
    <div className="grid min-w-0 items-start gap-4 sm:grid-cols-2">
      {sides.map(side => <div key={side} className="min-w-0">
        <p className="mb-1 break-words text-sm font-medium text-gray-900">{sources[side].name}</p>
        <DatasetDimensionFilter datasetId={sources[side].id} userId={userId} workspaceId={workspaceId}
          value={selections[side]} onChange={value => setSelections(current => ({ ...current, [side]: value }))}
          fixedColumn={sources[side].column} valueLabel={valueLabel(side)}
          allowMissing={false} singleValue showValueList embedded disabled={disabled} />
      </div>)}
    </div>
    <div className="flex max-w-lg flex-wrap items-end gap-2">
      <label className="min-w-40 flex-1 text-xs font-medium text-gray-600">{t("Shared value")}
        <input className={input} maxLength={200} value={sharedValue}
          onChange={event => setSharedValue(event.target.value)}
          onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); addMapping() } }} />
      </label>
      <button type="button" disabled={!ready || disabled} onClick={addMapping} className={action}>
        <Plus size={16} aria-hidden="true" />{t(existing === -1 ? "Add mapping" : "Update mapping")}
      </button>
    </div>
    {conflict && <p role="alert" className="text-sm text-red-700">{t("This original value is already mapped to a different shared value.")}</p>}
    {!!entries.length && <div className="min-w-0 overflow-x-auto">
      <table className="w-full table-fixed text-left text-sm">
        <thead className="border-b border-gray-200"><tr>
          <th scope="col" className="p-2 [overflow-wrap:anywhere]">{valueLabel("left")}</th>
          <th scope="col" className="p-2 [overflow-wrap:anywhere]">{valueLabel("right")}</th>
          <th scope="col" className="p-2 [overflow-wrap:anywhere]">{t("Shared value")}</th>
          <th scope="col" className="w-12"><span className="sr-only">{t("Actions")}</span></th>
        </tr></thead>
        <tbody>{entries.map(entry => {
          const key = JSON.stringify([entry.left_value, entry.right_value])
          return <tr key={key} className="border-b border-gray-200">
            <td className="p-2 [overflow-wrap:anywhere]">{originalLabel(entry.left_value)}</td>
            <td className="p-2 [overflow-wrap:anywhere]">{originalLabel(entry.right_value)}</td>
            <td className="p-2 [overflow-wrap:anywhere]">{entry.output_value}</td>
            <td><button type="button" disabled={disabled} className="grid h-10 w-10 place-items-center rounded hover:bg-gray-100"
              title={t("Remove mapping")} aria-label={`${t("Remove mapping")}: ${originalLabel(entry.left_value)} / ${originalLabel(entry.right_value)}`}
              onClick={() => onChange(entries.filter(item => item !== entry))}><Trash2 size={16} aria-hidden="true" /></button></td>
          </tr>
        })}</tbody>
      </table>
    </div>}
  </div>
}
