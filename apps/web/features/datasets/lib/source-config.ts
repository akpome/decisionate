type DatasetSourceConfig = {
  ingestion_mode?: string
  entity_type?: string
  original_file_name?: string
  file_extension?: string
  file_format?: string
  stored_file_format?: string
  join_aggregation_type?: string
  join_period?: string
  standalone_join?: boolean
  merge_missing_date_rows?: number
  match_start_date?: string
  match_end_date?: string
}

function cleanStringValue(
  value: unknown
) {
  return typeof value === "string"
    ? value.trim() || undefined
    : undefined
}

export function parseDatasetSourceConfig(
  sourceConfig?: string | null
): DatasetSourceConfig | null {
  if (!sourceConfig) {
    return null
  }

  try {
    const parsedConfig =
      JSON.parse(sourceConfig)

    if (
      parsedConfig &&
      typeof parsedConfig === "object" &&
      !Array.isArray(parsedConfig)
    ) {
      return {
        ingestion_mode:
          cleanStringValue(
            parsedConfig.ingestion_mode
          ),
        entity_type: cleanStringValue(parsedConfig.entity_type),
        original_file_name:
          cleanStringValue(
            parsedConfig.original_file_name
          ),
        file_extension:
          cleanStringValue(
            parsedConfig.file_extension
          ),
        file_format:
          cleanStringValue(
            parsedConfig.file_format
          ),
        stored_file_format:
          cleanStringValue(
            parsedConfig.stored_file_format
          ),
        join_aggregation_type: cleanStringValue(parsedConfig.join_definition?.aggregation_type),
        join_period: cleanStringValue(parsedConfig.join_definition?.join_period),
        standalone_join: parsedConfig.standalone_join === true,
        merge_missing_date_rows: Number.isSafeInteger(parsedConfig.merge_missing_date_rows) ? parsedConfig.merge_missing_date_rows : undefined,
        match_start_date: cleanStringValue(parsedConfig.entity_matching_definition?.start_date),
        match_end_date: cleanStringValue(parsedConfig.entity_matching_definition?.end_date),
      }
    }
  } catch {
    return null
  }

  return null
}

export function getDatasetSourceDetails(
  sourceType?: string | null,
  sourceConfig?: string | null,
  sourceLabel?: string | null
) {
  const parsedConfig =
    parseDatasetSourceConfig(
      sourceConfig
    )
  const format =
    parsedConfig?.file_format ||
    cleanStringValue(sourceType) ||
    "csv"
  const formattedFormat =
    cleanStringValue(sourceLabel) ||
    formatSourceValue(format)
  const isUpload =
    parsedConfig?.ingestion_mode ===
    "upload"

  return {
    config: parsedConfig,
    format,
    formattedFormat,
    label: isUpload
      ? `Uploaded ${formattedFormat}`
      : formattedFormat,
    ingestionMode:
      parsedConfig?.ingestion_mode ||
      null,
    originalFileName:
      parsedConfig?.original_file_name ||
      null,
    fileExtension:
      parsedConfig?.file_extension ||
      null,
    storedFileFormat:
      parsedConfig?.stored_file_format ||
      null,
  }
}

export function formatSourceValue(
  value?: string | null
) {
  return (
    cleanStringValue(value) || "csv"
  )
    .replace(/_/g, " ")
    .toUpperCase()
}
