"use client"

import { useDecisionateText } from "@/app/use-decisionate-language"
import type { DatasetSummary, EntityMatchingRun, EntityMetricTotal } from "@/lib/api"

type SourceSummary = EntityMatchingRun["summary"]
const metricKey = (source: string, column: string) => JSON.stringify([source, column])

export function EntitySummaryBySource({ summary, datasets, totals }: {
  summary: SourceSummary
  datasets: Pick<DatasetSummary, "id" | "file_name">[]
  totals: EntityMetricTotal[]
}) {
  const { t } = useDecisionateText()
  const legacyKeys = new Map<string, string | null>()
  const sources = datasets.map(dataset => ({ ...dataset, keys: totals.map(total => {
    const column = total.columns[dataset.id]
    if (!column) return null
    const key = metricKey(String(dataset.id), column)
    const label = `${dataset.file_name} (#${dataset.id}) / ${column.replaceAll("_", " ")}`
    // The web and API may deploy separately. Older summaries expose only their display labels.
    const previous = legacyKeys.get(label)
    legacyKeys.set(label, previous === undefined || previous === key ? key : null)
    return key
  }) }))
  const rows = summary.flatMap(entity => {
    const metrics = new Map(entity.metrics.flatMap(metric => {
      const key = metric.source_dataset_id && metric.source_column
        ? metricKey(metric.source_dataset_id, metric.source_column) : legacyKeys.get(metric.label)
      return key ? [[key, metric] as const] : []
    }))
    return sources.flatMap(source => {
      const values = source.keys.map(key => key === null ? null : metrics.get(key))
      return values.some(Boolean) ? [{ key: `${entity.canonical_key}:${source.id}`, name: entity.name, source: source.file_name, values }] : []
    })
  })
  if (!rows.length) return null

  return <details open className="mt-5 border-t pt-4">
    <summary className="cursor-pointer font-semibold">{t("Entity summary by source (first 100 entities)")}</summary>
    <div className="mt-3 max-h-80 overflow-auto" tabIndex={0} role="region" aria-label={t("Entity summary by source")}>
      <table className="w-full text-left text-sm">
        <thead className="sticky top-0 bg-gray-50">
          <tr className="border-b">
            <th scope="col" className="p-2">{t("Entity")}</th>
            <th scope="col" className="p-2">{t("Source")}</th>
            {totals.map(total => <th key={total.name} scope="col" className="p-2">{total.name}</th>)}
          </tr>
        </thead>
        <tbody>{rows.map(row => <tr key={row.key} className="border-b last:border-0">
          <th scope="row" className="p-2 font-medium">{row.name}</th>
          <td className="p-2">{row.source}</td>
          {row.values.map((metric, index) => <td key={totals[index].name} className="p-2 tabular-nums">
            {metric ? [metric.value.toLocaleString(undefined, { maximumFractionDigits: 2 }), metric.currency ?? (metric.unit === "count" ? "" : metric.unit)].filter(Boolean).join(" ")
              : <span className="text-gray-600">{t(metric === null ? "Not included" : "Missing source data")}</span>}
          </td>)}
        </tr>)}</tbody>
      </table>
    </div>
  </details>
}
