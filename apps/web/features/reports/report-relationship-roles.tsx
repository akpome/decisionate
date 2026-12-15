"use client"

import { useDecisionateText } from "@/app/use-decisionate-language"
import { metricIdentity, type CatalogDataset } from "@/features/relationships/types"
import { retainRelationshipRoles, type ReportMetricKey, type RelationshipRoles } from "./pair-directions"

export function ReportRelationshipRoles({ metrics, datasets, roles, onChange }: {
  metrics: ReportMetricKey[]; datasets: CatalogDataset[]
  roles?: RelationshipRoles; onChange: (roles: RelationshipRoles) => void
}) {
  const { t } = useDecisionateText()
  const { outcome, inputs } = retainRelationshipRoles(roles, metrics)
  const label = (metric: ReportMetricKey) => {
    const dataset = datasets.find(item => item.dataset_id === metric.dataset_id)
    return `${dataset?.metrics.find(item => item.metric_key === metric.metric_key)?.label || metric.metric_key} (${dataset?.dataset_label || `${t("Dataset")} ${metric.dataset_id}`})`
  }
  const availableInputs = outcome ? metrics.filter(metric => metric.dataset_id !== outcome.dataset_id) : []
  const chosenInputs = new Set(inputs.map(metricIdentity))
  const reference = ({ dataset_id, metric_key }: ReportMetricKey) => ({ dataset_id, metric_key })

  return <section aria-label={t("Forecast and correlation metrics")} className="@container mb-5 min-w-0 space-y-2 border-b border-gray-200 pb-4">
    <h3 className="text-sm font-semibold">{t("Forecast and correlation metrics")}</h3>
    <div className="grid min-w-0 items-start gap-3 @min-[30rem]:grid-cols-2">
      <label className="block text-sm font-medium">{t("Outcome metric to forecast")}
        <select className="mt-1 min-h-10 w-full min-w-0 rounded-md border border-gray-300 bg-white px-2 text-sm font-normal text-gray-950" value={outcome ? metricIdentity(outcome) : ""}
          onChange={event => {
            const next = metrics.find(metric => metricIdentity(metric) === event.target.value)
            onChange(retainRelationshipRoles({ outcome: next ? reference(next) : null, inputs }, metrics))
          }}>
          <option value="">{t("Choose an outcome metric")}</option>
          {metrics.map(metric => <option key={metricIdentity(metric)} value={metricIdentity(metric)}>{label(metric)}</option>)}
        </select>
      </label>
      {outcome && availableInputs.length > 0 && <fieldset className="min-w-0 space-y-2">
        <legend className="text-sm font-medium">{t("Input / expense metrics")}</legend>
        {availableInputs.map(metric => {
          const id = metricIdentity(metric)
          return <label key={id} className="flex min-w-0 items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={chosenInputs.has(id)} onChange={event => onChange({ outcome, inputs: event.target.checked
              ? [...inputs, reference(metric)] : inputs.filter(input => metricIdentity(input) !== id) })} />
            <span className="min-w-0 break-words">{label(metric)}</span>
          </label>
        })}
      </fieldset>}
    </div>
  </section>
}
