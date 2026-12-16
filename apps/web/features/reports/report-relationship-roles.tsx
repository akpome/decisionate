"use client"

import { useDecisionateText } from "@/app/use-decisionate-language"
import { SearchableSelect } from "@/components/searchable-select"
import { metricIdentity, type CatalogDataset } from "@/features/relationships/types"
import { TriangleAlert, X } from "lucide-react"
import { useId, type ReactNode } from "react"
import { retainRelationshipRoles, type ReportMetricKey, type RelationshipRoles } from "./pair-directions"

export function ReportRelationshipRoles({ metrics, datasets, roles, grain, legacyCorrelations = false, children, onChange }: {
  metrics: ReportMetricKey[]; datasets: CatalogDataset[]
  grain: string; legacyCorrelations?: boolean; children?: ReactNode
  roles?: RelationshipRoles; onChange: (roles: RelationshipRoles) => void
}) {
  const { t } = useDecisionateText()
  const expenseWarningId = useId()
  const { outcome, inputs } = retainRelationshipRoles(roles, metrics)
  const label = (metric: ReportMetricKey) => {
    const dataset = datasets.find(item => item.dataset_id === metric.dataset_id)
    return `${dataset?.metrics.find(item => item.metric_key === metric.metric_key)?.label || metric.metric_key} (${dataset?.dataset_label || `${t("Dataset")} ${metric.dataset_id}`})`
  }
  const reference = ({ dataset_id, metric_key }: ReportMetricKey) => ({ dataset_id, metric_key })
  const inputOptions = outcome ? metrics.filter(metric => metric.dataset_id !== outcome.dataset_id)
    .map(metric => ({ value: metricIdentity(metric), label: label(metric), metric })) : []
  const chosenInputs = inputs.map(metricIdentity)
  const canChooseInputs = inputOptions.length > 0
  const toggleInput = (value: string) => {
    const option = inputOptions.find(item => item.value === value)
    if (!outcome || !option) return
    onChange({ outcome, inputs: chosenInputs.includes(value) ? inputs.filter(item => metricIdentity(item) !== value) : [...inputs, reference(option.metric)] })
  }

  return <section aria-label={t("Forecast and correlation metrics")} className="@container min-w-0 space-y-4">
    <h2 className="text-base font-semibold">{t("Forecast and correlation metrics")}</h2>
    <div className="grid min-w-0 items-start gap-3 @min-[30rem]:grid-cols-2">
      <label className="block text-xs font-medium text-gray-600">{t("Outcome / revenue metric to forecast")}
        <select className="mt-1 min-h-10 w-full min-w-0 rounded-md border border-gray-300 bg-white px-2 text-sm font-normal text-gray-950" value={outcome ? metricIdentity(outcome) : ""}
          onChange={event => {
            const next = metrics.find(metric => metricIdentity(metric) === event.target.value)
            onChange(retainRelationshipRoles({ outcome: next ? reference(next) : null, inputs }, metrics))
          }}>
          <option value="">{t("Choose an outcome metric")}</option>
          {metrics.map(metric => <option key={metricIdentity(metric)} value={metricIdentity(metric)}>{label(metric)}</option>)}
        </select>
      </label>
      <div className="min-w-0 space-y-2">
        <SearchableSelect label={t("Input / expense metrics")} disabled={!canChooseInputs} describedBy={canChooseInputs ? expenseWarningId : undefined}
          placeholder={t(!outcome ? "Choose an outcome first" : !inputOptions.length ? "Select a metric from another dataset first" : "Choose or search metrics")}
          emptyLabel={t("No matching metrics.")} options={inputOptions} value={chosenInputs} onChange={toggleInput} />
        {canChooseInputs && <p id={expenseWarningId} className="flex items-start gap-2 text-sm text-amber-900">
          <TriangleAlert size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>{t("Only include expenses you have a clear reason to expect will directly affect the outcome. For example, ad spend may affect online orders; office rent usually does not. This analysis cannot prove cause and effect.")}</span>
        </p>}
        {inputs.length > 0 && <ul aria-label={t("Selected input / expense metrics")} className="flex max-h-32 min-w-0 flex-wrap gap-2 overflow-y-auto">
          {inputs.map(metric => <li key={metricIdentity(metric)} className="flex min-w-0 max-w-full items-center rounded-md border border-gray-200 bg-white pl-2 text-xs text-gray-800">
            <span className="min-w-0 break-words [overflow-wrap:anywhere]">{label(metric)}</span>
            <button type="button" onClick={() => toggleInput(metricIdentity(metric))} aria-label={`${t("Remove metric")}: ${label(metric)}`} title={`${t("Remove metric")}: ${label(metric)}`}
              className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-gray-500 hover:bg-gray-100 hover:text-gray-900">
              <X size={14} aria-hidden="true" />
            </button>
          </li>)}
        </ul>}
      </div>
    </div>
    <p role="status" className="text-sm text-gray-600">{t(!outcome ? legacyCorrelations ? "Saved relationship settings are still in use." : "No forecast or correlation selected."
      : grain === "daily" ? "Forecast: next 7 days." : grain === "weekly" ? "Forecast: next 4 weeks."
      : "No forecast for this grouping. Choose daily or weekly for a forecast.")}{outcome && " "}{outcome && t(inputs.length ? "Correlation is on." : "No inputs selected for correlation.")}</p>
    {children}
  </section>
}
