import type { DatasetMergeColumn, DatasetMergeDefinition, DatasetSummary } from "@/lib/api"

type StoredMergeDefinition = Omit<DatasetMergeDefinition, "columns"> & {
  columns: (DatasetMergeColumn & { value_dictionary?: unknown })[]
}

export function savedMergeDefinition(dataset: DatasetSummary | undefined): DatasetMergeDefinition | undefined {
  if (dataset?.source_type !== "merged") return
  try {
    const definition = JSON.parse(dataset.source_config || "{}").merge_definition as StoredMergeDefinition | undefined
    if (!definition?.left || !definition.right || !Array.isArray(definition.columns) || !definition.columns.length) return
    const { left, right, columns } = definition
    if (left.dataset_id === right.dataset_id || [left, right].some(source =>
      !Number.isSafeInteger(source.dataset_id) || source.dataset_id < 1 || !source.date_column)) return
    // Old one-sided mappings cannot be represented as pairs without changing the result.
    if (columns.some(column => !column?.left_column || !column.right_column ||
      (column.value_dictionary != null && (!Array.isArray(column.value_dictionary) || column.value_dictionary.length > 0)) ||
      (column.value_mappings ?? []).some(pair => typeof pair?.left_value !== "string" ||
        typeof pair.right_value !== "string" || typeof pair.output_value !== "string"))) return
    return definition
  } catch {
    return undefined
  }
}
