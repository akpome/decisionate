"use client"

import { useState } from "react"
import { Plus, Trash2, X } from "lucide-react"
import { useDecisionateText } from "@/app/use-decisionate-language"
import { maxMappedValueNameLength, resolveMergeValueDraft, type MergeValueDraft } from "@/features/datasets/lib/merge-value-draft"
import type { DatasetMergeValuePair } from "@/lib/api"
import { DatasetDimensionFilter, dimensionValueLabel } from "./dimension-filter"

type Side = "left" | "right"
type Source = { id: number; name: string; column: string }
type MappingProps = {
  sources: Record<Side, Source>; userId: string; workspaceId?: string; entries: DatasetMergeValuePair[]
  draft?: MergeValueDraft; canAdd: boolean; disabled: boolean
  onDraftChange: (draft?: MergeValueDraft) => void; onChange: (entries: DatasetMergeValuePair[], draft?: MergeValueDraft) => void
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

function MappingEditor({ sources, userId, workspaceId, entries, draft, canAdd, disabled, onChange, onDraftChange }: MappingProps) {
  const { t } = useDecisionateText()
  const resolved = resolveMergeValueDraft(entries, draft)
  const { existing, suggested, conflict, tooLong } = resolved
  const label = draft?.name ?? entries[existing]?.output_value ?? suggested
  const ready = resolved.complete && (existing !== -1 || canAdd)
  const originalLabel = (value: string) => value === "" ? t(dimensionValueLabel(value)) : value
  const sides = ["left", "right"] as const
  const valueLabel = (side: Side) => t(side === "left" ? "First dataset value" : "Second dataset value")

  function addMapping() {
    if (!ready || disabled) return
    onChange(resolved.entries)
  }

  return <div className="min-w-0 space-y-3 py-2">
    <div className="grid min-w-0 items-start gap-4 sm:grid-cols-2">
      {sides.map(side => <div key={side} className="min-w-0">
        <p className="mb-1 break-words text-sm font-medium text-gray-900">{sources[side].name}</p>
        <DatasetDimensionFilter datasetId={sources[side].id} userId={userId} workspaceId={workspaceId}
          value={draft?.[side] === undefined ? undefined : { column: sources[side].column, values: [draft[side]] }}
          onChange={value => onDraftChange({ ...draft, [side]: value?.values[0] ?? undefined, name: undefined })}
          fixedColumn={sources[side].column} valueLabel={valueLabel(side)}
          pairedDataset={sources[side === "left" ? "right" : "left"]}
          allowMissing={false} singleValue showValueList embedded disabled={disabled} />
      </div>)}
    </div>
    <div className="flex max-w-lg flex-wrap items-end gap-2">
      <label className="min-w-40 flex-1 text-xs font-medium text-gray-600">{t("Mapped value name (optional)")}
        <input className={input} maxLength={maxMappedValueNameLength} value={label} placeholder={suggested} disabled={disabled || !suggested}
          onChange={event => onDraftChange({ ...draft, name: event.target.value })}
          onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); addMapping() } }} />
      </label>
      <button type="button" disabled={!ready || disabled} onClick={addMapping} className={action}>
        <Plus size={16} aria-hidden="true" />{t(existing === -1 ? "Add mapping" : "Update mapping")}
      </button>
      {resolved.active && <button type="button" disabled={disabled} className={`${action} w-10 justify-center px-0`}
        aria-label={t("Clear mapping selection")} title={t("Clear mapping selection")} onClick={() => onDraftChange(undefined)}>
        <X size={16} aria-hidden="true" />
      </button>}
    </div>
    {conflict && <p role="alert" className="text-sm text-red-700">{t("This original value is already mapped to a different shared value.")}</p>}
    {tooLong && <p role="alert" className="text-sm text-red-700">{t("Choose values with 1,000 characters or fewer.")}</p>}
    {!!entries.length && <div className="min-w-0 overflow-x-auto">
      <table className="w-full table-fixed text-left text-sm">
        <thead className="border-b border-gray-200"><tr>
          <th scope="col" className="p-2 [overflow-wrap:anywhere]">{valueLabel("left")}</th>
          <th scope="col" className="p-2 [overflow-wrap:anywhere]">{valueLabel("right")}</th>
          <th scope="col" className="p-2 [overflow-wrap:anywhere]">{t("Mapped value name")}</th>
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
              onClick={() => onChange(entries.filter(item => item !== entry), entries[existing] === entry ? undefined : draft)}><Trash2 size={16} aria-hidden="true" /></button></td>
          </tr>
        })}</tbody>
      </table>
    </div>}
  </div>
}
