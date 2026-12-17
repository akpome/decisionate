"use client"

import { Plus, RefreshCw, Trash2 } from "lucide-react"
import { DatasetDimensionFilter } from "@/features/datasets/components/dimension-filter"
import { AmountChoice, AmountSources, command, DatasetChoice, field, GroupChoice, SourceDetails, type SourceContext, useAmountDataset } from "./amount-source"
import { blankAmount, blankItem, firstComparisonName, maxSideSources, revenueSources, type AmountSelection, type PerformanceDefinition, type PerformanceItem } from "./types"

export function SingleDatasetSetup({ definition, onChange, context }: {
  definition: PerformanceDefinition
  onChange: (value: PerformanceDefinition, options?: { preserveConfirmation: boolean }) => void
  context: SourceContext
}) {
  const item = definition.items[0]
  const combined = definition.kind === "return" && definition.return_view === "combined"
  const costLabel = definition.kind === "return" ? "Spending column" : "Cost column"
  const { dataset, error, retry } = useAmountDataset(item.revenue.dataset_id, context)
  function update(next: PerformanceItem) { onChange({ ...definition, items: [next] }) }
  function shared(source: AmountSelection) {
    update({ ...item, revenue: source, costs: item.costs.map(cost => ({ ...source, metric_key: cost.metric_key })) })
  }
  return <section className="space-y-5" aria-label="Comparison data">
    <div className="grid items-start gap-4 md:grid-cols-2"><DatasetChoice {...context} label="Dataset" value={item.revenue.dataset_id} selectedLabel={dataset?.dataset_label} onChange={dataset_id => {
      const source = { ...blankAmount(), dataset_id }
      onChange({ ...definition, group_column: null, group_filter: undefined, items: [{ ...blankItem(firstComparisonName(definition)), revenue: source, costs: [{ ...source }] }] })
    }} />{!combined && <div className="min-w-0 space-y-3">
      <GroupChoice context={context} datasetId={item.revenue.dataset_id} value={definition.group_column}
        requireChannel={definition.return_view === "by_channel"}
        onChange={group_column => onChange({ ...definition, group_column, group_filter: undefined }, { preserveConfirmation: true })} />
      {definition.kind === "return" && item.revenue.dataset_id > 0 && definition.group_column && (
        <DatasetDimensionFilter key={`${item.revenue.dataset_id}:${definition.group_column}`} embedded
          {...context} datasetId={item.revenue.dataset_id} fixedColumn={definition.group_column}
          value={definition.group_filter ?? undefined}
          onChange={group_filter => onChange({ ...definition, group_filter }, { preserveConfirmation: true })} />
      )}
    </div>}</div>
    <div className="grid items-start gap-4 md:grid-cols-2">
      <AmountChoice label="Revenue column" value={item.revenue.metric_key} dataset={dataset} onChange={metric_key => {
        const date_column = item.revenue.date_column || dataset?.date_columns[0] || ""
        update({ ...item, revenue: { ...item.revenue, metric_key, date_column }, costs: item.costs.map(cost => ({ ...cost, date_column })) })
      }} />
      <div className="space-y-3">{item.costs.map((cost, index) => <div key={index} className="flex items-end gap-2">
        <div className="min-w-0 flex-1"><AmountChoice label={`${costLabel}${item.costs.length > 1 ? ` ${index + 1}` : ""}`} dataset={dataset} value={cost.metric_key}
          onChange={metric_key => { const date_column = item.revenue.date_column || dataset?.date_columns[0] || ""; update({ ...item, revenue: { ...item.revenue, date_column }, costs: item.costs.map((current, at) => ({ ...current, date_column, metric_key: at === index ? metric_key : current.metric_key })) }) }} /></div>
        {item.costs.length > 1 && <button type="button" className={command} title={`Remove ${costLabel.toLowerCase()} ${index + 1}`} aria-label={`Remove ${costLabel.toLowerCase()} ${index + 1}`} onClick={() => update({ ...item, costs: item.costs.filter((_, at) => at !== index) })}><Trash2 size={16} /></button>}
      </div>)}
        {(definition.kind === "profit" || combined) && item.costs.length < maxSideSources && <button type="button" className={command} onClick={() => update({ ...item, costs: [...item.costs, { ...item.revenue, metric_key: "" }] })}><Plus size={16} />{combined ? "Add spending column" : "Add another cost"}</button>}
      </div>
    </div>
    {item.revenue.dataset_id > 0 && <SourceDetails context={context} value={item.revenue} dataset={dataset} onChange={shared} />}
    {error && <p role="alert" className="text-sm text-red-700">{error} <button type="button" className={command} onClick={retry}><RefreshCw size={16} />Retry dataset</button></p>}
  </section>
}

export function SeparateDatasetSetup({ definition, onChange, context }: {
  definition: PerformanceDefinition; onChange: (value: PerformanceDefinition) => void; context: SourceContext
}) {
  function update(index: number, value: PerformanceItem) {
    onChange({ ...definition, items: definition.items.map((item, at) => index === at ? value : item) })
  }
  const limit = definition.kind === "return" && definition.revenue_basis === "platform_reported" ? 1 : undefined
  const channel = definition.return_view === "by_channel"
  function addComparison() {
    const names = new Set(definition.items.map(item => item.name.trim().toLowerCase()))
    const label = channel ? "Channel" : "Comparison"
    let number = definition.items.length + 1
    while (names.has(`${label.toLowerCase()} ${number}`)) number++
    onChange({ ...definition, items: [...definition.items, blankItem(`${label} ${number}`)] })
  }
  return <section aria-label="Named comparisons" className="space-y-5">
    {definition.items.map((item, index) => <details key={index} open className="min-w-0 border-b border-gray-200 pb-5">
      <summary className="cursor-pointer py-2 text-base font-semibold">{item.name || `Comparison ${index + 1}`}</summary>
      <div className="space-y-5 pt-3"><div className="flex items-end gap-3"><label className="min-w-0 flex-1 text-xs font-medium text-gray-600">{channel ? "Channel name" : "Comparison name"}<input required maxLength={100} className={field} value={item.name} onChange={event => update(index, { ...item, name: event.target.value })} /></label>
        {definition.items.length > 1 && <button type="button" className={command} aria-label={`Remove comparison ${index + 1}`} title={`Remove comparison ${index + 1}`} onClick={() => onChange({ ...definition, items: definition.items.filter((_, at) => index !== at) })}><Trash2 size={16} /></button>}
      </div>
      <div className="grid min-w-0 gap-6 xl:grid-cols-2">
        <AmountSources label="Revenue" context={context} limit={limit} sources={revenueSources(item)}
          onChange={([revenue, ...additional_revenue]) => update(index, { ...item, revenue, additional_revenue })} />
        <AmountSources label={definition.kind === "return" ? "Spending" : "Cost"} context={context} limit={channel ? 1 : limit}
          sources={item.costs} onChange={costs => update(index, { ...item, costs })} />
      </div>
      </div>
    </details>)}
    {definition.return_view !== "combined" && <button type="button" className={command} disabled={definition.items.length >= 6} onClick={addComparison}><Plus size={16} />{channel ? "Add channel" : "Add comparison"}</button>}
  </section>
}
