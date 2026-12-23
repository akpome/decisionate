"use client"

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useUser } from "@clerk/nextjs"
import Link from "next/link"
import { GitCompare, LoaderCircle, RefreshCw, Save, Target, Trash2 } from "lucide-react"

import {
  createDatasetRelationship,
  deleteDatasetRelationship,
  getDatasetJoinMetadata,
  getDatasetRelationships,
  getDatasets,
  previewDatasetRelationship,
  renameDatasetRelationship,
  type DatasetJoinMetadata,
  type DatasetRelationship,
  type DatasetRelationshipPayload,
  type DatasetSummary,
  type DashboardAggregation,
  type DashboardValueAggregation,
  type DimensionFilter,
} from "@/lib/api"
import { useActiveWorkspace } from "@/lib/use-active-workspace"
import { useWorkspaceAccess } from "@/lib/use-workspace-access"
import { DashboardPageHeader } from "@/features/dashboard/components/dashboard-page-header"
import { useDecisionateText } from "@/app/use-decisionate-language"
import { DatasetDimensionFilter, dimensionFilterLabel } from "@/features/datasets/components/dimension-filter"
import { MAXIMUM_RELATIONSHIP_OBSERVATIONS, MINIMUM_RELATIONSHIP_OBSERVATIONS, RELATIONSHIP_DEFAULTS } from "@/features/relationships/defaults"
import { EditResultName } from "@/features/reports/edit-result-name"

type DatasetSide = "left" | "right"
type TimingDirection = NonNullable<DatasetRelationshipPayload["lag_direction"]>
type LagMode = DatasetRelationshipPayload["lag_mode"]

const aggregationOptions: Array<{
  value: DashboardValueAggregation
  label: string
}> = [
  { value: "sum", label: "Sum" },
  { value: "count", label: "Count" },
  { value: "avg", label: "Average" },
  { value: "min", label: "Minimum" },
  { value: "max", label: "Maximum" },
]

const periodOptions: Array<{
  value: DashboardAggregation
  label: string
}> = [
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
  { value: "quarterly", label: "Quarterly" },
]

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message
    ? error.message
    : fallback
}

function formatCorrelation(value?: number | null) {
  return value === null || value === undefined || !Number.isFinite(value)
    ? "Not calculated"
    : value.toFixed(2)
}

function hasCorrelationScore(relationship: DatasetRelationship) {
  return relationship.status === "ready" && typeof relationship.correlation === "number"
    && Number.isFinite(relationship.correlation)
}

function unavailableCorrelationLabel(relationship: DatasetRelationship) {
  if (relationship.status === "unavailable") return "Analysis unavailable"
  return relationship.minimum_observations !== undefined
    && relationship.matched_period_count < relationship.minimum_observations
    ? "More history needed"
    : "Correlation unavailable"
}

function relationshipTone(relationship: DatasetRelationship) {
  if (relationship.status !== "ready") {
    return "border-amber-200 bg-amber-50 text-amber-800"
  }
  if (relationship.direction === "positive") {
    return "border-green-200 bg-green-50 text-green-800"
  }
  if (relationship.direction === "negative") {
    return "border-red-200 bg-red-50 text-red-800"
  }
  return "border-blue-200 bg-blue-50 text-blue-800"
}

function formatPeriodUnit(period: string) {
  return {
    daily: "day",
    weekly: "week",
    monthly: "month",
    quarterly: "quarter",
  }[period] || "period"
}

function relationshipOutcomeSide(direction?: TimingDirection | null): DatasetSide | null {
  return direction === "a_leads_b" ? "right" : direction === "b_leads_a" ? "left" : null
}

function relationshipPairLabel(relationship: DatasetRelationship) {
  const left = `${relationship.left_dataset_name} · ${relationship.left.metric_column}`
  const right = `${relationship.right_dataset_name} · ${relationship.right.metric_column}`
  if (relationship.lag_mode !== "automatic" && relationship.lag_periods === 0) return `${left} / ${right}`
  return relationship.lag_direction === "b_leads_a" ? `${right} → ${left}` : `${left} → ${right}`
}

export default function RelationshipsPage() {
  const { user } = useUser()
  const { activeWorkspaceId, workspaceVersion } = useActiveWorkspace(user?.id)
  return <RelationshipsWorkspace key={`${user?.id}:${activeWorkspaceId}:${workspaceVersion}`} />
}

function RelationshipsWorkspace() {
  const { t } = useDecisionateText()
  const { user } = useUser()
  const { activeWorkspaceId, workspaceVersion } = useActiveWorkspace(user?.id)
  const { canCreateDecisions: canSaveRelationships } = useWorkspaceAccess(user?.id, { backgroundRefresh: true })
  const [datasets, setDatasets] = useState<DatasetSummary[]>([])
  const [metadata, setMetadata] = useState<DatasetJoinMetadata[]>([])
  const [relationships, setRelationships] = useState<DatasetRelationship[]>([])
  const [leftDatasetId, setLeftDatasetId] = useState("")
  const [rightDatasetId, setRightDatasetId] = useState("")
  const [leftDateColumn, setLeftDateColumn] = useState("")
  const [rightDateColumn, setRightDateColumn] = useState("")
  const [leftMetric, setLeftMetric] = useState("")
  const [rightMetric, setRightMetric] = useState("")
  const [dimensionFilters, setDimensionFilters] = useState<Record<string, DimensionFilter | undefined>>({})
  const [name, setName] = useState("Cross-source relationship")
  const [period, setPeriod] = useState<DashboardAggregation>(RELATIONSHIP_DEFAULTS.period)
  const [aggregation, setAggregation] = useState<DashboardValueAggregation>(RELATIONSHIP_DEFAULTS.aggregation)
  const [method, setMethod] = useState<"pearson" | "spearman">(RELATIONSHIP_DEFAULTS.method)
  const [lagMode, setLagMode] = useState<LagMode>(RELATIONSHIP_DEFAULTS.lagMode)
  const [lagPeriods, setLagPeriods] = useState(String(RELATIONSHIP_DEFAULTS.lagPeriods))
  const [lagDirection, setLagDirection] = useState<TimingDirection | null>(null)
  const [minimumObservations, setMinimumObservations] = useState(String(RELATIONSHIP_DEFAULTS.minimumObservations))
  const [maximumLag, setMaximumLag] = useState(String(RELATIONSHIP_DEFAULTS.maximumLag))
  const [result, setResult] = useState<DatasetRelationship | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMetadata, setLoadingMetadata] = useState(false)
  const [busy, setBusy] = useState(false)
  const [updatingDirection, setUpdatingDirection] = useState(false)
  const [deletingRelationshipId, setDeletingRelationshipId] = useState<number | null>(null)
  const [error, setError] = useState("")
  const [statusMessage, setStatusMessage] = useState("")
  const [refreshVersion, setRefreshVersion] = useState(0)
  const [metadataFailed, setMetadataFailed] = useState(false)
  const pending = useRef(false)
  const filterKey = (identity: string) => JSON.stringify([user?.id, activeWorkspaceId, workspaceVersion, identity])
  const leftFilter = dimensionFilters[filterKey(leftDatasetId)]
  const rightFilter = dimensionFilters[filterKey(rightDatasetId)]
  const incompleteFilter = [leftFilter, rightFilter].some(filter => filter && !filter.values.length)
  const outcomeSide = relationshipOutcomeSide(lagDirection)

  const metadataById = useMemo(
    () => new Map(metadata.map(item => [String(item.dataset_id), item])),
    [metadata]
  )
  const leftMetadata = metadataById.get(leftDatasetId)
  const rightMetadata = metadataById.get(rightDatasetId)
  const resolvedLeftDateColumn = leftMetadata
    ? leftMetadata.date_columns.includes(leftDateColumn)
      ? leftDateColumn
      : leftMetadata.default_date_column || leftMetadata.date_columns[0] || ""
    : leftDateColumn
  const resolvedRightDateColumn = rightMetadata
    ? rightMetadata.date_columns.includes(rightDateColumn)
      ? rightDateColumn
      : rightMetadata.default_date_column || rightMetadata.date_columns[0] || ""
    : rightDateColumn
  const resolvedLeftMetric = leftMetadata
    ? leftMetadata.numeric_columns.includes(leftMetric)
      ? leftMetric
      : leftMetadata.numeric_columns[0] || ""
    : leftMetric
  const resolvedRightMetric = rightMetadata
    ? rightMetadata.numeric_columns.includes(rightMetric)
      ? rightMetric
      : rightMetadata.numeric_columns[0] || ""
    : rightMetric

  const setupScope = JSON.stringify([user?.id, activeWorkspaceId, workspaceVersion, leftDatasetId, rightDatasetId,
    resolvedLeftDateColumn, resolvedRightDateColumn, resolvedLeftMetric, resolvedRightMetric, leftFilter, rightFilter,
    name, period, aggregation, method, lagMode, lagPeriods, lagDirection, minimumObservations, maximumLag])
  const currentSetup = useRef(setupScope)
  useLayoutEffect(() => {
    currentSetup.current = setupScope
    return () => { currentSetup.current = "" }
  }, [setupScope])

  useEffect(() => {
    if (!user?.id) return
    const userId = user.id
    let current = true

    async function load() {
      setLoading(true)
      setError("")
      try {
        const [datasetResult, relationshipResult] = await Promise.all([
          getDatasets(
            userId,
            activeWorkspaceId,
            user?.primaryEmailAddress?.emailAddress
          ),
          getDatasetRelationships(userId, activeWorkspaceId),
        ])
        if (!current) return
        setDatasets(datasetResult)
        setRelationships(relationshipResult)
        setResult(null)
        setLeftDatasetId(current => datasetResult.some(item => String(item.id) === current) ? current : String(datasetResult[0]?.id ?? ""))
        setRightDatasetId(current => datasetResult.some(item => String(item.id) === current) ? current : String(datasetResult[1]?.id ?? ""))
      } catch (loadError) {
        if (current) {
          setError(getErrorMessage(loadError, "Unable to load relationship setup."))
        }
      } finally {
        if (current) setLoading(false)
      }
    }

    void load()
    return () => {
      current = false
    }
  }, [
    activeWorkspaceId,
    user?.id,
    user?.primaryEmailAddress?.emailAddress,
    workspaceVersion,
    refreshVersion,
  ])

  useEffect(() => {
    const ids = [leftDatasetId, rightDatasetId]
      .filter(Boolean)
      .map(Number)
    if (!user?.id || ids.length === 0) return
    const userId = user.id

    let current = true

    async function loadMetadata() {
      setLoadingMetadata(true)
      setMetadataFailed(false)
      try {
        const response = await getDatasetJoinMetadata(
          ids,
          userId,
          activeWorkspaceId
        )
        if (current) setMetadata(response.datasets)
      } catch (metadataError) {
        if (current) {
          setMetadata([])
          setMetadataFailed(true)
          setError(getErrorMessage(metadataError, "Unable to load dataset columns."))
        }
      } finally {
        if (current) setLoadingMetadata(false)
      }
    }

    void loadMetadata()

    return () => {
      current = false
    }
  }, [activeWorkspaceId, leftDatasetId, rightDatasetId, user?.id, refreshVersion])

  function setupIssue(direction = lagDirection, mode = lagMode) {
    if (loading || loadingMetadata) return "Loading dataset columns..."
    if (metadataFailed) return "Dataset columns could not be loaded. Retry to continue."
    const minimum = Number(minimumObservations), maximum = Number(maximumLag), fixedLag = mode === "automatic" ? 0 : Number(lagPeriods)
    if (!Number.isInteger(minimum) || minimum < MINIMUM_RELATIONSHIP_OBSERVATIONS || minimum > MAXIMUM_RELATIONSHIP_OBSERVATIONS) {
      return "Choose between 24 and 3653 minimum historical observations."
    }
    if (!Number.isInteger(maximum) || maximum < 0 || maximum > RELATIONSHIP_DEFAULTS.maximumLag || !Number.isInteger(fixedLag) || fixedLag < 0 || fixedLag > RELATIONSHIP_DEFAULTS.maximumLag || mode === "manual" && fixedLag > maximum) {
      return "Choose a maximum lag from 0 to 12. If saved timing is outside this limit, select the outcome dataset again."
    }
    if (incompleteFilter) {
      return "Choose at least one unique value for each selected dimension column."
    }
    if (
      !leftDatasetId ||
      !rightDatasetId ||
      !resolvedLeftDateColumn ||
      !resolvedRightDateColumn ||
      !resolvedLeftMetric ||
      !resolvedRightMetric
    ) {
      return "Choose two datasets, a date column, and a numeric metric for each side."
    }
    if (leftDatasetId === rightDatasetId) {
      return "Choose two different datasets."
    }
    if (direction === null || direction === "auto") return "Select which dataset is the outcome."
    return ""
  }

  function buildPayload(direction = lagDirection, mode = lagMode): DatasetRelationshipPayload | null {
    const issue = setupIssue(direction, mode)
    if (issue || !direction) { setError(issue); return null }
    const minimum = Number(minimumObservations), maximum = Number(maximumLag), fixedLag = mode === "automatic" ? 0 : Number(lagPeriods)
    return {
      name: name.trim() || "Cross-source relationship",
      left: {
        dataset_id: Number(leftDatasetId),
        date_column: resolvedLeftDateColumn,
        metric_column: resolvedLeftMetric,
        ...(leftFilter ? { dimension_filter: leftFilter } : {}),
      },
      right: {
        dataset_id: Number(rightDatasetId),
        date_column: resolvedRightDateColumn,
        metric_column: resolvedRightMetric,
        ...(rightFilter ? { dimension_filter: rightFilter } : {}),
      },
      period,
      aggregation,
      method,
      minimum_observations: minimum,
      maximum_lag: maximum,
      lag_direction: direction,
      lag_mode: mode,
      lag_periods: fixedLag,
    }
  }

  async function handlePreview() {
    if (!user?.id || pending.current) return
    const payload = buildPayload()
    if (!payload) return
    pending.current = true
    setBusy(true)
    setResult(null)
    setError("")
    setStatusMessage("")
    const scope = setupScope
    try {
      const calculated = await previewDatasetRelationship(payload, user.id, activeWorkspaceId)
      if (currentSetup.current === scope) setResult(calculated)
    } catch (previewError) {
      if (currentSetup.current === scope) setError(getErrorMessage(previewError, "Unable to calculate relationship."))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  async function handleSave() {
    if (!user?.id || !canSaveRelationships || pending.current || !result || result.id) return
    const payload = buildPayload()
    if (!payload) return
    pending.current = true
    setBusy(true)
    setError("")
    setStatusMessage("")
    const scope = setupScope
    try {
      const saved = await createDatasetRelationship(
        payload,
        user.id,
        activeWorkspaceId
      )
      if (currentSetup.current !== scope) return
      setResult(saved)
      setRelationships(current => [
        saved,
        ...current.filter(item => item.id !== saved.id),
      ])
      setStatusMessage("Relationship saved for this workspace.")
    } catch (saveError) {
      if (currentSetup.current === scope) setError(getErrorMessage(saveError, "Unable to save relationship."))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  async function handleDelete(relationship: DatasetRelationship) {
    if (!user?.id || !canSaveRelationships) return
    if (!relationship.id || deletingRelationshipId !== null) return

    const confirmed = window.confirm(
      `Delete ${relationship.name}? This saved relationship will be removed from this workspace and any alert that monitors it.`
    )
    if (!confirmed) return

    const relationshipId = relationship.id
    setDeletingRelationshipId(relationshipId)
    setError("")
    setStatusMessage("")
    try {
      await deleteDatasetRelationship(
        relationshipId,
        user.id,
        activeWorkspaceId
      )
      setRelationships(current => current.filter(item => item.id !== relationshipId))
      if (result?.id === relationshipId) setResult(null)
      setStatusMessage(t("Relationship removed."))
    } catch (deleteError) {
      setError(getErrorMessage(deleteError, t("Unable to remove relationship.")))
    } finally {
      setDeletingRelationshipId(null)
    }
  }

  function changeDimensionFilter(identity: string, filter: DimensionFilter | undefined) {
    setDimensionFilters(current => ({ ...current, [filterKey(identity)]: filter }))
    setResult(null); setStatusMessage(""); setError("")
  }

  function changeAnalysisSetting(update: () => void) {
    update()
    setResult(null); setStatusMessage(""); setError("")
  }

  async function chooseOutcome(side: DatasetSide) {
    if (pending.current) return
    const nextDirection = side === "left" ? "b_leads_a" : "a_leads_b"
    if (lagMode !== "manual" && nextDirection === lagDirection) return
    if (!result) {
      changeAnalysisSetting(() => { setLagMode("automatic"); setLagDirection(nextDirection); setLagPeriods("0") })
      return
    }
    if (!user?.id) return
    const payload = buildPayload(nextDirection, "automatic")
    if (!payload) return
    pending.current = true
    setBusy(true); setUpdatingDirection(true); setError(""); setStatusMessage("")
    const scope = setupScope
    try {
      const calculated = await previewDatasetRelationship(payload, user.id, activeWorkspaceId)
      if (currentSetup.current !== scope) return
      setLagMode("automatic"); setLagDirection(nextDirection); setLagPeriods("0")
      setResult(calculated)
    } catch (roleError) {
      if (currentSetup.current === scope) setError(getErrorMessage(roleError, "Unable to update the outcome dataset."))
    } finally {
      pending.current = false
      setBusy(false); setUpdatingDirection(false)
    }
  }

  function openSavedRelationship(relationship: DatasetRelationship) {
    if (pending.current) return
    setLeftDatasetId(String(relationship.left.dataset_id)); setRightDatasetId(String(relationship.right.dataset_id))
    setLeftDateColumn(relationship.left.date_column); setRightDateColumn(relationship.right.date_column)
    setLeftMetric(relationship.left.metric_column); setRightMetric(relationship.right.metric_column)
    setName(relationship.name); setPeriod(relationship.period); setAggregation(relationship.aggregation)
    setMethod(relationship.method); setLagMode(relationship.lag_mode || "manual"); setLagPeriods(String(relationship.lag_periods))
    setLagDirection(relationship.direction_setting ?? relationship.lag_direction ?? null)
    setMinimumObservations(String(relationship.minimum_observations ?? RELATIONSHIP_DEFAULTS.minimumObservations))
    setMaximumLag(String(relationship.maximum_lag ?? RELATIONSHIP_DEFAULTS.maximumLag))
    setDimensionFilters(current => ({ ...current,
      [filterKey(String(relationship.left.dataset_id))]: relationship.left.dimension_filter || undefined,
      [filterKey(String(relationship.right.dataset_id))]: relationship.right.dimension_filter || undefined,
    }))
    setResult(relationship); setStatusMessage(""); setError("")
  }

  function refresh() {
    if (pending.current) return
    setResult(null); setStatusMessage(""); setError("")
    setRefreshVersion(current => current + 1)
  }
  const issue = setupIssue()

  return (
    <div className="space-y-7">
      <DashboardPageHeader
        title="Relationships"
        actions={
          <button
            type="button"
            onClick={refresh}
            disabled={busy || loading || loadingMetadata}
            className="inline-flex items-center gap-2 rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-medium text-gray-700 shadow-sm hover:bg-gray-50"
            title="Refresh relationships"
          >
            <RefreshCw size={16} />
            {t("Refresh")}
          </button>
        }
      />

      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
          {metadataFailed && <button type="button" disabled={busy || loadingMetadata} onClick={refresh} className="ml-3 inline-flex items-center gap-1 font-medium"><RefreshCw size={14} />{t("Retry dataset columns")}</button>}
        </div>
      )}
      {statusMessage && (
        <div role="status" className="rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-700">
          {statusMessage}
        </div>
      )}

      <section className="rounded-2xl border bg-white p-5 shadow-sm sm:p-6">
        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-blue-50 p-2 text-blue-700">
            <GitCompare size={19} />
          </div>
          <div>
            <h2 className="text-lg font-semibold">{t("Compare two metrics")}</h2>
            <p className="mt-1 text-sm text-gray-500">
              {t("Decisionate calculates the relationship from aligned data. It does not imply that one metric caused the other.")}
            </p>
            <p className="mt-2 text-xs leading-5 text-gray-600">{t("Anomaly detection looks for unusually high or low results within a metric. It is available in Business Analysis; this page compares relationships and does not run anomaly detection.")}</p>
          </div>
        </div>

        {loading ? (
          <p role="status" className="mt-6 text-sm text-gray-500">{t("Loading datasets...")}</p>
        ) : datasets.length < 2 ? (
          <p className="mt-6 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            {t("Add at least two datasets before defining a cross-source relationship.")}
            <Link href="/datasets" className="ml-2 underline">{t("Open datasets")}</Link>
          </p>
        ) : (
          <div className="mt-6 space-y-5">
            <label className="block max-w-xl space-y-2">
              <span className="text-sm font-medium text-gray-700">{t("Relationship name")}</span>
              <input
                value={name}
                onChange={event => changeAnalysisSetting(() => setName(event.target.value))}
                disabled={busy}
                className="h-10 w-full rounded-xl border border-gray-200 px-3 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                placeholder={t("Marketing spend and revenue")}
              />
            </label>

            <div className="grid gap-4 lg:grid-cols-2">
              <RelationshipSide
                label={t("Dataset A")}
                datasetRole={outcomeSide === "left" ? "Outcome" : outcomeSide ? "Input / expense" : undefined}
                onChooseOutcome={() => void chooseOutcome("left")}
                datasets={datasets}
                datasetId={leftDatasetId}
                dateColumn={resolvedLeftDateColumn}
                metric={resolvedLeftMetric}
                metadata={leftMetadata}
                onDatasetChange={value => changeAnalysisSetting(() => setLeftDatasetId(value))}
                onDateChange={value => changeAnalysisSetting(() => setLeftDateColumn(value))}
                onMetricChange={value => changeAnalysisSetting(() => setLeftMetric(value))}
                userId={user?.id} workspaceId={activeWorkspaceId} filterContext={filterKey(leftDatasetId)}
                dimensionFilter={leftFilter} onDimensionFilterChange={value => changeDimensionFilter(leftDatasetId, value)} disabled={busy || loadingMetadata}
              />
              <RelationshipSide
                label={t("Dataset B")}
                datasetRole={outcomeSide === "right" ? "Outcome" : outcomeSide ? "Input / expense" : undefined}
                onChooseOutcome={() => void chooseOutcome("right")}
                datasets={datasets}
                datasetId={rightDatasetId}
                dateColumn={resolvedRightDateColumn}
                metric={resolvedRightMetric}
                metadata={rightMetadata}
                onDatasetChange={value => changeAnalysisSetting(() => setRightDatasetId(value))}
                onDateChange={value => changeAnalysisSetting(() => setRightDateColumn(value))}
                onMetricChange={value => changeAnalysisSetting(() => setRightMetric(value))}
                userId={user?.id} workspaceId={activeWorkspaceId} filterContext={filterKey(rightDatasetId)}
                dimensionFilter={rightFilter} onDimensionFilterChange={value => changeDimensionFilter(rightDatasetId, value)} disabled={busy || loadingMetadata}
              />
            </div>
            {updatingDirection && <p role="status" className="flex items-center gap-2 text-sm text-blue-700"><LoaderCircle size={16} aria-hidden="true" className="shrink-0 animate-spin motion-reduce:animate-none" />{t("Updating relationship...")}</p>}

            <fieldset disabled={busy} aria-label={t("Relationship analysis")} className="min-w-0 space-y-4 border-y border-gray-100 py-4">
              <h3 className="text-sm font-semibold">{t("Relationship analysis")}</h3>
              <h4 className="text-sm font-medium">{t("Evaluate timing")}</h4>
              {lagMode === "manual" && <p className="text-sm">{t("Saved fixed lag")}: {lagPeriods} {t(formatPeriodUnit(period))}{Number(lagPeriods) === 1 ? "" : "s"}</p>}
              <div className="grid gap-4 sm:grid-cols-2">
                <SelectField label={t("Group by")} value={period} onChange={value => changeAnalysisSetting(() => setPeriod(value as DashboardAggregation))} options={periodOptions} />
                <SelectField label={t("Aggregation")} value={aggregation} onChange={value => changeAnalysisSetting(() => setAggregation(value as DashboardValueAggregation))} options={aggregationOptions} />
                <SelectField label={t("Correlation method")} value={method} onChange={value => changeAnalysisSetting(() => setMethod(value as "pearson" | "spearman"))} options={[{ value: "spearman", label: t("Spearman") }, { value: "pearson", label: t("Pearson") }]} />
                <label className="space-y-2"><span className="text-sm font-medium text-gray-700">{t("Minimum historical observations")}</span><input type="number" min={MINIMUM_RELATIONSHIP_OBSERVATIONS} max={MAXIMUM_RELATIONSHIP_OBSERVATIONS} required value={minimumObservations} onChange={event => changeAnalysisSetting(() => setMinimumObservations(event.target.value))} className="h-10 w-full rounded-md border border-gray-200 bg-white px-3 text-sm" /></label>
                {lagMode === "automatic" && <label className="space-y-2"><span className="text-sm font-medium text-gray-700">{t("Maximum lag")}</span><input type="number" min={0} max={RELATIONSHIP_DEFAULTS.maximumLag} required value={maximumLag} onChange={event => changeAnalysisSetting(() => setMaximumLag(event.target.value))} className="h-10 w-full rounded-md border border-gray-200 bg-white px-3 text-sm" /></label>}
              </div>
              <p className="text-xs leading-5 text-gray-600">{t("Maximum lag sets how far apart to compare changes, not how long a result is guaranteed to take. One period is one day, week, month or quarter, according to Group by.")}</p>
            </fieldset>

            {issue && <p id="relationship-setup-issue" role="status" className="text-sm text-gray-600">{t(issue)}</p>}

            <div className="flex flex-wrap gap-3 border-t border-gray-100 pt-5">
              <button
                type="button"
                onClick={() => void handlePreview()}
                disabled={busy || Boolean(issue)}
                aria-describedby={issue ? "relationship-setup-issue" : undefined}
                className="inline-flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 py-2.5 text-sm font-medium text-blue-800 hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <GitCompare size={16} />
                {busy ? t(updatingDirection ? "Updating relationship..." : "Calculating...") : t("Preview relationship")}
              </button>
            </div>
          </div>
        )}
      </section>

      {result && (
        <>
          <RelationshipResult relationship={result} />
          {canSaveRelationships && <div className="pb-3"><EditResultName key={result.id || "preview"} name={result.name} label="Relationship name" disabled={busy}
            onSave={async name => {
              if (!user?.id || pending.current) return
              pending.current = true; setBusy(true)
              const scope = setupScope
              try {
                const renamed = result.id ? await renameDatasetRelationship(result.id, name, user.id, activeWorkspaceId) : { name }
                if (currentSetup.current !== scope) return
                setName(renamed.name)
                setResult(current => current ? { ...current, name: renamed.name } : current)
                if (result.id) setRelationships(current => current.map(item => item.id === result.id ? { ...item, name: renamed.name } : item))
              } finally { pending.current = false; setBusy(false) }
            }} /></div>}
          {canSaveRelationships && !result.id && <button type="button" onClick={() => void handleSave()} disabled={busy || Boolean(issue)}
            className="inline-flex items-center gap-2 rounded-lg bg-[var(--decisionate-brand-primary)] px-4 py-2.5 text-sm font-medium text-[var(--decisionate-brand-primary-surface-text)] disabled:opacity-60">
            <Save size={16} />{t(busy && !updatingDirection ? "Saving..." : "Save relationship")}
          </button>}
        </>
      )}

      <section id="saved-relationships" className="scroll-mt-24 rounded-2xl border bg-white p-5 shadow-sm sm:p-6">
        <div>
          <h2 className="text-lg font-semibold">{t("Saved relationships")}</h2>
          <p className="mt-1 text-sm text-gray-500">{t("Saved definitions are recalculated from the latest dataset contents when opened.")}</p>
        </div>
        {relationships.length === 0 ? (
          <p className="mt-5 text-sm text-gray-500">{t("No cross-source relationships saved yet.")}</p>
        ) : (
          <div className="mt-5 space-y-3">
            {relationships.map(relationship => (
              <div key={relationship.id} className="flex flex-col gap-3 rounded-xl border border-gray-100 bg-gray-50 p-4 sm:flex-row sm:items-center sm:justify-between">
                <button
                  type="button"
                  onClick={() => openSavedRelationship(relationship)}
                  disabled={busy || loading || loadingMetadata}
                  className="min-w-0 text-left"
                >
                  <p className="truncate font-medium text-gray-900">{relationship.name}</p>
                  <p className="mt-1 truncate text-xs text-gray-500">
                    {relationshipPairLabel(relationship)}
                  </p>
                  {[relationship.left, relationship.right].map((side, index) => side.dimension_filter && <p key={index} className="mt-1 break-words text-xs text-gray-600">{index === 0 ? "A" : "B"} / {dimensionFilterLabel(side.dimension_filter)}</p>)}
                </button>
                <div className="flex shrink-0 items-center gap-3">
                  <span className={`rounded-full border px-2.5 py-1 text-xs font-medium ${relationshipTone(relationship)}`}>
                    {!hasCorrelationScore(relationship)
                      ? t(unavailableCorrelationLabel(relationship))
                      : `${relationship.direction} ${formatCorrelation(relationship.correlation)}`}
                  </span>
                  {canSaveRelationships && <button
                    type="button"
                    onClick={() => void handleDelete(relationship)}
                    disabled={busy || deletingRelationshipId !== null || !relationship.id}
                    className="rounded-lg p-2 text-gray-500 hover:bg-white hover:text-red-600 disabled:opacity-50"
                    aria-label={`Delete ${relationship.name}`}
                    title={t("Delete relationship")}
                  >
                    <Trash2 size={16} />
                  </button>}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}

function RelationshipSide({
  label,
  datasetRole,
  onChooseOutcome,
  datasets,
  datasetId,
  dateColumn,
  metric,
  metadata,
  onDatasetChange,
  onDateChange,
  onMetricChange,
  userId, workspaceId, filterContext, dimensionFilter, onDimensionFilterChange, disabled,
}: {
  label: string
  datasetRole?: "Outcome" | "Input / expense"
  onChooseOutcome: () => void
  datasets: DatasetSummary[]
  datasetId: string
  dateColumn: string
  metric: string
  metadata?: DatasetJoinMetadata
  onDatasetChange: (value: string) => void
  onDateChange: (value: string) => void
  onMetricChange: (value: string) => void
  userId?: string; workspaceId?: string; filterContext: string; dimensionFilter?: DimensionFilter
  onDimensionFilterChange: (value: DimensionFilter | undefined) => void; disabled: boolean
}) {
  const { t } = useDecisionateText()

  return (
    <fieldset disabled={disabled} aria-label={label} className="min-w-0 space-y-4 rounded-xl border border-gray-100 bg-gray-50 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <h3 className="text-sm font-semibold text-gray-900">{label}</h3>
          {datasetRole && <span className="text-xs font-semibold text-blue-800">{t(datasetRole)}</span>}
        </div>
        <button type="button" disabled={!datasetId} aria-pressed={datasetRole === "Outcome"} onClick={onChooseOutcome}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-gray-200 bg-white px-2.5 py-1.5 text-left text-xs font-medium text-gray-800 hover:border-blue-400 aria-pressed:border-blue-300 aria-pressed:bg-blue-50 aria-pressed:text-blue-800 disabled:opacity-50">
          <Target size={14} aria-hidden="true" className="shrink-0" />{t("Use as outcome")}
        </button>
      </div>
      <SelectField
        label={t("Dataset")}
        value={datasetId}
        onChange={onDatasetChange}
        options={datasets.map(dataset => ({ value: String(dataset.id), label: dataset.file_name }))}
      />
      <SelectField
        label={t("Date column")}
        value={dateColumn}
        onChange={onDateChange}
        options={(metadata?.date_columns ?? []).map(column => ({ value: column, label: column }))}
      />
      <SelectField
        label={t("Numeric metric")}
        value={metric}
        onChange={onMetricChange}
        options={(metadata?.numeric_columns ?? []).map(column => ({ value: column, label: column }))}
      />
      {userId && datasetId && <DatasetDimensionFilter key={filterContext} datasetId={Number(datasetId)} userId={userId} workspaceId={workspaceId}
        value={dimensionFilter} onChange={onDimensionFilterChange} disabled={disabled} />}
    </fieldset>
  )
}

function SelectField({
  label,
  value,
  onChange,
  options,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  options: Array<{ value: string; label: string }>
}) {
  const { t } = useDecisionateText()
  const id = useId()

  return (
    <div className="min-w-0 space-y-2">
      <label htmlFor={id} className="block text-sm font-medium text-gray-700">{label}</label>
      <select
        id={id}
        value={value}
        onChange={event => onChange(event.target.value)}
        className="h-10 w-full min-w-0 rounded-xl border border-gray-200 bg-white px-3 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
      >
        <option value="">{t("Choose")} {label.toLowerCase()}</option>
        {options.map(option => (
          <option key={option.value} value={option.value}>{option.label}</option>
        ))}
      </select>
    </div>
  )
}

function RelationshipResult({ relationship }: { relationship: DatasetRelationship }) {
  const { t } = useDecisionateText()
  const hasScore = hasCorrelationScore(relationship)
  const hasLag = hasScore && Number.isInteger(relationship.lag_periods) && relationship.lag_periods >= 0
  const lagUnit = `${formatPeriodUnit(relationship.period)}${relationship.lag_periods === 1 ? "" : "s"}`
  const missingHistory = relationship.status !== "unavailable" && !hasScore
    && relationship.minimum_observations !== undefined
    && relationship.matched_period_count < relationship.minimum_observations
  const outcomeSide = relationshipOutcomeSide(relationship.direction_setting ?? relationship.lag_direction)
  const leftLabel = `${relationship.left_dataset_name} · ${relationship.left.metric_column}`
  const rightLabel = `${relationship.right_dataset_name} · ${relationship.right.metric_column}`
  const input = outcomeSide === "left" ? rightLabel : leftLabel
  const output = outcomeSide === "left" ? leftLabel : rightLabel
  const score = relationship.correlation ?? 0
  let nextStep = t("Keep the current plan. Compare the same segments over another complete period and check whether the pattern repeats.")
  if (!hasScore) {
    nextStep = missingHistory
      ? t("Add matching dates in both datasets and rerun with the same filters. Do not fill missing periods with zero.")
      : t("Check both date columns, filters and whether the selected metrics actually varied before rerunning.")
  } else if (Math.abs(score) < 0.4) {
    nextStep = t("Do not raise or cut spending based on this weak pattern. Check for mismatched dates and segments. For spending, compare cost per verified result with your target.")
  } else if (score < 0) {
    nextStep = t("Keep spending unchanged. Check whether spending rose in response to an earlier drop in results. Compare like periods without overlapping promotions.")
  } else if (score >= 0.7 && outcomeSide && hasLag && relationship.lag_periods > 0) {
    nextStep = `${t("In Business Analysis, open Performance Insights. Set the input to")} ${input} ${t("and the outcome to")} ${output}. ${t("Check whether the timing repeats in separate periods before testing a change.")}`
  }

  return (
    <section aria-label={t("Relationship evidence")} className="rounded-2xl border bg-white p-5 shadow-sm sm:p-6">
      <div className="grid items-start gap-4 md:grid-cols-[minmax(0,1fr)_16rem]">
        <div className="min-w-0 break-words">
          <p className="text-xs font-medium uppercase tracking-wide text-blue-700">{t("Relationship evidence")}</p>
          <h2 className="mt-1 text-lg font-semibold">{relationship.name}</h2>
          <p className="mt-1 text-sm font-medium text-gray-800">
            {relationship.association_summary || relationship.decision_context}
          </p>
          <p className="mt-3 break-words text-sm leading-6"><strong>{t("Next step")}: </strong>{nextStep}</p>
          <p className="mt-2 text-xs text-gray-500">
            {relationship.causation_disclaimer || t("Association does not establish causation.")}
          </p>
        </div>
        <aside aria-label={t("Correlation coefficient")} className={`min-w-0 rounded-lg border px-4 py-3 ${relationshipTone(relationship)}`}>
          <p className="text-xs font-medium">{t("Correlation coefficient")}</p>
          <p className="mt-1 text-xs leading-5">{t("How closely the metrics move together")}</p>
          <p className={`mt-1 font-semibold ${hasScore ? "text-2xl tabular-nums" : "text-base"}`}>
            {hasScore ? formatCorrelation(relationship.correlation) : t(unavailableCorrelationLabel(relationship))}
          </p>
          {hasScore ? (
            <p className="mt-1 text-xs capitalize">{relationship.relationship_strength} {relationship.direction}</p>
          ) : (
            <p className="mt-1 text-xs">
              {missingHistory
                ? t("{matched} of {required} matching periods.")
                    .replace("{matched}", String(relationship.matched_period_count))
                    .replace("{required}", String(relationship.minimum_observations))
                : relationship.status === "unavailable"
                  ? t("Check the source data and saved filters.")
                  : t("A score could not be calculated from these values.")}
            </p>
          )}
        </aside>
      </div>

      {outcomeSide && <dl className="mt-4 grid gap-2 text-sm sm:grid-cols-2">
        <div className="min-w-0 break-words"><dt className="font-semibold">{t("Input / expense")}</dt><dd>{outcomeSide === "left" ? rightLabel : leftLabel}</dd></div>
        <div className="min-w-0 break-words"><dt className="font-semibold">{t("Outcome")}</dt><dd>{outcomeSide === "left" ? leftLabel : rightLabel}</dd></div>
      </dl>}
      <p className="mt-3 text-xs leading-5 text-gray-600">{t("Correlation runs from -1 to +1. Near +1: rise and fall together. Near -1: move in opposite directions. Near 0: no clear pattern in this test. This is not a percentage, revenue earned per dollar or proof of cause.")}</p>

      {[relationship.left, relationship.right].map((side, index) => side.dimension_filter && <p key={index} className="mt-3 break-words text-sm text-gray-600">
        <span className="font-medium">{index === 0 ? relationship.left_dataset_name : relationship.right_dataset_name}</span> / {dimensionFilterLabel(side.dimension_filter)}
      </p>)}

      <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MetricStat label={t("Shared periods")} value={String(relationship.matched_period_count)} />
        <MetricStat label={t("Method")} value={relationship.method} />
        <MetricStat label={t("Aggregation")} value={`${relationship.aggregation} · ${relationship.period}`} />
        <MetricStat
          label={relationship.lag_mode === "manual" ? t("Lag (selected comparison)") : t("Lag (observed)")}
          value={!hasLag ? t("Not established") : relationship.lag_periods === 0
            ? t("0 (same period)") : `${relationship.lag_periods} ${t(lagUnit)}`}
          detail={hasLag && relationship.lag_periods > 0 ? relationshipPairLabel(relationship) : undefined}
        />
      </div>
      <p className="mt-3 text-xs leading-5 text-gray-600">{t("Lead means changes first. Lag is the time between changes, not a promise of when a future result will appear. Zero means both were compared in the same period.")}</p>
      {relationship.direction_suggestion && <div className="mt-4 space-y-1 text-sm">
        <p className="break-words font-medium">{t("Observed timing order")}: {relationship.direction_suggestion.direction ? relationshipPairLabel(relationship) : t("Not established")}</p>
        <p className="text-gray-600">{t(relationship.direction_suggestion.message)}</p>
      </div>}
      {hasLag && relationship.lag_mode === "manual" && <p className="mt-3 text-xs text-gray-600">{t("Selected comparison, not an estimated delay.")}</p>}
      {hasLag && relationship.lag_mode !== "manual" && relationship.lag_credibility !== "credible" && <p className="mt-3 text-xs text-amber-800">{t("Tentative lag; the timing evidence is not yet dependable.")}</p>}

      {relationship.lag_mode !== "manual" && relationship.lag_candidates && relationship.lag_candidates.length > 0 && (
        <details className="mt-5 rounded-xl border border-gray-100 bg-gray-50 px-4 py-3">
          <summary className="cursor-pointer text-sm font-medium text-gray-700">
            {t("View timing evidence")}
          </summary>
          <div className="mt-3 overflow-x-auto">
            <table className="min-w-full text-left text-xs">
              <thead className="text-gray-500">
                <tr>
                  <th className="px-2 py-2">{t("Delay")}</th>
                  <th className="px-2 py-2">{t("Correlation")}</th>
                  <th className="px-2 py-2">{t("Periods")}</th>
                  <th className="px-2 py-2">{t("Evidence")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {relationship.lag_candidates.map(candidate => (
                  <tr key={candidate.lag_periods}>
                    <td className="px-2 py-2">{candidate.lag_periods === 0 ? t("Same period") : `${candidate.lag_periods} ${t(formatPeriodUnit(relationship.period))}`}</td>
                    <td className="px-2 py-2">{t(formatCorrelation(candidate.correlation))}</td>
                    <td className="px-2 py-2">{candidate.matched_period_count}</td>
                    <td className="px-2 py-2">{candidate.credible ? t("Credible") : t("Limited")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}

      {relationship.evidence.length > 0 && (
        <div className="mt-5 overflow-x-auto rounded-xl border border-gray-100">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-3 py-2">{t("Period")}</th>
                <th className="px-3 py-2">{relationship.left.metric_column}</th>
                <th className="px-3 py-2">{relationship.right.metric_column}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {relationship.evidence.slice(-8).map(row => (
                <tr key={row.period}>
                  <td className="whitespace-nowrap px-3 py-2 text-gray-500">{row.period}</td>
                  <td className="px-3 py-2 font-medium text-gray-900">{row.left_value ?? "—"}</td>
                  <td className="px-3 py-2 font-medium text-gray-900">{row.right_value ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

function MetricStat({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="rounded-xl border border-gray-100 bg-gray-50 px-3 py-2.5">
      <p className="text-xs text-gray-500">{label}</p>
      <p className="mt-1 break-words text-sm font-semibold text-gray-900">{value}</p>
      {detail && <p className="mt-1 break-words text-xs text-gray-600">{detail}</p>}
    </div>
  )
}
