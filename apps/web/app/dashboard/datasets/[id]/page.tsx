"use client"

import {
  useEffect,
  useRef,
  useState,
} from "react"
import {
  useParams,
  useRouter,
} from "next/navigation"
import Link from "next/link"
import {
  useAuth,
} from "@clerk/nextjs"
import {
  ArrowLeft,
  BarChart3,
  FileText,
  LineChart,
  Pencil,
  RefreshCw,
  Table2,
} from "lucide-react"
import { useDecisionateText } from "@/app/use-decisionate-language"
import { MetricCard } from "@/features/dashboard/components/metric-card"
import { DashboardPageHeader } from "@/features/dashboard/components/dashboard-page-header"
import { DatasetSelector } from "@/features/dashboard/components/dataset-selector"
import {
  MetricSelector,
  formatMetricLabel,
} from "@/features/dashboard/components/metric-selector"
import {
  AIAnalysisPanel,
} from "@/features/ai/components/analysis-panel"
import {
  AnalysisStatus,
} from "@/features/ai/components/analysis-status"
import { ApiError, getDatasetAIAnalysis, getDatasetDetails, isDatasetNotFound, type AIAnalysis, type DatasetMetricRecommendations, type LinkedEntityTotals as EntityTotals, type EntityMatchSummary } from "@/lib/api"
import { CuratedMetricPicker, getRecommendedMetricKeys } from "@/features/datasets/components/curated-metric-picker"
import { LinkedEntityTotals } from "@/features/datasets/components/linked-entity-totals"
import { EntitySummaryBySource } from "@/features/datasets/components/entity-summary-by-source"
import { refreshDatasetMetrics, saveMetricSelectionWithRecovery } from "@/features/datasets/lib/metric-selection-save"
import {
  useActiveWorkspace,
} from "@/lib/use-active-workspace"
import {
  useWorkspaceAccess,
} from "@/lib/use-workspace-access"
import {
  formatSourceValue,
  getDatasetSourceDetails,
} from "@/features/datasets/lib/source-config"

type DatasetCellValue =
  | string
  | number
  | boolean
  | null
  | undefined

type DatasetRow =
  Record<string, DatasetCellValue>

const unavailableDataset = {
  message: "This dataset isn't available in your current workspace.",
  retryable: false,
}

type PreviewColumn = {
  key: string
  label: string
  columnsBySource?: Map<string, string>
}

type DatasetMetric = {
  column: string
  total: number
  average: number
  aggregation?: string
}

type MetricProfileField = {
  column: string
  role: string
  status: string
  score: number
  confidence: number
  reason: string
  exclusion_reason?: string | null
  completeness: number
  distinct_count: number
  unique_ratio: number
  registry?: {
    canonical_name: string
    business_definition: string
    target_or_driver: string
  } | null
}

type MetricSelectionProfile = {
  curated_recommendations?: DatasetMetricRecommendations
  objective: string
  recommended_metric_columns: string[]
  ambiguous_metric_columns: string[]
  advanced_metric_columns?: string[]
  available_metric_columns?: string[]
  dimension_columns?: string[]
  time_columns?: string[]
  excluded_columns?: string[]
  fields: MetricProfileField[]
}

type DatasetDetails = {
  file_name: string
  source_type?: string | null
  source_label?: string | null
  source_config?: string | null
  row_count: number
  column_count: number
  columns?: string[]
  numeric_columns?: string[]
  selected_metric_columns?: string[]
  metric_selection_configured?: boolean
  metric_profile?: MetricSelectionProfile
  metrics?: DatasetMetric[]
  ai_analysis?: AIAnalysis
  analysis_status?:
    | "pending"
    | "running"
    | "complete"
    | "failed"
    | null
  analysis_completed_at?: string | null
  anomalies?: Record<string, unknown> | null
  preview?: DatasetRow[]
  entity_totals?: EntityTotals | null
  entity_match_summary?: EntityMatchSummary | null
}

type MetricSelectionRetry =
  | { action: "save"; columns: string[]; objective: string; restoreRecommended: boolean }
  | { action: "refresh" }

const LINKED_PREVIEW_COLUMNS = new Map([
  ["record_date", "Date"],
  ["identity", "Identity"],
  ["canonical_name", "Matched name"],
  ["source_dataset", "Source"],
  ["match_status", "Match status"],
])

const LINKED_SOURCE_NAME_FIELDS = {
  product: ["product_name", "item_name", "name"],
  customer: ["customer_name", "contact_name", "account_name", "company_name", "name"],
}

function linkedSourceNameColumns(columns: string[], entityType?: string) {
  const bySource = new Map<string, { key: string; rank: number }[]>()
  if (entityType !== "product" && entityType !== "customer") return bySource
  const preferredFields = LINKED_SOURCE_NAME_FIELDS[entityType]
  for (const key of columns) {
    const alias = /^source_(\d+)__(.+)$/.exec(key)
    if (!alias) continue
    const [, source, field] = alias
    const rank = preferredFields.indexOf(field.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_"))
    if (rank < 0) continue
    const names = bySource.get(source) ?? []
    names.push({ key, rank })
    bySource.set(source, names)
  }
  for (const names of bySource.values()) names.sort((a, b) => a.rank - b.rank)
  return bySource
}

function linkedOverviewColumns(columns: string[], selectedMetrics: string[]): PreviewColumn[] {
  const available = new Set(columns)
  const overview = [...LINKED_PREVIEW_COLUMNS]
    .filter(([column]) => available.has(column))
    .map(([key, label]): PreviewColumn => ({ key, label }))
  const grouped = new Map<string, Map<string, string>>()

  for (const key of new Set(selectedMetrics)) {
    if (!available.has(key) || LINKED_PREVIEW_COLUMNS.has(key)) continue
    const alias = /^(metric|source)_(\d+)__(.+)$/.exec(key)
    if (!alias) {
      overview.push({ key, label: formatMetricLabel(key) })
      continue
    }

    const [, kind, source, name] = alias
    const group = `${kind}:${name}`
    let columnsBySource = grouped.get(group)
    if (!columnsBySource) {
      columnsBySource = new Map()
      grouped.set(group, columnsBySource)
      overview.push({ key, label: `${kind === "source" ? "Raw " : ""}${formatMetricLabel(name)}`, columnsBySource })
    }
    columnsBySource.set(source, key)
  }
  return overview
}

function getErrorMessage(
  error: unknown,
  fallback: string
) {
  return error instanceof Error &&
    error.message
    ? error.message
    : fallback
}

function getDatasetRouteId(
  routeId: string | string[] | undefined
) {
  const rawRouteId =
    Array.isArray(routeId)
      ? routeId[0]
      : routeId

  if (!rawRouteId) {
    return null
  }

  const datasetId = Number(rawRouteId)

  return Number.isInteger(datasetId) &&
    datasetId > 0
    ? datasetId
    : null
}

function formatPreviewValue(
  value: DatasetCellValue
) {
  if (
    value === null ||
    value === undefined ||
    value === ""
  ) {
    return "—"
  }

  if (typeof value === "boolean") {
    return value ? "True" : "False"
  }

  return String(value)
}

function truncatePreviewValue(
  value: string,
  maxLength = 160
) {
  if (value.length <= maxLength) {
    return value
  }

  return `${value.slice(0, maxLength - 3)}...`
}

function getPreviewNumericColumns(
  columns: string[],
  preview: DatasetRow[] | undefined
) {
  if (!preview?.length) {
    return []
  }

  return columns.filter(column => {
    const values = preview
      .map(row => row[column])
      .filter(
        (value): value is number =>
          typeof value === "number" &&
          Number.isFinite(value)
      )

    return (
      values.length === preview.length &&
      values.length > 0
    )
  })
}

function getSelectedMetricColumns(
  dataset: DatasetDetails
) {
  if (Array.isArray(dataset.selected_metric_columns)) {
    return dataset.selected_metric_columns
  }
  const savedCuratedSelection = dataset.metric_profile?.curated_recommendations?.savedSelection
  if (dataset.metric_selection_configured !== false && Array.isArray(savedCuratedSelection)) {
    return savedCuratedSelection
  }
  if (
    dataset.metric_selection_configured === false
  ) {
    return dataset.metric_profile?.recommended_metric_columns ??
      dataset.selected_metric_columns ??
      dataset.numeric_columns ??
      dataset.metrics?.map(
        metric => metric.column
      ) ??
      []
  }

  return dataset.selected_metric_columns ??
    dataset.metric_profile?.recommended_metric_columns ??
    dataset.numeric_columns ??
    dataset.metrics?.map(
      metric => metric.column
    ) ??
    []
}

export default function DatasetDetailsPage() {
  const params = useParams()
  const router = useRouter()
  const { t } = useDecisionateText()

  const [dataset, setDataset] =
    useState<DatasetDetails | null>(null)
  const [selectedMetric, setSelectedMetric] =
    useState<string>()
  const [selectedMetricColumns, setSelectedMetricColumns] =
    useState<string[]>([])
  const [metricObjective, setMetricObjective] =
    useState("general_business")
  const [columnSearch, setColumnSearch] =
    useState("")
  const [showLinkedSourceDetails, setShowLinkedSourceDetails] = useState(false)
  const [savingMetricSelection, setSavingMetricSelection] =
    useState(false)
  const [metricSelectionError, setMetricSelectionError] =
    useState("")
  const [metricSelectionNotice, setMetricSelectionNotice] = useState("")
  const [metricSelectionRetry, setMetricSelectionRetry] = useState<MetricSelectionRetry | null>(null)
  const metricSelectionRequest = useRef(0)

  const [loading, setLoading] =
    useState(true)
  const [metricAnalysisLoading, setMetricAnalysisLoading] =
    useState(false)
  const [metricAnalysisError, setMetricAnalysisError] =
    useState(false)
  const [metricAnalysisRetryKey, setMetricAnalysisRetryKey] =
    useState(0)
  const [loadError, setLoadError] =
    useState<{ message: string; retryable: boolean } | null>(null)
  const [datasetLoadRetryKey, setDatasetLoadRetryKey] =
    useState(0)
  const [previewTableWidth, setPreviewTableWidth] =
    useState(0)
  const previewTableRef =
    useRef<HTMLTableElement>(null)
  const previewTopScrollRef =
    useRef<HTMLDivElement>(null)
  const previewHorizontalScrollRef =
    useRef<HTMLDivElement>(null)

  const {
    isLoaded: authLoaded,
    isSignedIn,
    userId,
  } = useAuth()
  const {
    activeWorkspaceId,
    workspaceVersion,
  } = useActiveWorkspace(userId ?? undefined)
  const {
    canManageWorkspaceData,
  } = useWorkspaceAccess(userId ?? undefined)

  useEffect(() => {
    if (!authLoaded) {
      return
    }

    if (!isSignedIn || !userId) {
      queueMicrotask(() => {
        setLoading(false)
        setLoadError({ message: "Sign in to view this dataset.", retryable: false })
      })
      return
    }

    const currentUserId = userId
    const datasetId =
      getDatasetRouteId(params.id)
    let ignoreResult = false

    async function loadDataset() {
      metricSelectionRequest.current += 1
      setSavingMetricSelection(false)
      setDataset(null)
      setSelectedMetric(undefined)
      setSelectedMetricColumns([])
      setMetricObjective("general_business")
      setColumnSearch("")
      setShowLinkedSourceDetails(false)
      setMetricSelectionError("")
      setMetricSelectionNotice("")
      setMetricSelectionRetry(null)
      setLoadError(null)
      setLoading(true)

      if (datasetId === null) {
        if (ignoreResult) {
          return
        }

        setLoadError(unavailableDataset)
        setLoading(false)
        return
      }

      try {
        const data = await getDatasetDetails(
          datasetId,
          currentUserId,
          activeWorkspaceId,
          { includeAIAnalysis: false }
        )

        if (ignoreResult) {
          return
        }

        setDataset(data)
        setSelectedMetric(undefined)
        setSelectedMetricColumns(
          getSelectedMetricColumns(data)
        )
        setMetricObjective(
          data.metric_profile?.objective ??
          "general_business"
        )
      } catch (error) {
        if (!ignoreResult) {
          // A stale link after sign-in is expected; a missing backing file is a separate error.
          if (isDatasetNotFound(error) || (error instanceof ApiError && error.status === 403 && error.message === "Access denied")) {
            setLoadError(unavailableDataset)
          } else {
            console.error(error)
            setLoadError({ message: getErrorMessage(error, "Could not load dataset."), retryable: true })
          }
        }
      } finally {
        if (!ignoreResult) {
          setLoading(false)
        }
      }
    }

    loadDataset()

    return () => {
      ignoreResult = true
      metricSelectionRequest.current += 1
    }
  }, [
    params.id,
    activeWorkspaceId,
    authLoaded,
    datasetLoadRetryKey,
    isSignedIn,
    userId,
    workspaceVersion,
  ])

  useEffect(() => {
    const datasetId = getDatasetRouteId(params.id)
    const availableMetricColumns = new Set(
      dataset?.metrics?.map(metric => metric.column) ?? []
    )

    if (
      !userId ||
      !datasetId ||
      !selectedMetric ||
      availableMetricColumns.has(selectedMetric)
    ) {
      return
    }

    queueMicrotask(() =>
      setSelectedMetric(undefined)
    )
  }, [
    activeWorkspaceId,
    dataset,
    params.id,
    selectedMetric,
    userId,
  ])

  const datasetId =
    getDatasetRouteId(params.id)
  const metricColumns = dataset?.metrics?.map(
    metric => metric.column
  ) ?? []
  const previewColumns =
    dataset?.columns ??
    (dataset?.preview?.[0]
      ? Object.keys(dataset.preview[0])
      : [])
  const isCompactLinkedDataset = dataset?.source_type === "entity_matching" &&
    previewColumns.includes("identity") && !previewColumns.includes("source_dataset_id")
  const hasLinkedHistory = dataset?.source_type === "entity_matching" &&
    previewColumns.includes("record_date") && previewColumns.includes("match_status") &&
    (isCompactLinkedDataset || previewColumns.includes("source_dataset_id"))
  const showLinkedOverview = hasLinkedHistory && !isCompactLinkedDataset && !showLinkedSourceDetails
  const columnsInView: PreviewColumn[] = isCompactLinkedDataset
    ? previewColumns.filter(key => key !== "canonical_name").map(key => ({ key, label: LINKED_PREVIEW_COLUMNS.get(key) ?? key }))
    : showLinkedOverview
    ? linkedOverviewColumns(previewColumns, getSelectedMetricColumns(dataset))
    : previewColumns.map(key => ({ key, label: key }))
  const normalizedColumnSearch =
    columnSearch.trim().toLowerCase()
  const visiblePreviewColumns = normalizedColumnSearch
    ? columnsInView.filter(({ label }) =>
      label.toLowerCase().includes(normalizedColumnSearch)
    )
    : columnsInView
  const profile = dataset?.metric_profile
  const profileFields = profile?.fields ?? []
  const dimensionColumns = profile?.dimension_columns ?? profileFields.filter(field => field.role === "dimension").map(field => field.column)
  const timeColumns = profile?.time_columns ?? profileFields.filter(field => field.role === "time").map(field => field.column)
  const excludedColumns = profile?.excluded_columns ?? profileFields.filter(field => field.status === "excluded").map(field => field.column)
  const profileMetricColumns = profile?.available_metric_columns
    ? [
      ...profile.available_metric_columns,
      ...(profile.advanced_metric_columns ?? []),
    ]
    : dataset?.numeric_columns ??
      getPreviewNumericColumns(
        previewColumns,
        dataset?.preview
      )
  const numericMetricColumns = new Set(profileMetricColumns)
  const metricFieldByColumn = new Map(
    profileFields.map(field => [
      field.column,
      field,
    ])
  )
  const recommendedMetricColumns =
    dataset?.metric_profile?.recommended_metric_columns ??
    Array.from(numericMetricColumns)
  const ambiguousMetricColumns =
    dataset?.metric_profile?.ambiguous_metric_columns ?? []
  const curatedRecommendations = dataset?.metric_profile?.curated_recommendations
  const showCuratedPicker = Boolean(curatedRecommendations?.uiEnabled && curatedRecommendations.grain)
  const selectedMetricColumnSet = new Set(
    selectedMetricColumns
  )
  const effectiveSelectedMetric =
    selectedMetric &&
    metricColumns.includes(selectedMetric)
      ? selectedMetric
      : undefined
  const previewColumnSignature =
    visiblePreviewColumns.map(column => column.key).join("\u0000")

  useEffect(() => {
    const table = previewTableRef.current
    if (!table) {
      return
    }

    const updateTableWidth = () => {
      setPreviewTableWidth(table.scrollWidth)
    }
    const frame = window.requestAnimationFrame(
      updateTableWidth
    )
    const observer = typeof ResizeObserver === "function"
      ? new ResizeObserver(updateTableWidth)
      : null
    observer?.observe(table)
    if (!observer) window.addEventListener("resize", updateTableWidth)

    return () => {
      window.cancelAnimationFrame(frame)
      if (!observer) window.removeEventListener("resize", updateTableWidth)
      observer?.disconnect()
    }
  }, [
    dataset?.file_name,
    dataset?.preview?.length,
    previewColumnSignature,
    showLinkedOverview,
  ])

  useEffect(() => {
    if (
      !userId ||
      !datasetId ||
      !effectiveSelectedMetric
    ) {
      queueMicrotask(() => {
        setMetricAnalysisLoading(false)
        setMetricAnalysisError(false)
      })
      return
    }

    const safeDatasetId = datasetId
    const currentUserId = userId
    const metric = effectiveSelectedMetric
    let ignoreResult = false
    queueMicrotask(() => {
      setMetricAnalysisLoading(true)
      setMetricAnalysisError(false)
    })

    async function loadMetricAIAnalysis() {
      try {
        const result =
          await getDatasetAIAnalysis(
            safeDatasetId,
            currentUserId,
            activeWorkspaceId,
            metric
          )

        if (!ignoreResult) {
          setDataset(current =>
            current
              ? {
                ...current,
                ai_analysis: {
                  ...result.ai_analysis,
                  metric: result.metric,
                },
              }
              : current
          )
        }
      } catch {
        if (!ignoreResult) {
          setMetricAnalysisError(true)
        }
      } finally {
        if (!ignoreResult) {
          setMetricAnalysisLoading(false)
        }
      }
    }

    void loadMetricAIAnalysis()

    return () => {
      ignoreResult = true
    }
  }, [
    activeWorkspaceId,
    datasetId,
    effectiveSelectedMetric,
    metricAnalysisRetryKey,
    userId,
  ])

  if (loading) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="rounded-xl border bg-white px-4 py-3 text-sm text-gray-600"
      >
        Loading dataset...
      </div>
    )
  }

  if (!dataset) {
    return (
      <div
        role="alert"
        className="flex flex-col gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 sm:flex-row sm:items-center sm:justify-between"
      >
        <span>{loadError?.message ?? unavailableDataset.message}</span>
        <div className="flex flex-wrap items-center gap-3">
          <Link
            href="/datasets"
            className="inline-flex items-center gap-1.5 rounded-md border border-red-200 bg-white px-3 py-1 text-xs font-medium hover:bg-red-50"
          >
            <ArrowLeft size={14} aria-hidden="true" />
            Back to Datasets
          </Link>
          {loadError?.retryable && (
            <button
              type="button"
              onClick={() => setDatasetLoadRetryKey(currentKey => currentKey + 1)}
              className="rounded-md border border-red-200 bg-white px-3 py-1 text-xs font-medium hover:bg-red-50"
            >
              Retry dataset load
            </button>
          )}
        </div>
      </div>
    )
  }

  const sourceDetails =
    getDatasetSourceDetails(
      dataset.source_type,
      dataset.source_config,
      dataset.source_label
    )
  const sourceNameColumns = showLinkedOverview
    ? linkedSourceNameColumns(previewColumns, sourceDetails.config?.entity_type)
    : undefined
  const metrics =
    (dataset.metrics ?? []).filter(
      metric =>
        selectedMetricColumnSet.has(metric.column)
    )
  const displayedMetrics =
    prioritizeDatasetMetrics(
      metrics,
      effectiveSelectedMetric
    )

  function handleMetricChange(
    metric: string | undefined
  ) {
    setSelectedMetric(metric)
  }

  function handleMetricColumnToggle(
    column: string,
    checked: boolean
  ) {
    setSelectedMetricColumns(currentColumns => {
      if (checked) {
        return currentColumns.includes(column)
          ? currentColumns
          : [...currentColumns, column]
      }

      return currentColumns.filter(
        currentColumn => currentColumn !== column
      )
    })
    setMetricSelectionError("")
    setMetricSelectionNotice("")
    setMetricSelectionRetry(null)
  }

  function applyRefreshedDataset(refreshedDataset: DatasetDetails) {
    setDataset(refreshedDataset)
    setSelectedMetricColumns(getSelectedMetricColumns(refreshedDataset))
    setMetricObjective(refreshedDataset.metric_profile?.objective ?? metricObjective)
    setSelectedMetric(currentMetric => refreshedDataset.metrics?.some(metric => metric.column === currentMetric)
      ? currentMetric : undefined)
  }

  async function saveMetricSelection(
    columns: string[],
    objective = metricObjective,
    selectRecommendedMetricColumns = false,
  ) {
    if (
      !userId ||
      !datasetId ||
      !canManageWorkspaceData ||
      savingMetricSelection
    ) {
      return
    }

    const requestId = ++metricSelectionRequest.current
    try {
      setSavingMetricSelection(true)
      setMetricSelectionError("")
      setMetricSelectionNotice("")
      setMetricSelectionRetry(null)

      const result = await saveMetricSelectionWithRecovery({
        datasetId, columns, objective,
        userId,
        workspaceId: activeWorkspaceId,
        restoreRecommended: selectRecommendedMetricColumns,
        policyVersion: showCuratedPicker ? curatedRecommendations?.policyVersion : undefined,
      })
      if (requestId !== metricSelectionRequest.current) return
      if (!result.saved) {
        setMetricSelectionError(result.message)
        setMetricSelectionRetry(result.retryable ? {
          action: "save", columns, objective, restoreRecommended: selectRecommendedMetricColumns,
        } : null)
        return
      }

      const selection = result.selection
      setDataset(current => current ? {
        ...current,
        ...selection,
        metric_selection_configured: true,
        metric_profile: selection.metric_profile ?? current.metric_profile,
        metrics: current.metrics?.filter(metric => selection.selected_metric_columns.includes(metric.column)),
      } : current)
      setSelectedMetricColumns(selection.selected_metric_columns)
      setMetricObjective(selection.metric_profile?.objective ?? objective)
      setMetricSelectionNotice("Metrics saved.")
      try {
        const refreshedDataset = result.dataset ?? await refreshDatasetMetrics(datasetId, userId, activeWorkspaceId)
        if (requestId === metricSelectionRequest.current) applyRefreshedDataset(refreshedDataset)
      } catch {
        if (requestId === metricSelectionRequest.current) {
          setMetricSelectionNotice("Metrics saved. Updated results are temporarily unavailable.")
          setMetricSelectionRetry({ action: "refresh" })
        }
      }
    } catch {
      if (requestId === metricSelectionRequest.current) {
        setMetricSelectionError("We couldn't confirm your changes were saved. Your selections are still here. Please try again.")
        setMetricSelectionRetry({ action: "save", columns, objective, restoreRecommended: selectRecommendedMetricColumns })
      }
    } finally {
      if (requestId === metricSelectionRequest.current) setSavingMetricSelection(false)
    }
  }

  async function handleRefreshSavedMetrics() {
    if (!datasetId || !userId || savingMetricSelection) return
    const requestId = ++metricSelectionRequest.current
    setSavingMetricSelection(true)
    try {
      const refreshedDataset = await refreshDatasetMetrics(datasetId, userId, activeWorkspaceId)
      if (requestId !== metricSelectionRequest.current) return
      applyRefreshedDataset(refreshedDataset)
      setMetricSelectionNotice("Metrics saved.")
      setMetricSelectionRetry(null)
    } catch {
      if (requestId === metricSelectionRequest.current) {
        setMetricSelectionNotice("Metrics saved. Updated results are temporarily unavailable.")
      }
    } finally {
      if (requestId === metricSelectionRequest.current) setSavingMetricSelection(false)
    }
  }

  async function handleSaveMetricSelection() {
    await saveMetricSelection(selectedMetricColumns)
  }

  async function handleResetMetricSelection() {
    const defaultColumns = recommendedMetricColumns
    setSelectedMetricColumns(defaultColumns)
    await saveMetricSelection(defaultColumns, metricObjective, true)
  }

  async function handleUnselectAllMetricSelection() {
    setSelectedMetricColumns([])
    await saveMetricSelection([])
  }

  async function handleObjectiveChange(
    objective: string
  ) {
    await saveMetricSelection(
      [],
      objective,
      true,
    )
  }

  const isMergedDataset = dataset.source_type === "merged"
  const linkedAnalysisLink = hasLinkedHistory && (sourceDetails.config?.entity_type === "customer" || dataset.entity_totals) && <Link
    href={`/business-analysis/${sourceDetails.config?.entity_type === "customer" ? "retention" : "product-sales"}?linked_dataset=${datasetId}`}
    className="inline-flex items-center gap-2 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm font-medium text-blue-700 hover:bg-blue-100">
    <BarChart3 size={16} aria-hidden="true" />{sourceDetails.config?.entity_type === "customer" ? "Compare repeat purchases" : "Compare product sales"}
  </Link>
  const missingMergeDates = sourceDetails.config?.merge_missing_date_rows ?? 0
  const header = (
      <DashboardPageHeader
        leading={
          <Link
            href="/datasets"
            className="inline-flex items-center gap-2 text-sm text-gray-500 hover:text-gray-700"
          >
            <ArrowLeft size={16} />
            Back to Datasets
          </Link>
        }
        title={dataset.file_name}
        description={
          <>
            {dataset.row_count} rows •{" "}
            {isCompactLinkedDataset ? columnsInView.length : dataset.column_count} columns •{" "}
            {sourceDetails.label}
            {sourceDetails.originalFileName && (
              <span className="mt-1 block break-all text-xs text-gray-400">
                Original file: {sourceDetails.originalFileName}
              </span>
            )}
          </>
        }
        actions={
          <div className="flex min-w-0 flex-wrap gap-3">
            <div className="w-full min-w-0 sm:w-72">
              <DatasetSelector
                allowClear={false}
                value={datasetId ?? undefined}
                onChange={(nextDatasetId) => {
                  if (
                    nextDatasetId &&
                    nextDatasetId !== datasetId
                  ) {
                    router.push(
                      `/datasets/${nextDatasetId}`
                    )
                  }
                }}
                ariaLabel="Select dataset details"
              />
            </div>

            <Link
              href={`/business-analysis/forecasts?dataset=${datasetId ?? ""}`}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium text-gray-700 transition hover:bg-gray-50 sm:w-auto"
            >
              <LineChart size={16} />
              Forecast
            </Link>

            <Link
              href={`/dashboard?dataset=${datasetId ?? ""}`}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium text-gray-700 transition hover:bg-gray-50 sm:w-auto"
            >
              <BarChart3 size={16} />
              Dashboard
            </Link>

            <Link
              href={`/business-analysis?dataset=${datasetId ?? ""}${effectiveSelectedMetric ? `&metric=${encodeURIComponent(effectiveSelectedMetric)}` : ""}`}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium text-gray-700 transition hover:bg-gray-50 sm:w-auto"
            >
              <Table2 size={16} />
              Performance Insights
            </Link>

            <Link
              href={`/business-analysis?dataset=${datasetId ?? ""}${effectiveSelectedMetric ? `&metric=${encodeURIComponent(effectiveSelectedMetric)}` : ""}`}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium text-gray-700 transition hover:bg-gray-50 sm:w-auto"
            >
              <FileText size={16} />
              Cross-dataset report
            </Link>


          </div>
        }
      />
  )

  const summary = <>
      <section className="rounded-2xl border bg-white p-5 shadow-sm sm:p-6">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="text-lg font-semibold">
              Dataset metric
            </h2>

            <p className="text-sm text-gray-500">
              Choose a metric to focus the summary cards and analysis.
            </p>
          </div>
        </div>

        <label className="mt-5 block max-w-xl space-y-2">
          <span className="text-sm font-medium text-gray-700">
            Metric
          </span>

          <MetricSelector
            ariaLabel="Select dataset metric"
            metrics={metricColumns}
            value={effectiveSelectedMetric}
            disabled={
              metricColumns.length === 0
            }
            placeholder={
              metricColumns.length === 0
                ? "No numeric metrics"
                : "All Metrics"
            }
            onChange={(metric) => {
              void handleMetricChange(metric)
            }}
          />
        </label>

        <p className="mt-3 max-w-full break-words text-sm text-gray-500">
          {effectiveSelectedMetric
            ? `Focused on ${formatMetricLabel(effectiveSelectedMetric)}.`
            : "Showing all detected numeric metrics."}
        </p>
      </section>

      {metricAnalysisLoading && (
        <AnalysisStatus kind="loading" />
      )}

      {metricAnalysisError && (
        <AnalysisStatus
          kind="unavailable"
          onRetry={() =>
            setMetricAnalysisRetryKey(
              currentKey => currentKey + 1
            )
          }
        />
      )}

      {dataset.analysis_status &&
        ["pending", "running"].includes(
          dataset.analysis_status
        ) && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-2xl border border-[var(--decisionate-brand-primary-ring)] bg-[var(--decisionate-brand-primary-soft)] px-4 py-3 text-xs text-[var(--decisionate-brand-primary-text)] shadow-sm"
        >
          Historical data is ready. Dataset analysis is running in the
          background.
        </div>
      )}

      {!metricAnalysisLoading &&
        dataset.ai_analysis &&
        (!effectiveSelectedMetric ||
          dataset.ai_analysis.metric === effectiveSelectedMetric) && (
        <AIAnalysisPanel
          analysis={dataset.ai_analysis}
          title="Dataset analysis"
          metric={effectiveSelectedMetric}
          className="rounded-2xl p-5 shadow-sm sm:p-6"
        />
      )}

      {sourceDetails.config && (
        <div className="rounded-2xl border bg-white p-5 shadow-sm sm:p-6">
          <h2 className="mb-4 text-xl font-semibold">
            Source
          </h2>

          <div className="grid gap-4 text-sm md:grid-cols-2">
            <AnalyticsField
              label="Ingestion"
              value={
                sourceDetails.ingestionMode ||
                "Unknown"
              }
            />
            <AnalyticsField
              label="Format"
              value={formatSourceValue(
                sourceDetails.format
              )}
            />
            {sourceDetails.storedFileFormat && (
              <AnalyticsField
                label="Stored format"
                value={formatSourceValue(
                  sourceDetails.storedFileFormat
                )}
              />
            )}
            {hasLinkedHistory && <AnalyticsField label={t("Matching dates")}
              value={sourceDetails.config.match_start_date || sourceDetails.config.match_end_date
                ? `${sourceDetails.config.match_start_date || t("All earlier dates")} ${t("to")} ${sourceDetails.config.match_end_date || t("All later dates")}`
                : t("All records")} />}
            <AnalyticsField
              label="Original file"
              value={
                sourceDetails.originalFileName ||
                dataset.file_name
              }
            />
            <AnalyticsField
              label="Extension"
              value={
                sourceDetails.fileExtension ||
                "Unknown"
              }
            />
          </div>
        </div>
      )}

      {/* Metrics */}

      <div>
        <div className="mb-4">
          <h2 className="text-2xl font-bold">
            Metrics
          </h2>
        </div>

        {displayedMetrics.length ? (
          <div className="grid gap-6 md:grid-cols-3">
            {displayedMetrics.map((metric) => (
              <MetricCard
                key={metric.column}
                title={formatMetricLabel(metric.column)}
                value={metric.total ?? "Not available"}
                description={metric.aggregation ? metric.aggregation.replaceAll("_", " ") : "Sum of values"}
              />
            ))}
          </div>
        ) : (
          <div className="rounded-xl border border-dashed bg-gray-50 p-4 text-sm text-gray-500">
            No numeric metrics were detected for this dataset yet.
          </div>
        )}
      </div>

      {linkedAnalysisLink}
      {!isCompactLinkedDataset && dataset.entity_totals && <LinkedEntityTotals totals={dataset.entity_totals} />}
      {isCompactLinkedDataset && dataset.entity_match_summary && (
        <details className="border-t border-gray-200 py-4">
          <summary className="cursor-pointer text-sm font-semibold">{t("Match summary")}</summary>
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            {([
              ["Identities", dataset.entity_match_summary.identity_count],
              ["Rows matched across sources", dataset.entity_match_summary.linked_row_count],
              ["Unlinked source rows", dataset.entity_match_summary.unlinked_row_count],
            ] as const).map(([label, value]) => <div key={label}>
              <p className="text-xs text-gray-600">{t(label)}</p>
              <p className="mt-1 text-lg font-semibold tabular-nums">{value.toLocaleString()}</p>
            </div>)}
          </div>
          {dataset.entity_totals && <div className="mt-4"><LinkedEntityTotals totals={dataset.entity_totals} /></div>}
          <EntitySummaryBySource summary={dataset.entity_match_summary.summary} datasets={dataset.entity_match_summary.datasets} totals={dataset.entity_match_summary.totals} />
        </details>
      )}
  </>

  const previewHeading = (
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-xl font-semibold">
                Dataset Preview
              </h2>
              {dataset.source_type === "joined" && canManageWorkspaceData && datasetId && <Link href={`/datasets/join?from=${datasetId}`}
                className="inline-flex min-h-10 items-center gap-2 rounded-md border border-gray-300 bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50">
                <Pencil size={16} aria-hidden="true" />{t("Edit join")}
              </Link>}
              {isMergedDataset && canManageWorkspaceData && datasetId && <Link href={`/datasets/merge?from=${datasetId}`}
                className="inline-flex min-h-10 items-center gap-2 rounded-md border border-gray-300 bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50">
                <Pencil size={16} aria-hidden="true" />{t("Edit merge")}
              </Link>}
              {hasLinkedHistory && canManageWorkspaceData && datasetId && <Link href={`/datasets/entity-matching?from=${datasetId}`}
                className="inline-flex min-h-10 items-center gap-2 rounded-md border border-gray-300 bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50">
                <Pencil size={16} aria-hidden="true" />{t("Edit match")}
              </Link>}
              {hasLinkedHistory && !isCompactLinkedDataset && (
                <div role="group" aria-label="Linked dataset view" className="inline-flex rounded-md border border-gray-200 bg-white p-0.5">
                  {([false, true] as const).map(detailsView => (
                    <button
                      key={String(detailsView)}
                      type="button"
                      aria-pressed={showLinkedSourceDetails === detailsView}
                      onClick={() => {
                        if (showLinkedSourceDetails === detailsView) return
                        setShowLinkedSourceDetails(detailsView)
                        setColumnSearch("")
                      }}
                      className={`h-9 rounded px-3 text-sm ${showLinkedSourceDetails === detailsView ? "bg-blue-50 font-medium text-blue-700" : "text-gray-700 hover:bg-gray-50"}`}
                    >
                      {detailsView ? "Source details" : "Overview"}
                    </button>
                  ))}
                </div>
              )}
              <label className="block w-full sm:w-64">
                <span className="sr-only">
                  Search columns
                </span>
                <input
                  type="search"
                  value={columnSearch}
                  onChange={(event) => {
                    setColumnSearch(event.target.value)
                  }}
                  placeholder="Search columns"
                  aria-label="Search dataset columns by name"
                  className="h-10 w-full rounded-xl border border-gray-200 bg-white px-3 text-sm text-gray-900 outline-none transition placeholder:text-gray-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                />
              </label>
            </div>
            {!showLinkedOverview && !showCuratedPicker && <p className="mt-1 max-w-2xl text-sm text-gray-500">
              {isCompactLinkedDataset
                ? "Use the table checkboxes to choose the combined metrics for analysis."
                : "Decisionate recommends business metrics automatically; use the table checkboxes to choose any columns for metric calculations."}
            </p>}
            {isMergedDataset && missingMergeDates > 0 && <p className="mt-1 text-sm text-amber-800">
              {missingMergeDates.toLocaleString()} {t(missingMergeDates === 1 ? "row kept without a date." : "rows kept without a date.")}
            </p>}
          </div>

          {canManageWorkspaceData && !showLinkedOverview && !showCuratedPicker && (
            <div className="flex shrink-0 flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  void handleUnselectAllMetricSelection()
                }}
                disabled={savingMetricSelection}
                className="inline-flex h-10 items-center justify-center rounded-xl border border-gray-200 bg-white px-4 text-sm font-medium text-gray-700 transition hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-60"
              >
                Unselect all columns
              </button>
              <button
                type="button"
                onClick={() => {
                  void handleResetMetricSelection()
                }}
                disabled={savingMetricSelection}
                className="inline-flex h-10 items-center justify-center rounded-xl border border-gray-200 bg-white px-4 text-sm font-medium text-gray-700 transition hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-60"
              >
                Reset to system defaults
              </button>
              <button
                type="button"
                onClick={() => {
                  void handleSaveMetricSelection()
                }}
                disabled={savingMetricSelection}
                className="inline-flex h-10 items-center justify-center rounded-xl bg-blue-600 px-4 text-sm font-medium text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {savingMetricSelection
                  ? "Saving..."
                  : "Save column selection"}
              </button>
            </div>
          )}
        </div>
  )

  const previewMetricControls = <>
        {!showLinkedOverview && dataset.metric_profile && (
          <div className="mb-4 grid gap-3 rounded-xl border border-blue-100 bg-blue-50 p-4 text-sm text-blue-950 md:grid-cols-[minmax(0,220px)_1fr]">
            <label className="flex flex-col gap-1 font-medium">
              Business objective
              <select
                value={metricObjective}
                onChange={(event) => {
                  void handleObjectiveChange(event.target.value)
                }}
                disabled={
                  !canManageWorkspaceData ||
                  savingMetricSelection
                }
                className="h-10 rounded-lg border border-blue-200 bg-white px-3 font-normal text-gray-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <option value="general_business">
                  General business
                </option>
                <option value="increase_revenue">
                  Increase revenue
                </option>
                <option value="profitability">
                  Improve profitability
                </option>
                <option value="reduce_expenses">
                  Reduce expenses
                </option>
                <option value="cash_flow">
                  Improve cash flow
                </option>
                <option value="qualified_leads">
                  Generate qualified leads
                </option>
                <option value="retention">
                  Improve customer retention
                </option>
                <option value="marketing_return">
                  Improve marketing return
                </option>
              </select>
            </label>
            <div className="space-y-2">
              <p>
                <span className="font-semibold">
                  Recommended:
                </span>{" "}
                {recommendedMetricColumns.length > 0
                  ? recommendedMetricColumns.join(", ")
                  : "No metric candidates yet."}
              </p>
              {ambiguousMetricColumns.length > 0 && (
                <p>
                  <span className="font-semibold">
                    Needs confirmation:
                  </span>{" "}
                  {ambiguousMetricColumns.join(", ")}.
                  Select these only when they represent a business measure.
                </p>
              )}
              <p className="text-xs text-blue-800">
                {dimensionColumns.length} dimension(s),{" "}
                {timeColumns.length} time field(s), and{" "}
                {excludedColumns.length} excluded field(s) were identified automatically.
              </p>
            </div>
          </div>
        )}

        {!showLinkedOverview && showCuratedPicker && curatedRecommendations && <CuratedMetricPicker
          recommendations={curatedRecommendations}
          selected={selectedMetricColumns}
          dimensions={[...new Set([...dimensionColumns, ...timeColumns])]}
          disabled={!canManageWorkspaceData}
          saving={savingMetricSelection}
          onChange={columns => {
            setSelectedMetricColumns(columns)
            setMetricSelectionError("")
            setMetricSelectionNotice("")
            setMetricSelectionRetry(null)
          }}
          onSave={() => { void handleSaveMetricSelection() }}
          onRestore={() => {
            setSelectedMetricColumns(getRecommendedMetricKeys(curatedRecommendations))
            void saveMetricSelection([], metricObjective, true)
          }}
        />}

        {metricSelectionError && (
          <div
            role="alert"
            className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
          >
            <p className="min-w-0 flex-1 basis-64">{metricSelectionError}</p>
            {metricSelectionRetry?.action === "save" && <button
              type="button"
              onClick={() => {
                void saveMetricSelection(metricSelectionRetry.columns, metricSelectionRetry.objective, metricSelectionRetry.restoreRecommended)
              }}
              disabled={savingMetricSelection}
              className="inline-flex h-10 shrink-0 items-center gap-2 rounded-md border border-red-200 bg-white px-3 font-medium disabled:opacity-60"
            ><RefreshCw size={16} aria-hidden="true" className={savingMetricSelection ? "animate-spin" : ""} />Retry save</button>}
          </div>
        )}
        {metricSelectionNotice && (
          <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-700">
            <p className="min-w-0 flex-1 basis-64">{metricSelectionNotice}</p>
            {metricSelectionRetry?.action === "refresh" && <button
              type="button"
              onClick={() => { void handleRefreshSavedMetrics() }}
              disabled={savingMetricSelection}
              className="inline-flex h-10 shrink-0 items-center gap-2 rounded-md border border-gray-200 bg-white px-3 font-medium disabled:opacity-60"
            ><RefreshCw size={16} aria-hidden="true" className={savingMetricSelection ? "animate-spin" : ""} />Refresh results</button>}
          </div>
        )}
  </>

  const previewRows = <>
        {previewTableWidth > 0 && (
          <div
            ref={previewTopScrollRef}
            className="dataset-preview-top-scroll mb-2 overflow-x-auto"
            onScroll={(event) => {
              const tableScroll =
                previewHorizontalScrollRef.current
              if (
                tableScroll &&
                tableScroll.scrollLeft !==
                  event.currentTarget.scrollLeft
              ) {
                tableScroll.scrollLeft =
                  event.currentTarget.scrollLeft
              }
            }}
            role="region"
            aria-label="Horizontal scroll for dataset preview"
          >
            <div
              aria-hidden="true"
              className="h-px"
              style={{
                width: `${previewTableWidth}px`,
              }}
            />
          </div>
        )}

        <div>
          <div
            ref={previewHorizontalScrollRef}
            className="dataset-preview-horizontal-scroll overflow-x-auto"
            onScroll={(event) => {
              const topScroll =
                previewTopScrollRef.current
              if (
                topScroll &&
                topScroll.scrollLeft !==
                  event.currentTarget.scrollLeft
              ) {
                topScroll.scrollLeft =
                  event.currentTarget.scrollLeft
              }
            }}
          >
            <table
              ref={previewTableRef}
              aria-label={`Preview rows for ${dataset.file_name}`}
              className="min-w-full border-collapse text-sm"
            >
            <thead className="bg-gray-50">
              <tr>
                {visiblePreviewColumns.map(({ key: column, label }) => {
                  const metricField =
                    metricFieldByColumn.get(column)

                  return (
                    <th
                      key={column}
                      className="border-b px-4 py-3 text-left font-medium text-gray-600"
                    >
                      <label className="flex min-w-0 items-center gap-2">
                        {!showLinkedOverview && !showCuratedPicker && (!isCompactLinkedDataset || numericMetricColumns.has(column)) && <input
                          type="checkbox"
                          checked={selectedMetricColumnSet.has(column)}
                          disabled={
                            !canManageWorkspaceData ||
                            savingMetricSelection
                          }
                          onChange={(event) => {
                            handleMetricColumnToggle(
                              column,
                              event.target.checked
                            )
                          }}
                          title={
                            metricField?.reason ??
                            "Include this column as a metric"
                          }
                          aria-label={`Use ${column} as a metric`}
                          className="h-4 w-4 shrink-0 accent-blue-600"
                        />}
                        <span className="truncate">
                          {label}
                        </span>
                      </label>
                    </th>
                  )
                })}
              </tr>
            </thead>

            <tbody>
              {dataset.preview?.length &&
              visiblePreviewColumns.length > 0 ? (
                dataset.preview.map(
                  (
                    row,
                    index: number
                  ) => (
                    <tr key={index}>
                      {visiblePreviewColumns.map(
                        ({ key, columnsBySource }) => {
                          // Linked rows carry values from just one source. Do not substitute another source's value.
                          const sourceId = String(row.source_dataset_id)
                          const column = columnsBySource ? columnsBySource.get(sourceId) : key
                          const previewValue =
                            formatPreviewValue(column === undefined ? undefined : row[column])
                          const displayValue =
                            truncatePreviewValue(previewValue)
                          const sourceName = key === "canonical_name"
                            ? sourceNameColumns?.get(sourceId)?.map(field => {
                                const value = row[field.key]
                                return typeof value === "string" || typeof value === "number" ? String(value).trim() : ""
                              }).find(Boolean)
                            : undefined

                          return (
                            <td
                              key={key}
                              className="max-w-xs align-top border-b px-4 py-2 text-gray-700"
                            >
                              <div
                                className="block max-w-xs truncate"
                                title={
                                  displayValue !== previewValue
                                    ? previewValue
                                    : undefined
                                }
                              >
                                {displayValue}
                              </div>
                              {sourceName && (
                                <div className="mt-0.5 max-w-xs truncate text-xs text-gray-600" title={sourceName}>
                                  Source name: {sourceName}
                                </div>
                              )}
                            </td>
                          )
                        }
                      )}
                    </tr>
                  )
                )
              ) : (
                <tr>
                  <td
                    colSpan={visiblePreviewColumns.length || 1}
                    className="px-4 py-6 text-sm text-gray-500"
                  >
                    {normalizedColumnSearch
                      ? "No columns match your search."
                      : "No preview rows available."}
                  </td>
                </tr>
              )}
            </tbody>
            </table>
          </div>
        </div>

        {!showLinkedOverview && (previewColumns.length === 0 ? (
          <p className="mt-3 text-sm text-gray-500">
            No columns are available in this dataset.
          </p>
        ) : numericMetricColumns.size === 0 ? (
          <p className="mt-3 text-sm text-gray-500">
            No numeric columns were detected in this dataset.
          </p>
        ) : (
          <p className="mt-3 text-sm text-gray-500">
            {isCompactLinkedDataset
              ? "Combined metrics are selected by default. Select or unselect them with the table checkboxes."
              : "Recommended metrics are used by default. Select or unselect any source column with the table checkboxes."}
          </p>
        ))}
  </>

  const preview = <div className="rounded-2xl border bg-white p-5 shadow-sm sm:p-6">
    {previewHeading}
    {previewMetricControls}
    {previewRows}
  </div>

  return <div className="space-y-8">
    {header}
    {dataset.entity_match_summary?.warnings?.map(warning => <p key={warning} className="text-sm text-amber-800">{warning}</p>)}
    {summary}
    {preview}
  </div>
}

function AnalyticsField({
  label,
  value,
}: {
  label: string
  value: string
}) {
  return (
    <div className="rounded-xl border bg-gray-50 p-4">
      <p className="text-xs font-medium uppercase text-gray-500">
        {label}
      </p>

      <p className="mt-2 break-all text-gray-800">
        {value}
      </p>
    </div>
  )
}

function prioritizeDatasetMetrics(
  metrics: DatasetMetric[],
  selectedMetric: string | undefined
) {
  if (!selectedMetric) {
    return metrics
  }

  return [
    ...metrics.filter(
      metric =>
        metric.column === selectedMetric
    ),
    ...metrics.filter(
      metric =>
        metric.column !== selectedMetric
    ),
  ]
}
