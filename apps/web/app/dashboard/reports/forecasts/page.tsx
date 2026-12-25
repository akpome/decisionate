"use client"

import { ForecastChart } from "@/features/dashboard/components/forecast-chart"
import { AnalysisTools } from "@/features/reports/analysis-tools"
import { makeForecastChartRows, toFiniteForecastNumber } from "@/features/dashboard/lib/forecast-chart-data"
import { useEffect, useState, type ReactNode } from "react"
import { useUser } from "@clerk/nextjs"
import Link from "next/link"
import { useDecisionateText } from "@/app/use-decisionate-language"
import {
  LineChart,
  RefreshCw,
} from "lucide-react"
import { RecommendationCard }
  from "@/features/dashboard/components/recommendation-card"
import { ForecastSummaryCard }
  from "@/features/dashboard/components/forecast-summary-card"
import { ForecastBasis } from "@/features/dashboard/components/forecast-basis"
import { ForecastNextStep } from "@/features/dashboard/components/forecast-next-step"
import { workspaceCurrency } from "@/lib/currency"
import { formatSavedForecastDate, SavedForecasts, type SavedForecast } from "@/features/dashboard/components/saved-forecasts"
import { BudgetPlanner } from "@/features/budget-planner/budget-planner"
import { spendingTestRecommendation } from "@/features/budget-planner/spending-test-recommendation"
import type { BudgetResult } from "@/features/budget-planner/types"
import { DatasetDimensionFilter, dimensionFilterLabel } from "@/features/datasets/components/dimension-filter"
import type { DimensionFilter } from "@/lib/api"

import { ApiError, type DatasetSummary, type DecisionConfidenceScore, type ForecastResponse, type ForecastPeriodFilter, type DashboardAggregation, type DashboardValueAggregation, getDatasets, getDatasetMetrics, getForecast } from "@/lib/api";
import {
  useActiveWorkspace,
} from "@/lib/use-active-workspace"
import {
  useWorkspaceAccess,
} from "@/lib/use-workspace-access"
import {
  WorkspaceAccessNotice,
} from "@/features/dashboard/components/workspace-access-notice"
import {
  getDatasetSourceDetails,
} from "@/features/datasets/lib/source-config"

import { DatasetSelector } from "@/features/dashboard/components/dataset-selector"
import { DashboardPageHeader } from "@/features/dashboard/components/dashboard-page-header"
import {
  MetricSelector,
  formatMetricLabel,
} from "@/features/dashboard/components/metric-selector"
import {
  getAIAnalysisLearningContext,
} from "@/features/ai/lib/analysis-copy"
import {
  AIAnalysisPanel,
} from "@/features/ai/components/analysis-panel"

// Forecast error helper: converts unknown failures into readable UI messages.
function getForecastPageErrorMessage(
  error: unknown,
  fallbackMessage: string
) {
  return error instanceof Error
    ? error.message
    : fallbackMessage
}

function getForecastUnavailableMessage(
  error: unknown
) {
  if (error instanceof ApiError && error.status === 503) {
    return error.message
  }
  const message =
    getForecastPageErrorMessage(
      error,
      ""
    )

  if (message === "No date column found") {
    return "This dataset does not include a recognizable date column, so a time-based forecast cannot be created from it. Choose a dataset with a date, month, year, time, period, or quarter column."
  }

  if (message === "No numeric column found") {
    return "This dataset does not include a numeric metric column to forecast. Choose a dataset with at least one numeric measure."
  }

  if (message.includes("is not numeric")) {
    return "The selected metric is not numeric, so it cannot be forecasted. Choose a numeric metric from this dataset."
  }

  if (message.includes("not found")) {
    return "The selected metric is not available in this dataset anymore. Choose another metric from this dataset."
  }

  if (message === "Not enough data") {
    return "This forecast window does not contain enough grouped periods to model a trend. Choose a longer duration or a finer group-by interval."
  }

  if (error instanceof ApiError && error.status === 400) {
    return message
  }

  return ""
}

function formatForecastNumber(
  value: number
) {
  return value.toLocaleString()
}

function getConservativeConfidence(
  first: DecisionConfidenceScore,
  second: DecisionConfidenceScore,
): DecisionConfidenceScore {
  const confidenceRank: Record<
    DecisionConfidenceScore,
    number
  > = {
    low: 0,
    medium: 1,
    high: 2,
  }

  return confidenceRank[first] <= confidenceRank[second]
    ? first
    : second
}

function getInitialForecastDatasetId() {
  if (typeof window === "undefined") {
    return undefined
  }

  const params =
    new URLSearchParams(
      window.location.search
    )
  const value =
    params.get("dataset")

  if (!value) {
    return undefined
  }

  const datasetId = Number(value)

  return Number.isInteger(datasetId) &&
    datasetId > 0
    ? datasetId
    : undefined
}

function formatForecastPeriodLabel(
  period: ForecastPeriodFilter
) {
  const labels: Record<ForecastPeriodFilter, string> = {
    "1m": "1 month",
    "1q": "1 quarter",
    "6m": "6 months",
    "1y": "1 year",
    "2y": "2 years",
    "3y": "3 years",
    "5y": "5 years",
    all: "up to 3 years of history",
  }

  return labels[period]
}

function formatForecastStartDate(value: string) {
  if (!value) {
    return "first available period"
  }

  const [year, month, day] = value.split("-")

  return year && month && day
    ? `${month}/${day}/${year}`
    : value
}

function formatForecastAggregationLabel(
  aggregation: DashboardAggregation
) {
  const labels: Record<DashboardAggregation, string> = {
    daily: "daily",
    weekly: "weekly",
    monthly: "monthly",
    quarterly: "quarterly",
  }

  return labels[aggregation]
}

function formatForecastValueAggregationLabel(
  aggregationType: DashboardValueAggregation
) {
  const labels: Record<DashboardValueAggregation, string> = {
    sum: "summed",
    count: "counted",
    avg: "averaged",
    min: "minimum",
    max: "maximum",
  }

  return labels[aggregationType]
}

function getForecastModelQualityStatus(
  modelQuality: NonNullable<
    ForecastResponse["forecast"]["model_quality"]
  >
) {
  const reliability =
    modelQuality.reliability ?? "limited"

  if (reliability === "limited") {
    return {
      label: "Limited validation history or coverage",
      className: "border-amber-200 bg-amber-50 text-amber-800",
    }
  }

  if (reliability === "low") {
    return {
      label: "Low reliability: high forecast error",
      className: "border-red-200 bg-red-50 text-red-800",
    }
  }

  if (reliability === "moderate") {
    return {
      label: "Review before acting: moderate forecast error",
      className: "border-amber-200 bg-amber-50 text-amber-800",
    }
  }

  return {
    label: "Good validation signal",
    className: "border-green-200 bg-green-50 text-green-800",
  }
}

export default function ForecastsPage() {
  const { t } = useDecisionateText()
  const { user } = useUser()
  const {
    activeWorkspaceId,
    workspaceVersion,
  } =
    useActiveWorkspace(user?.id)
  const {
    activeWorkspace,
    canManageWorkspaceData,
    canCreateDecisions,
    loadingWorkspaceAccess,
  } = useWorkspaceAccess(user?.id, { backgroundRefresh: true })

  // Dataset and forecast state: controls which dataset metric is being forecasted.
  const [selectedDatasetId, setSelectedDatasetId] =
    useState<number>()

  const [datasets, setDatasets] =
    useState<DatasetSummary[]>([])
  const [
    datasetMetricColumns,
    setDatasetMetricColumns,
  ] = useState<string[]>([])
  const [
    metricsDatasetId,
    setMetricsDatasetId,
  ] = useState<number>()
  const [
    metricsLoadFailedDatasetId,
    setMetricsLoadFailedDatasetId,
  ] = useState<number>()

  const [liveForecast, setForecast] =
    useState<ForecastResponse | null>(null)
  const [forecastOwner, setForecastOwner] = useState("")
  const [spendingPreview, setSpendingPreview] = useState<{ view: string; result: BudgetResult; jobId?: string } | null>(null)
  const [openedForecast, setOpenedForecast] = useState<{ scope: string; record: SavedForecast } | null>(null)
  const forecastScope = JSON.stringify([user?.id, activeWorkspaceId])
  const saved = openedForecast?.scope === forecastScope && !loadingWorkspaceAccess ? openedForecast.record : null
  const forecast = saved?.forecast ?? liveForecast

  const [selectedMetric, setSelectedMetric] =
    useState<string>()
  const [dateColumns, setDateColumns] = useState<string[]>([])
  const [selectedDateColumn, setSelectedDateColumn] = useState<string>()
  const [periodFilter, setPeriodFilter] =
    useState<ForecastPeriodFilter>("all")
  const [aggregation, setAggregation] =
    useState<DashboardAggregation>("monthly")
  const [aggregationType, setAggregationType] =
    useState<DashboardValueAggregation>("sum")
  const [startDate, setStartDate] =
    useState("")
  const [seasonalBusiness, setSeasonalBusiness] = useState(false)
  const [dimensionFilter, setDimensionFilter] = useState<DimensionFilter>()

  const [loading, setLoading] =
    useState(false)
  const [
    forecastRefreshVersion,
    setForecastRefreshVersion,
  ] = useState(0)
  const [datasetLoadRetryKey, setDatasetLoadRetryKey] =
    useState(0)
  const [
    datasetsLoading,
    setDatasetsLoading,
  ] = useState(false)
  const [
    metricsLoading,
    setMetricsLoading,
  ] = useState(false)
  const [metricsLoadError, setMetricsLoadError] =
    useState("")
  const [metricLoadRetryKey, setMetricLoadRetryKey] =
    useState(0)

  const [pageError, setPageError] =
    useState("")
  const [
    forecastUnavailableMessage,
    setForecastUnavailableMessage,
  ] = useState("")

  const selectedDataset =
    datasets.find(
      (dataset) =>
        dataset.id === selectedDatasetId
    )
  const forecastMetricColumns =
    forecast?.forecast
      ?.available_metrics ?? []
  const metricsReadyForSelectedDataset =
    metricsDatasetId === selectedDatasetId
  const availableForecastMetrics =
    metricsReadyForSelectedDataset
      ? datasetMetricColumns
      : forecastMetricColumns
  const availableDateColumns = metricsReadyForSelectedDataset && dateColumns.length
    ? dateColumns : forecast?.forecast.date_column ? [forecast.forecast.date_column] : []
  const resolvedDateColumn = selectedDateColumn || forecast?.forecast.date_column || ""
  const selectedDatasetSource =
    selectedDataset && !saved
      ? getDatasetSourceDetails(
          selectedDataset.source_type,
          selectedDataset.source_config,
          selectedDataset.source_label
        )
      : forecast
        ? getDatasetSourceDetails(
            forecast.source_type,
            forecast.source_config,
            forecast.source_label
          )
      : null

  const metricName = forecast ? formatMetricLabel(forecast.forecast.value_column) +
    (forecast.forecast.currency ? ` (${forecast.forecast.currency})` : "") : ""

  // Load datasets for this page; only an explicit URL dataset is preselected.
  useEffect(() => {
    if (!user?.id) return
    const userId = user.id
    let ignoreResult = false

    async function loadDefaultDataset() {
      try {
        setOpenedForecast(null)
        setSpendingPreview(null)
        setPageError("")
        setDatasets([])
        setSelectedDatasetId(undefined)
        setSelectedMetric(undefined)
        setDateColumns([])
        setSelectedDateColumn(undefined)
        setPeriodFilter("all")
        setAggregation("monthly")
        setAggregationType("sum")
        setStartDate("")
        setSeasonalBusiness(false)
        setDimensionFilter(undefined)
        setDatasetMetricColumns([])
        setMetricsDatasetId(undefined)
        setMetricsLoadFailedDatasetId(
          undefined
        )
        setMetricsLoadError("")
        setMetricsLoading(false)
        setForecast(null)
        setDatasetsLoading(true)

        const [datasetsResult] =
          await Promise.allSettled([
            getDatasets(
              userId,
              activeWorkspaceId,
              user?.primaryEmailAddress?.emailAddress
            ),
          ])

        if (ignoreResult) {
          return
        }

        if (datasetsResult.status === "rejected") {
          throw datasetsResult.reason
        }

        const datasetSummaries =
          datasetsResult.value

        setDatasets(datasetSummaries)
        setDatasetsLoading(false)

        const initialDatasetId =
          getInitialForecastDatasetId()

        const initialDataset =
          initialDatasetId
            ? datasetSummaries.find(
                (dataset) =>
                  dataset.id ===
                  initialDatasetId
              )
            : undefined

        if (initialDataset) {
          setSelectedDatasetId(
            initialDataset.id
          )
        }

      } catch (error) {
        if (ignoreResult) {
          return
        }

        console.error(error)
        setPageError(
          getForecastPageErrorMessage(
            error,
            "Unable to load your saved forecast preferences."
          )
        )
      } finally {
        if (!ignoreResult) {
          setDatasetsLoading(false)
        }
      }
    }

    loadDefaultDataset()

    return () => {
      ignoreResult = true
    }
  }, [
    activeWorkspaceId,
    datasetLoadRetryKey,
    user?.id,
    user?.primaryEmailAddress?.emailAddress,
    workspaceVersion,
  ])

  // Load metrics only after this page has a selected dataset.
  useEffect(() => {
    if (!selectedDatasetId) {
      return
    }

    if (!user?.id) return

    const datasetId = selectedDatasetId
    const userId = user.id
    let ignore = false

    async function loadDatasetMetrics() {
      try {
        setMetricsLoading(true)
        setMetricsLoadError("")
        setDatasetMetricColumns([])
        setMetricsDatasetId(undefined)
        setMetricsLoadFailedDatasetId(
          undefined
        )

        const data =
          await getDatasetMetrics(
            datasetId,
            userId,
            activeWorkspaceId,
            true
          )

        if (ignore) {
          return
        }

        const metricColumns =
          Array.from(
            new Set(
              data.metrics
                .map((metric) =>
                  metric.column.trim()
                )
                .filter(Boolean)
            )
          )

        setDatasetMetricColumns(
          metricColumns
        )
        const availableDates = [...new Set(data.date_columns || [])]
        setDateColumns(availableDates)
        setSelectedDateColumn(current => current && availableDates.includes(current)
          ? current : data.default_date_column && availableDates.includes(data.default_date_column)
            ? data.default_date_column : availableDates[0])
        setSelectedMetric(currentMetric =>
          currentMetric &&
          !metricColumns.includes(currentMetric)
            ? undefined
            : currentMetric
        )
        setMetricsDatasetId(datasetId)
        setMetricsLoadError("")
      } catch (error) {
        if (ignore) {
          return
        }

        setDatasetMetricColumns([])
        setMetricsDatasetId(undefined)
        setMetricsLoadFailedDatasetId(
          datasetId
        )
        setMetricsLoadError(
          getForecastPageErrorMessage(
            error,
            "Could not load metrics for this dataset."
          )
        )
      } finally {
        if (!ignore) {
          setMetricsLoading(false)
        }
      }
    }

    loadDatasetMetrics()

    return () => {
      ignore = true
    }
  }, [
    activeWorkspaceId,
    metricLoadRetryKey,
    selectedDatasetId,
    user?.id,
    workspaceVersion,
  ])

  // Forecast loading: refreshes the chart whenever dataset or metric changes.
  useEffect(() => {
    if (!selectedDatasetId) {
      return
    }
    const datasetId = selectedDatasetId

    if (!user?.id) return
    const userId = user.id
    let ignoreResult = false
    if (dimensionFilter && !dimensionFilter.values.length) {
      async function clearIncompleteDimension() {
        setForecast(null)
        setLoading(false)
        setPageError("")
        setForecastUnavailableMessage("")
      }
      void clearIncompleteDimension()
      return
    }
    const metricsKnownForDataset =
      metricsDatasetId === datasetId
    const metricsLoadFailedForDataset =
      metricsLoadFailedDatasetId ===
      datasetId

    if (
      !metricsKnownForDataset &&
      !metricsLoadFailedForDataset
    ) {
      return
    }

    if (
      selectedMetric &&
      metricsKnownForDataset &&
      !datasetMetricColumns.includes(
        selectedMetric
      )
    ) {
      async function clearStaleSelectedMetric() {
        setSelectedMetric(undefined)
        setForecast(null)
        setForecastUnavailableMessage("")
      }

      void clearStaleSelectedMetric()

      return
    }

    async function loadForecast() {
      try {
        setLoading(true)
        setForecast(null)
        setSpendingPreview(null)
        setPageError("")
        setForecastUnavailableMessage("")

        const data =
          await getForecast(
            datasetId,
            userId,
            selectedMetric,
            activeWorkspaceId,
            {
              dateColumn: selectedDateColumn,
              startDate: startDate || undefined,
              periodFilter,
              aggregation,
              aggregationType,
              seasonalBusiness,
              dimensionFilter,
              includeSaveToken: true,
            }
          )

        if (ignoreResult) {
          return
        }

        setForecastOwner(JSON.stringify([userId, activeWorkspaceId]))
        setForecast(data)

        if (!selectedMetric) {
          const defaultMetric =
            data.forecast.value_column

          setSelectedMetric(defaultMetric)
        }
      } catch (error) {
        const errorMessage =
          getForecastPageErrorMessage(
            error,
            ""
          )
        const unavailableMessage =
          getForecastUnavailableMessage(
            error
          )

        if (ignoreResult) {
          return
        }

        if (unavailableMessage) {
          setForecast(null)
          setForecastUnavailableMessage(
            unavailableMessage
          )

          if (
            errorMessage.includes(
              "not found"
            )
          ) {
            setSelectedMetric(undefined)
          }
        } else {
          console.error(error)

          setPageError(
            getForecastPageErrorMessage(
              error,
              "Unable to load this forecast."
            )
          )
        }
      } finally {
        if (!ignoreResult) {
          setLoading(false)
        }
      }
    }

    loadForecast()

    return () => {
      ignoreResult = true
    }
  }, [
    selectedDatasetId,
    selectedMetric,
    selectedDateColumn,
    datasetMetricColumns,
    metricsDatasetId,
    metricsLoadFailedDatasetId,
    activeWorkspaceId,
    aggregation,
    aggregationType,
    user?.id,
    workspaceVersion,
    forecastRefreshVersion,
    periodFilter,
    startDate,
    seasonalBusiness,
    dimensionFilter,
  ])

  const chartData = forecast ? makeForecastChartRows(forecast) : []

  // Forecast summary metrics: derives current value, future value, and growth direction.
  const currentValue =
    forecast?.forecast.summary
      ? forecast.forecast.summary
          .current_value
      : forecast
        ? toFiniteForecastNumber(
          forecast.historical[
            forecast.historical.length -
              1
          ]?.[
            forecast.forecast
              .value_column
          ]
        )
        : null

  const forecastValue =
    forecast?.forecast.summary
      ? forecast.forecast.summary
          .forecast_value
      : forecast
        ? toFiniteForecastNumber(
          forecast.forecast.forecast[
            forecast.forecast.forecast
              .length - 1
          ]
        )
        : null
  const forecastPeriod =
    forecast?.forecast.summary
      ?.forecast_period ??
    (forecast
      ? forecast.forecast
          .forecast_periods?.[
            forecast.forecast
              .forecast_periods.length - 1
          ] ?? null
      : null)

  const currentValueForDisplay =
    currentValue ?? 0
  const forecastValueForDisplay =
    forecastValue ?? 0
  const absoluteChange =
    forecast?.forecast.summary
      ?.absolute_change ??
    (
      forecastValue === null ||
      currentValue === null
        ? 0
        : forecastValue - currentValue
    )

  const growth =
    forecast?.forecast.summary
      ?.percent_change ??
    (
      currentValue === null ||
      currentValue === 0 ||
      forecastValue === null
        ? 0
        : (
          (
            forecastValue
            - currentValue
          )
          / currentValue
        ) * 100
    )

  const changeLabel = currentValue != null && currentValue > 0 && Math.abs(growth) >= 0.05
    ? ` (${Math.abs(growth).toFixed(1)}% ${growth < 0 ? "lower" : "higher"})` : ""
  const decisionBrief = currentValue != null && forecastValue != null
    ? `${metricName}: the latest actual was ${formatForecastNumber(currentValue)}. The last forecast period is estimated at ${formatForecastNumber(forecastValue)}${changeLabel}.`
    : ""

  const forecastRecommendation =
    forecast?.forecast.recommendation
  const forecastAIAnalysis =
    forecast?.forecast.ai_analysis
  const recommendationTitle = forecastRecommendation?.title ?? ""
  const recommendationReason = forecastRecommendation?.reason ?? ""
  const recommendationConfidence =
    forecastAIAnalysis?.source &&
    forecastAIAnalysis.source !== "rules"
      ? getConservativeConfidence(
        forecastRecommendation?.confidence ?? "low",
        forecastAIAnalysis.confidence,
      )
      : forecastRecommendation?.confidence ?? "low"
  const recommendationSource = "Forecast and recorded results"
  const learningContextCopy =
    forecast?.forecast.ai_analysis
      ? getAIAnalysisLearningContext(
        forecast.forecast.ai_analysis
      )
      : ""
  const forecastView = !loading && !loadingWorkspaceAccess && user && liveForecast && liveForecast.dataset_id === selectedDatasetId &&
    forecastOwner === forecastScope
    ? JSON.stringify([forecastOwner, liveForecast.dataset_id, liveForecast.forecast.value_column, liveForecast.forecast.date_column, liveForecast.dimension_filter, aggregation, aggregationType])
    : null
  const activeSpendingPreview = forecastView && spendingPreview?.view === forecastView ? spendingPreview : null
  const spendingResult = saved ? saved.spending_test : activeSpendingPreview?.result
  const testRecommendation = spendingResult ? spendingTestRecommendation(spendingResult) : null
  const forecastAnalysis = forecastAIAnalysis && (
    <AIAnalysisPanel
      analysis={testRecommendation ? forecastAIAnalysis : {
        ...forecastAIAnalysis,
        recommendations: forecastAIAnalysis.recommendations.filter(item => item !== recommendationReason),
      }}
      title="Forecast analysis"
      metric={forecast?.forecast.value_column}
      className="mt-5 p-4"
    />
  )

  function handleDatasetChange(
    datasetId: number | undefined
  ) {
    setPageError("")
    setForecastUnavailableMessage("")
    setForecast(null)
    setSelectedMetric(undefined)
    setDateColumns([])
    setSelectedDateColumn(undefined)
    setPeriodFilter("all")
    setAggregation("monthly")
    setAggregationType("sum")
    setStartDate("")
    setSeasonalBusiness(false)
    setDimensionFilter(undefined)
    setDatasetMetricColumns([])
    setMetricsDatasetId(undefined)
    setMetricsLoadFailedDatasetId(undefined)
    setMetricsLoadError("")
    setMetricsLoading(false)
    setSelectedDatasetId(datasetId)

    if (typeof window !== "undefined") {
      const url =
        new URL(window.location.href)

      if (datasetId) {
        url.searchParams.set(
          "dataset",
          String(datasetId)
        )
      } else {
        url.searchParams.delete("dataset")
      }

      window.history.replaceState(
        null,
        "",
        url.toString()
      )
    }

  }

  function refreshForecast() {
    if (
      !selectedDatasetId ||
      datasetsLoading ||
      loading ||
      metricsLoading
    ) {
      return
    }

    setForecastRefreshVersion(
      version => version + 1
    )
  }

  const refreshButtonLabel =
    datasetsLoading
      ? "Loading..."
      : loading || metricsLoading
      ? forecast
        ? "Refreshing..."
        : "Loading..."
      : "Refresh"

  const renderForecast = (historyPanel: ReactNode, savePanel: ReactNode) => (
    <div className="space-y-8">
      {/* Forecast controls section: every control drives the forecast request. */}
      <div>
        <DashboardPageHeader
          title="Business Analysis"
          actions={<>
            {forecast && <a
              href="#forecast-trend"
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm font-medium text-gray-700 shadow-sm transition hover:bg-gray-50 sm:w-auto"
            >
              <LineChart size={16} aria-hidden="true" />
              {t("View forecast chart")}
            </a>}
            {!saved && <button
              type="button"
              onClick={refreshForecast}
              disabled={!selectedDatasetId || datasetsLoading || loading || metricsLoading}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm font-medium text-gray-700 shadow-sm transition hover:bg-gray-50 disabled:cursor-not-allowed disabled:text-gray-400 sm:w-auto"
            >
              <RefreshCw size={16} />
              {refreshButtonLabel}
            </button>}
          </>}
        />
        <div className="py-5">
          <AnalysisTools active="forecast" />
        </div>
        <h2 className="text-lg font-semibold">{t("Forecasts")}</h2>
        {historyPanel}
        {saved && <section className="space-y-2 pt-5" aria-label="Saved forecast setup">
          <h2 className="break-words text-lg font-semibold">{saved.name}</h2>
          <p className="text-sm text-gray-600">Saved on {formatSavedForecastDate(saved.created_at)}. Results are shown as saved.</p>
          <p className="break-words text-sm">{saved.forecast.file_name} / {metricName} / Date column: {saved.forecast.forecast.date_column}</p>
          <p className="text-sm">Grouped {formatForecastAggregationLabel(saved.setup.aggregation)} / {formatForecastValueAggregationLabel(saved.setup.aggregation_type)}
            {` / History: ${formatForecastPeriodLabel(saved.setup.period_filter)}`}
            {saved.setup.start_date ? ` from ${saved.setup.start_date}` : ""}
            {saved.setup.seasonal_business ? " / Seasonal activity" : ""}</p>
        </section>}

        {!saved && <section className="mt-5 rounded-2xl border bg-white p-5 shadow-sm sm:p-6">
          <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold">
                Forecast setup
              </h2>

              <p className="text-sm text-gray-500">
                Choose a dataset, metric, time window, and aggregation for the forecast.
              </p>
            </div>

            {loading && (
              <p
                role="status"
                aria-live="polite"
                className="text-sm font-medium text-[var(--decisionate-brand-primary-text)]"
              >
                {forecast
                  ? "Refreshing forecast..."
                  : "Loading forecast..."}
              </p>
            )}
          </div>

          <div className="mt-5 grid gap-4 lg:grid-cols-2">
            <div className="min-w-0 space-y-2">
              <span className="text-sm font-medium text-gray-700">
                Dataset
              </span>

              <DatasetSelector
                ariaLabel="Select forecast dataset"
                datasets={datasets}
                emptyMessage={
                  canManageWorkspaceData
                    ? undefined
                    : "Ask the workspace team to share a dataset before creating a forecast."
                }
                loading={
                  !user?.id ||
                  datasetsLoading
                }
                loadError={
                  Boolean(pageError) &&
                  datasets.length === 0
                }
                value={selectedDatasetId}
                onChange={(id) => {
                  void handleDatasetChange(id)
                }}
              />
            </div>

            <label className="min-w-0 space-y-2">
              <span className="text-sm font-medium text-gray-700">
                Metric
              </span>

              <MetricSelector
                ariaLabel="Select forecast metric"
                metrics={
                  availableForecastMetrics
                }
                value={selectedMetric}
                loadError={Boolean(metricsLoadError)}
                disabled={
                  !selectedDatasetId ||
                  loading ||
                  metricsLoading ||
                  !availableForecastMetrics.length
                }
                placeholder={
                  !selectedDatasetId
                    ? "Choose dataset first"
                    : metricsLoading
                      ? "Loading metrics..."
                      : !availableForecastMetrics.length
                        ? "No numeric metrics"
                      : "Select Metric"
                }
                onChange={metric => {
                  setPageError("")
                  setForecastUnavailableMessage("")

                  setSelectedMetric(
                    metric
                  )

                }}
              />

              {metricsLoadError && (
                <div
                  role="alert"
                  className="mt-2 flex flex-col gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 sm:flex-row sm:items-center sm:justify-between"
                >
                  <span>{metricsLoadError}</span>

                  <button
                    type="button"
                    onClick={() =>
                      setMetricLoadRetryKey(currentKey => currentKey + 1)
                    }
                    className="w-fit rounded-md border border-red-200 bg-white px-2 py-1 font-medium text-red-700 transition hover:bg-red-100"
                  >
                    Retry metrics
                  </button>
                </div>
              )}
            </label>
          </div>

          {selectedDatasetId && user?.id && <div className="@container mt-4 min-w-0 border-t border-gray-100 pt-3">
            <div className="grid min-w-0 items-start gap-3 @min-[28rem]:grid-cols-[minmax(0,1fr)_minmax(0,3fr)]">
              <div className="min-w-0">
                <label htmlFor="forecast-date-column" className="block text-xs font-medium text-gray-600">{t("Date column")}</label>
                <select id="forecast-date-column" className="mt-1 min-h-10 w-full min-w-0 rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-950"
                  value={resolvedDateColumn} disabled={metricsLoading || !availableDateColumns.length} onChange={event => {
                    setSelectedDateColumn(event.target.value); setForecast(null); setPageError(""); setForecastUnavailableMessage("")
                  }}>
                  {!availableDateColumns.length && <option value="">{t(metricsLoading ? "Loading date columns..." : "No date columns available")}</option>}
                  {availableDateColumns.map(column => <option key={column} value={column}>{column}</option>)}
                </select>
              </div>
              <DatasetDimensionFilter key={`${activeWorkspaceId}:${selectedDatasetId}`} datasetId={selectedDatasetId} userId={user.id} workspaceId={activeWorkspaceId} value={dimensionFilter} embedded disabled={metricsLoading} onChange={value => {
                setDimensionFilter(value); setForecast(null); setPageError(""); setForecastUnavailableMessage("")
              }} />
            </div>
          </div>}

          <div className="mt-4 grid min-w-0 gap-3 rounded-lg border border-gray-200 bg-gray-50 px-0 py-2 sm:grid-cols-2 xl:grid-cols-[repeat(4,minmax(0,1fr))_auto] xl:items-end">
            <label className="min-w-0 space-y-1 text-xs font-medium text-gray-500">
              <span className="block">{t("Start date")}</span>
              <input
                type="date"
                aria-label={t("Start date")}
                value={startDate}
                disabled={!selectedDataset || loading}
                onChange={event =>
                  setStartDate(event.target.value)
                }
                className="h-9 w-full min-w-0 rounded-md border border-gray-200 bg-white px-2 text-xs font-normal text-gray-700 outline-none focus:border-[var(--decisionate-brand-primary)] focus:ring-2 focus:ring-[var(--decisionate-brand-primary-ring)] disabled:cursor-not-allowed disabled:bg-gray-100"
              />
            </label>

            <label className="min-w-0 space-y-1 text-xs font-medium text-gray-500">
              <span className="block">{t("Period")}</span>
              <select
                value={periodFilter}
                aria-label={t("Period")}
                disabled={!selectedDataset || loading}
                onChange={event =>
                  setPeriodFilter(
                    event.target.value as ForecastPeriodFilter
                  )
                }
                className="h-9 w-full min-w-0 rounded-md border border-gray-200 bg-white px-2 text-xs font-normal text-gray-700 outline-none focus:border-[var(--decisionate-brand-primary)] focus:ring-2 focus:ring-[var(--decisionate-brand-primary-ring)] disabled:cursor-not-allowed disabled:bg-gray-100"
              >
                <option value="1m">{t("1 month")}</option>
                <option value="1q">{t("1 quarter")}</option>
                <option value="6m">{t("6 months")}</option>
                <option value="1y">{t("1 year")}</option>
                <option value="2y">{t("2 years")}</option>
                <option value="3y">{t("3 years")}</option>
                <option value="all">{t("Up to 3 years")}</option>
              </select>
            </label>

            <label className="min-w-0 space-y-1 text-xs font-medium text-gray-500">
              <span className="block">{t("Group by")}</span>
              <select
                value={aggregation}
                aria-label={t("Group by")}
                disabled={!selectedDataset || loading}
                onChange={event =>
                  setAggregation(
                    event.target.value as DashboardAggregation
                  )
                }
                className="h-9 w-full min-w-0 rounded-md border border-gray-200 bg-white px-2 text-xs font-normal text-gray-700 outline-none focus:border-[var(--decisionate-brand-primary)] focus:ring-2 focus:ring-[var(--decisionate-brand-primary-ring)] disabled:cursor-not-allowed disabled:bg-gray-100"
              >
                <option value="daily">{t("Daily")}</option>
                <option value="weekly">{t("Weekly")}</option>
                <option value="monthly">{t("Monthly")}</option>
                <option value="quarterly">{t("Quarterly")}</option>
              </select>
            </label>

            <label className="min-w-0 space-y-1 text-xs font-medium text-gray-500">
              <span className="block">{t("Aggregate")}</span>
              <select
                value={aggregationType}
                aria-label={t("Aggregate")}
                disabled={!selectedDataset || loading}
                onChange={event =>
                  setAggregationType(
                    event.target.value as DashboardValueAggregation
                  )
                }
                className="h-9 w-full min-w-0 rounded-md border border-gray-200 bg-white px-2 text-xs font-normal text-gray-700 outline-none focus:border-[var(--decisionate-brand-primary)] focus:ring-2 focus:ring-[var(--decisionate-brand-primary-ring)] disabled:cursor-not-allowed disabled:bg-gray-100"
              >
                <option value="sum">{t("Sum")}</option>
                <option value="count">{t("Count")}</option>
                <option value="avg">{t("Average")}</option>
                <option value="min">{t("Minimum")}</option>
                <option value="max">{t("Maximum")}</option>
              </select>
            </label>

            <button
              type="button"
              disabled={!selectedDataset || loading}
              onClick={() => {
                setPeriodFilter("all")
                setAggregation("monthly")
                setAggregationType("sum")
                setStartDate("")
              }}
              className="h-9 rounded-md border border-gray-200 bg-white px-3 text-xs font-medium text-gray-600 transition hover:bg-gray-100 hover:text-gray-900 disabled:cursor-not-allowed disabled:text-gray-400"
            >
              {t("Reset range")}
            </button>

            <p className="col-span-full truncate text-xs text-gray-500">
              {periodFilter === "all" && !startDate
                ? "History: latest 3 years available"
                : `Window: ${formatForecastPeriodLabel(periodFilter)} from ${formatForecastStartDate(startDate)}`}
              {` • grouped ${formatForecastAggregationLabel(aggregation)}`}
              {` • ${formatForecastValueAggregationLabel(aggregationType)}`}
            </p>
          </div>

          <label className="mt-4 flex w-fit items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={seasonalBusiness}
              disabled={!selectedDataset || loading}
              onChange={event => setSeasonalBusiness(event.target.checked)}
              className="h-4 w-4 shrink-0 accent-[var(--decisionate-brand-primary)]"
            />
            {t("Business has seasonal activity")}
          </label>

          <p className="mt-3 max-w-full break-words text-sm text-gray-500">
            {selectedDataset ? (
              <>
                Forecasting from{" "}
                <span className="font-medium text-gray-700">
                  {selectedDataset.file_name}
                </span>
                {selectedDatasetSource?.label
                  ? ` • ${selectedDatasetSource.label}`
                  : ""}
                {selectedMetric
                  ? ` • Focused on ${formatMetricLabel(selectedMetric)}`
                  : " • Auto metric"}
                {selectedDatasetId && (
                  <Link
                    href={`/datasets/${selectedDatasetId}`}
                    className="ml-2 font-medium text-[var(--decisionate-brand-primary-text)] hover:underline"
                  >
                    Open dataset details
                  </Link>
                )}
              </>
            ) : (
              "Select a dataset"
            )}
          </p>
        </section>}
      </div>

      {/* Error message section: surfaces forecast and decision creation failures. */}
      {!saved && pageError && (
        <div
          role="alert"
          className="flex flex-col gap-2 rounded-xl border border-red-200 bg-red-50 p-4 text-sm font-medium text-red-700 sm:flex-row sm:items-center sm:justify-between"
        >
          <span>{pageError}</span>

          <button
            type="button"
            disabled={datasetsLoading || loading || metricsLoading}
            onClick={() => selectedDatasetId ? refreshForecast() : setDatasetLoadRetryKey(currentKey => currentKey + 1)}
            className="inline-flex w-fit items-center gap-2 rounded-md border border-red-200 bg-white px-3 py-1 text-xs font-medium text-red-700 transition hover:bg-red-50 disabled:opacity-50"
          >
            <RefreshCw size={14} />{selectedDatasetId ? "Retry forecast" : "Retry dataset load"}
          </button>
        </div>
      )}

      {!saved && <WorkspaceAccessNotice
        loading={loadingWorkspaceAccess}
        canManageWorkspaceData={canManageWorkspaceData}
        message="Analysis and metric selection are available in this shared workspace. Workspace managers handle decision creation and data changes."
      />}

      {!saved && user?.id &&
        !datasetsLoading &&
        datasets.length === 0 &&
        !pageError && (
          <div className="rounded-2xl border border-dashed bg-white p-6 text-center sm:p-12">
            <h2 className="text-xl font-semibold">
              No datasets available
            </h2>

            <p className="mt-2 text-gray-500">
              {canManageWorkspaceData
                ? "Upload or pull a dataset first to create a forecast."
                : "Ask the workspace team to share a dataset before creating a forecast."}
            </p>

            <Link
              href="/datasets"
              className="mt-4 inline-flex h-11 items-center justify-center rounded-xl bg-[var(--decisionate-brand-primary)] px-4 text-sm font-medium text-[var(--decisionate-brand-primary-surface-text)] transition hover:opacity-90"
            >
              {canManageWorkspaceData
                ? "Open datasets"
                : "View datasets"}
            </Link>
          </div>
        )}

      {forecastUnavailableMessage &&
        !forecast &&
        !loading && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800"
          >
            <p className="font-medium">
              Forecast unavailable
            </p>

            <p className="mt-1">
              {forecastUnavailableMessage}
            </p>
            <button
              type="button"
              onClick={refreshForecast}
              title={t("Retry forecast")}
              aria-label={t("Retry forecast")}
              className="mt-3 inline-flex h-9 w-9 items-center justify-center rounded-md border border-amber-300 transition hover:bg-amber-100"
            >
              <RefreshCw size={16} aria-hidden="true" />
            </button>
          </div>
        )}

      {/* Recommendation summary section: shows decision recommendation and forecast totals. */}
      {forecast && (
        <section className="rounded-2xl border bg-white p-5 shadow-sm sm:p-6">
          <ForecastSummaryCard
            currentValue={
              currentValueForDisplay
            }
            forecastValue={
              forecastValueForDisplay
            }
            metricName={
              metricName
            }
            forecastPeriod={
              forecastPeriod
            }
            absoluteChange={
              absoluteChange
            }
            percentChange={
              growth
            }
          />

          {forecast.forecast.model_quality && (
            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-gray-500">
              <span
                className={`rounded-full border px-2.5 py-1 font-medium ${getForecastModelQualityStatus(
                  forecast.forecast.model_quality
                ).className}`}
              >
                {getForecastModelQualityStatus(
                  forecast.forecast.model_quality
                ).label}
              </span>
              <span>
                {forecast.forecast.model_quality.candidate_count && forecast.forecast.model_quality.candidate_count > 1
                  ? `Compared ${forecast.forecast.model_quality.candidate_count} models · `
                  : ""}
                Selected model: {forecast.forecast.model_quality.method.replaceAll("_", " ")} · {forecast.forecast.model_quality.validation_periods > 0
                  ? `${forecast.forecast.model_quality.validation_periods} ${forecast.forecast.seasonality?.validation_method === "rolling_origin" ? "rolling-origin validation observations" : "holdout observations"}`
                  : "No holdout validation"}
                {forecast.forecast.model_quality.mae !== null
                  ? ` · MAE ${forecast.forecast.model_quality.mae.toLocaleString()}`
                  : ""}
                {forecast.forecast.model_quality.mape !== null
                  ? ` · MAPE ${forecast.forecast.model_quality.mape.toLocaleString()}%`
                  : ""}
              </span>
            </div>
          )}

          <ForecastBasis basis={forecast.forecast.seasonality} />
          {forecast.dimension_filter && <p className="break-words text-sm text-gray-600">{t("Filter")}: {dimensionFilterLabel(forecast.dimension_filter)}</p>}

          {forecastAnalysis && (testRecommendation ? (
            <details className="mt-5 text-sm">
              <summary className="cursor-pointer font-medium">Forecast analysis before the spending test</summary>
              {forecastAnalysis}
            </details>
          ) : forecastAnalysis)}
        </section>
      )}

      {/* Forecast chart section: visualizes historical values against projected periods. */}
      {forecast && (
        <section id="forecast-trend" tabIndex={-1} aria-labelledby="forecast-trend-heading" className="min-w-0 scroll-mt-4 rounded-2xl border bg-white p-5 shadow-sm sm:p-6">
          <div className="mb-6 flex min-w-0 flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div className="min-w-0">
              <h2 id="forecast-trend-heading" className="text-xl font-semibold">
                {t("Forecast Trend")}
              </h2>

              <p className="text-sm text-gray-500">
                Historical values and projected future performance.
              </p>
            </div>

            <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap lg:justify-end">
              <span
                className="inline-block max-w-full truncate rounded-full border px-3 py-1 text-sm"
                title={
                  selectedDataset && !saved
                    ? selectedDataset.file_name
                    : forecast.file_name
                }
              >
                {selectedDataset && !saved
                  ? selectedDataset.file_name
                  : forecast.file_name}
              </span>

              {selectedDatasetSource && (
                <span
                  className="inline-block max-w-full truncate rounded-full border px-3 py-1 text-sm"
                  title={selectedDatasetSource.label}
                >
                  {selectedDatasetSource.label}
                </span>
              )}

              <span
                className="inline-block max-w-full truncate rounded-full border px-3 py-1 text-sm"
                title={metricName}
              >
                {metricName}
              </span>
            </div>
          </div>

          <ForecastChart data={chartData} weekly={(saved?.setup.aggregation ?? aggregation) === "weekly"} />
        </section>
      )}
      {saved?.spending_test && user && <section aria-label="Saved spending test" className="border-t py-5">
        <BudgetPlanner key={saved.forecast_id} archivedResult={saved.spending_test} archivedSourceNames={saved.source_names}
          userId={user.id} workspaceId={activeWorkspaceId} canSave={false} canDecide={false} />
      </section>}
      {forecastView && user && liveForecast && <div hidden={Boolean(saved)}><ForecastNextStep
          defaultCurrency={workspaceCurrency(activeWorkspace)}
          key={forecastView}
          data={liveForecast} userId={user.id} workspaceId={activeWorkspaceId} grouping={aggregation} aggregation={aggregationType}
          canManage={canManageWorkspaceData} canDecide={canCreateDecisions}
          completedSpendingTest={activeSpendingPreview?.result}
          onSpendingTestResult={(result, jobId) => setSpendingPreview(result ? { view: forecastView, result, jobId } : null)}
          useWeeklyTotals={() => { setAggregation("weekly"); setAggregationType("sum") }} /></div>}
      {(testRecommendation || forecastRecommendation) && (
        <section aria-label={testRecommendation ? "Spending test recommendation" : "Forecast recommendation"} aria-live="polite" className="border-t pt-5">
          {testRecommendation ? <RecommendationCard {...testRecommendation} source="Spending test estimate" /> : (
            <RecommendationCard
              title={recommendationTitle}
              decisionBrief={decisionBrief}
              reason={recommendationReason}
              reasonLabel="Next step:"
              confidence={recommendationConfidence}
              source={recommendationSource}
              learningContext={learningContextCopy}
            />
          )}
        </section>
      )}
      {savePanel}
    </div>
  )

  return (
    <SavedForecasts key={forecastScope} userId={user?.id ?? ""} workspaceId={activeWorkspaceId}
      saved={saved} onOpen={record => setOpenedForecast(record ? { scope: forecastScope, record } : null)}
      canSave={!loadingWorkspaceAccess && (canManageWorkspaceData || canCreateDecisions)}
      preview={forecastView && liveForecast?.save_token ? { name: `${formatMetricLabel(liveForecast.forecast.value_column)} forecast`,
        token: liveForecast.save_token, spendingJob: activeSpendingPreview?.jobId } : undefined}>
      {renderForecast}
    </SavedForecasts>
  )
}
