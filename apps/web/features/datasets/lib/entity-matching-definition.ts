import type { DatasetSummary, EntityMatchingPayload, EntityMetricTotal } from "@/lib/api"

type SavedMatch = {
  definition: EntityMatchingPayload
  recovered: boolean
}

export function savedEntityMatchingDefinition(dataset: DatasetSummary | undefined): SavedMatch | undefined {
  if (dataset?.source_type !== "entity_matching") return
  try {
    const config = JSON.parse(dataset.source_config || "{}")
    const history = config?.entity_history
    if (!history) return
    const saved = config.entity_matching_definition as EntityMatchingPayload | undefined
    const datasetIds = saved?.dataset_ids ?? config.derived_from_dataset_ids
    const entityType = saved?.entity_type ?? config.entity_type
    const keyColumns = saved?.key_columns ?? config.key_columns
    if (!Array.isArray(datasetIds) || datasetIds.length < 2 || datasetIds.length > 10 ||
      new Set(datasetIds).size !== datasetIds.length || datasetIds.some(id => !Number.isSafeInteger(id) || id < 1) ||
      (entityType !== "customer" && entityType !== "product") ||
      datasetIds.some(id => !Array.isArray(keyColumns?.[id]) || keyColumns[id].length !== 1)) return

    let totals = saved?.metric_totals
    if (!totals) {
      const stored = (history.metric_totals ?? []) as EntityMetricTotal[]
      const recoveredTotals: EntityMetricTotal[] = stored.map(total => ({ name: total.name, columns: {} }))
      for (const id of datasetIds) {
        const source = String(id)
        const pairs = stored.flatMap((total, index) => total.columns[source] ? [{ index, column: total.columns[source] }] : [])
        const columns: string[] = config.metric_columns?.[source] ?? []
        pairs.forEach(({ index, column }, position) => {
          const prefix = `metric_${source}__`
          // Earlier compact matches retained the original metric list in
          // total order, but repeated columns could make that order ambiguous.
          const recovered = column.startsWith(prefix) ? column.slice(prefix.length)
            : columns.length === 1 ? columns[0] : columns.length === pairs.length ? columns[position] : undefined
          if (recovered) recoveredTotals[index].columns[source] = recovered
        })
      }
      totals = recoveredTotals
    }
    return {
      recovered: !saved,
      definition: {
        dataset_ids: datasetIds,
        entity_type: entityType,
        dataset_name: dataset.file_name.replace(/\.parquet$/i, ""),
        key_columns: keyColumns,
        date_columns: Object.fromEntries(datasetIds.map(id => [String(id), (saved?.date_columns ?? config.date_columns)?.[id] ?? ""])),
        start_date: saved?.start_date,
        end_date: saved?.end_date,
        metric_totals: totals,
        approved_match_keys: saved?.approved_match_keys ?? [],
        confirm_distinct_records: saved?.confirm_distinct_records ?? false,
      },
    }
  } catch {
    return undefined
  }
}
