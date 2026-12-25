"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import dynamic from "next/dynamic"
import { useRouter } from "next/navigation"
import { ArrowDown, CalendarDays, ChartNoAxesCombined, FileText, Link2, LoaderCircle, Play, Plus, Printer, RefreshCw, Save, Send, Share2, Square, Trash2, X } from "lucide-react"
import { ShareEmailModal, type ShareEmailResult } from "@/features/sharing/share-email-modal"
import { correlationRequest, getMyOrganization, getOrganizationWorkspaces, type WeeklyReportDeliveryResult } from "@/lib/api"
import { defaultWorkspaceBrand, getWorkspaceBrand, type WorkspaceBrand } from "@/lib/workspace-brand"
import { WorkspaceBrandMark } from "@/app/dashboard/workspace-brand-mark"
import { useDecisionateText } from "@/app/use-decisionate-language"
import type { CatalogDataset } from "@/features/relationships/types"
import { CorrelationInsights } from "@/features/relationships/correlation-widgets"
import { ReportMetricPicker, reportDateColumn } from "./report-metric-picker"
import { ReportDatasetAdder } from "./report-dataset-adder"
import { isJoinedReportDataset, loadReportCatalogDataset, loadReportCatalogPage, mergeReportCatalog as mergeCatalog } from "./report-catalog-loading"
import { editableDefinition, reportPreviewDefinition, restoreReportDraft, selectedReportDimensionFilters, selectedMetricTargets, type BusinessReport, type ReportDefinition } from "./types"
import { ReportDecisions, ReportRelationshipFindings } from "./report-evidence-sections"
import { defaultReportName, isDefaultReportName, reportDraftName } from "./default-report-name"
import { reportExcludedPairs, reportPairDirections, reportPairKey, reportTestCount, retainRelationshipRoles, unorderedReportPairKey } from "./pair-directions"
import { ReportPairDirections } from "./report-pair-directions"
import { ReportRelationshipRoles } from "./report-relationship-roles"
import { ReportAnomalies } from "./report-anomalies"
import { ReportGrouping } from "./report-grouping"
import { historicalEvidenceHref } from "./legacy-relationship-destination"
import { AnalysisFailedError, AnalysisUnavailableError, analysisPhaseLabel, waitForAnalysis, type AnalysisJob } from "./analysis-jobs"
import { dimensionFilterLabel } from "@/features/datasets/components/dimension-filter"
import { MAXIMUM_RELATIONSHIP_OBSERVATIONS, MINIMUM_RELATIONSHIP_OBSERVATIONS, RELATIONSHIP_DEFAULTS } from "@/features/relationships/defaults"
import { impactReady, newImpactStudy, retainedImpactStudy, type ImpactStudy } from "./impact-types"
import { ImpactBuilder } from "./impact-builder"
import { impactSetupIssue } from "./impact-builder-state"
import { ImpactResult } from "./impact-result"
import { importWeeklyPerformanceReport, weeklyAnalysisCount, weeklyDefinition, weeklyDeliveryIssue, weeklyPreviewDefinition, type WeeklySettings } from "./weekly-settings"
import { automaticImpactDefinition, decisionReviewDefinition, decisionReviewDetails, type DecisionReviewContext } from "./decision-review"
import { ImpactDecisionPicker } from "./impact-decision-picker"
import { WeeklyAssessmentSetup, WeeklyDecisionUpdate } from "./weekly-decision-update"
import { reportHistoryQuery, reportPagePath } from "./report-navigation"
import { AnalysisTools } from "./analysis-tools"
import { WeeklyIntelligenceReport } from "./weekly-intelligence"
import { ReportTargetResults } from "./report-target-results"
import { WeeklyTimezone } from "./weekly-timezone"
import { WeeklyTools } from "./weekly-tools"
import { defaultReportQuestion, reportSetupIssue } from "./report-workflow"
import { ReportTakeaways } from "./report-takeaways"
import { EditResultName } from "./edit-result-name"

const input = "mt-1 min-h-10 w-full min-w-0 rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-950"
const command = "inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-md border px-3 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
const button = `${command} border-gray-300 bg-white`
const primaryButton = `${command} border-[var(--decisionate-brand-primary)] bg-[var(--decisionate-brand-primary)] text-[var(--decisionate-brand-primary-surface-text)]`
type SavedReport = { report_id: string; name: string; created_at: string; history_kind?: string; window?: { start: string; end: string } }
const errorMessage = (error: unknown) => error instanceof Error ? error.message : "Report unavailable. Your selections have been preserved."

const MetricTrends = dynamic(() => import("./report-metric-trends").then(module => module.MetricTrends), {
  loading: () => <div role="status" className="flex min-h-80 items-center justify-center gap-2 text-sm text-gray-600"><LoaderCircle size={16} className="animate-spin" />Loading charts...</div>,
})
const ImpactChart = dynamic(() => import("./impact-chart").then(module => module.ImpactChart), { ssr: false })
const OutcomeForecast = dynamic(() => import("./report-outcome-forecast").then(module => module.OutcomeForecast), { ssr: false })
const ReportDecisionComposer = dynamic(() => import("@/features/decisions/components/report-decision-composer").then(module => module.ReportDecisionComposer))

async function hydrateCatalog(userId: string, workspaceId: string | undefined, current: CatalogDataset[], value: ReportDefinition, signal: AbortSignal) {
  let result = current
  const request = <T,>(path: string, init: RequestInit) => correlationRequest<T>(userId, `/business-reports${path}`, init, workspaceId)
  for (const identity of new Set(value.metrics.map(metric => metric.dataset_id))) {
    if (signal.aborted) return result
    const existing = result.find(dataset => dataset.dataset_id === identity)
    if (existing && existing.catalog_status !== "pending" && !existing.error_code) continue
    const dataset = await loadReportCatalogDataset(request, existing || { dataset_id: identity, dataset_label: `Dataset #${identity}`, connector: "", date_columns: [], availability: {}, metrics: [] }, signal)
    result = mergeCatalog(result, [dataset])
  }
  return result
}

async function loadDecisionDefinition(userId: string, workspaceId: string | undefined, current: ReportDefinition, identity: number, signal?: AbortSignal) {
  const context = await correlationRequest<DecisionReviewContext>(userId, `/business-reports/review-decisions/${identity}`, { signal }, workspaceId)
  const page = context.outcome ? await correlationRequest<{ datasets: CatalogDataset[] }>(userId,
    `/business-reports/catalog?dataset_id=${context.outcome.dataset_id}`, { signal }, workspaceId) : { datasets: [] }
  signal?.throwIfAborted()
  if (context.outcome && !page.datasets[0]?.metrics.some(metric => metric.metric_key === context.outcome!.metric_key)) {
    throw new Error("The decision's outcome metric is not available for analysis. Review its dataset metric selection before continuing.")
  }
  return { definition: decisionReviewDefinition(current, context, page.datasets[0]), datasets: page.datasets }
}

export function ReportWorkspace({ userId, workspaceId, canManage, canManageEmail = canManage, canSave, canEditDecisions = false, weekly = false, impactPage = false, includeRelationships = true }: {
  userId: string; workspaceId?: string; canManage: boolean; canManageEmail?: boolean; canSave: boolean; canEditDecisions?: boolean; weekly?: boolean; impactPage?: boolean; includeRelationships?: boolean
}) {
  const { t } = useDecisionateText()
  const router = useRouter()
  const openingDraft = useRef(false)
  const [composingReport, setComposingReport] = useState<string | null>(null)
  const analysisSubmission = useRef(false)
  const draftName = useRef("")
  const reportNameInput = useRef<HTMLInputElement>(null)
  const managementAction = useRef(false)
  const weeklySendRequest = useRef<string | null>(null)
  const weeklyPreviewBeforeSend = useRef<AnalysisJob | null>(null)
  const catalogRetry = useRef(false)
  const pairDirectionsRef = useRef<HTMLElement>(null)
  const deletedReports = useRef(new Set<string>())
  const routeController = useRef<AbortController | null>(null)
  const [datasets, setDatasets] = useState<CatalogDataset[]>([])
  const [addedDatasetIds, setAddedDatasetIds] = useState<number[]>([])
  const [dateColumns, setDateColumns] = useState<Record<number, string>>({})
  const [nextOffset, setNextOffset] = useState<number | null>(null)
  const [catalogOffset, setCatalogOffset] = useState(0)
  const [catalogReload, setCatalogReload] = useState(0)
  const [catalogBusy, setCatalogBusy] = useState(impactPage)
  const [catalogError, setCatalogError] = useState(false)
  const [retryingDataset, setRetryingDataset] = useState<number | null>(null)
  const [historyError, setHistoryError] = useState(false)
  const [historyReload, setHistoryReload] = useState(0)
  const [weeklySettings, setWeeklySettings] = useState<WeeklySettings | null>(null)
  const [weeklyDirty, setWeeklyDirty] = useState(false)
  const [saved, setSaved] = useState<SavedReport[]>([])
  const [draftDefinition, setDefinition] = useState<ReportDefinition>(() => weekly ? weeklyDefinition({}) : editableDefinition({ include_relationships: includeRelationships, impact: impactPage ? newImpactStudy() : null }))
  const targetKey = weekly ? "weekly_targets" : "metric_targets"
  const [report, setReport] = useState<BusinessReport | null>(null)
  const [sharing, setSharing] = useState(false)
  const [reportSharing, setReportSharing] = useState<{ key: string; enabled: boolean } | null>(null)
  const reportSharingRequest = useRef(0)
  const shareContext = JSON.stringify([userId, workspaceId, report?.analysis_job_id || report?.report_id])
  const [sharingContext, setSharingContext] = useState("")
  const [view, setView] = useState<"explore" | "report">("explore")
  const [impactContext, setImpactContext] = useState<{ key: string; value: DecisionReviewContext | null; error: boolean } | null>(null)
  const [impactContextReload, setImpactContextReload] = useState(0)
  const reviewDecisionId = !weekly && view === "explore" ? draftDefinition.impact?.decision_id : null
  const impactContextKey = JSON.stringify([userId, workspaceId, reviewDecisionId, impactContextReload])
  const currentImpactContext = impactContext?.key === impactContextKey ? impactContext.value : null
  const impactContextError = impactContext?.key === impactContextKey && impactContext.error
  const definition = currentImpactContext ? automaticImpactDefinition(draftDefinition, currentImpactContext, datasets) : draftDefinition
  const periodIssue = reviewDecisionId && !currentImpactContext ? impactContextError ? "The decision's analysis period could not be loaded." : "Loading the decision's analysis period..." : ""
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [updatingPair, setUpdatingPair] = useState<string | null>(null)
  const [analysisJob, setAnalysisJob] = useState<AnalysisJob | null>(null)
  const [error, setError] = useState("")
  const [message, setMessage] = useState("")
  const [brand, setBrand] = useState<WorkspaceBrand>(defaultWorkspaceBrand)
  const request = <T,>(path: string, init: RequestInit = {}) => correlationRequest<T>(userId, `/business-reports${path}`, init, workspaceId)
  useEffect(() => {
    if (!report?.report_id || !canManage || weekly || impactPage) return
    let current = true
    const sequence = ++reportSharingRequest.current
    correlationRequest<{ share_enabled: boolean }>(userId, `/business-reports/${encodeURIComponent(report.report_id)}/share`, {}, workspaceId)
      .then(value => { if (current && sequence === reportSharingRequest.current) setReportSharing({ key: shareContext, enabled: value.share_enabled }) }).catch(() => {})
    return () => { current = false }
  }, [report?.report_id, canManage, weekly, impactPage, shareContext, userId, workspaceId])
  const datasetCount = new Set(definition.metrics.map(metric => metric.dataset_id)).size
  const addDatasetsManually = !impactPage
  const reportDatasetIds = new Set([...definition.metrics.map(metric => metric.dataset_id), ...addedDatasetIds])
  const reportDatasets = addDatasetsManually ? datasets.filter(dataset => reportDatasetIds.has(dataset.dataset_id)) : datasets
  const restoringDatasets = addDatasetsManually && reportDatasets.length < reportDatasetIds.size
  const joinedDatasetIds = new Set(datasets.filter(isJoinedReportDataset).map(dataset => dataset.dataset_id))
  const weeklySelected = weekly && (definition.compareMetrics !== false || Boolean(definition.weekly_tools?.length))
  const compareMetrics = !weekly || (definition.compareMetrics !== false && definition.metrics.length > 0)
  const importedPerformance = weekly && compareMetrics && Boolean(definition.weekly_performance_report_id)
  const joinedSelection = compareMetrics && definition.metrics.some(metric => joinedDatasetIds.has(metric.dataset_id))
  const roles = retainRelationshipRoles(definition.relationship_roles, definition.metrics)
  const pairCount = roles.outcome ? roles.inputs.length : 0
  const showRelationshipMetrics = !definition.impact && new Set(definition.metrics.map(item => item.dataset_id)).size > 1
  const legacyWeeklyRelationships = weekly && !roles.outcome && definition.include_relationships !== false
  const showRelationshipSettings = !definition.impact && datasetCount >= 2 && (legacyWeeklyRelationships || pairCount > 0)
  const relationships = showRelationshipSettings
  const reportRelationships = Boolean(report && !report.impact_analysis && !report.definition.impact && report.definition.scope !== "single" && report.definition.include_relationships !== false)
  const pagePath = reportPagePath(weekly, impactPage)
  const pageTitle = weekly ? "Weekly Reports" : "Business Analysis"
  const setupLabel = weekly ? "Report setup" : impactPage ? "Assessment setup" : "Build analysis"
  const previewLabel = weekly ? "Report preview" : impactPage ? "Assessment preview" : "Analysis preview"
  const historyLabel = weekly ? "Weekly history" : impactPage ? "Saved assessments" : "Saved reports"
  const taskCount = !relationships ? 0 : legacyWeeklyRelationships
    ? reportTestCount(definition.metrics, definition.pair_directions, definition.lag, definition.excluded_pairs)
    : pairCount * definition.lag.maximum
  const showPairDirections = legacyWeeklyRelationships && definition.pair_directions.length > 0
  const previewIssue = periodIssue || (weekly && !weeklySettings ? "Weekly settings are not available yet." : "")
    || impactSetupIssue(definition, datasets) || reportSetupIssue(definition, weekly, taskCount)
  const previewDisabled = joinedSelection || Boolean(previewIssue) || definition.metrics.length > 25 || !impactReady(definition.impact, definition.metrics) || Boolean(definition.impact && !canEditDecisions) || busy
  const weeklySendIssue = weekly && !weeklyDirty ? weeklyDeliveryIssue(report, weeklySettings?.window) : ""
  const uncertainDelivery = analysisJob?.kind === "weekly_owner_send" && analysisJob.status === "failed" && !analysisJob.retry_safe
  const deliveryNotStarted = analysisJob?.kind === "weekly_owner_send" && analysisJob.status === "failed" && analysisJob.retry_safe === true
  const weeklyPreviewReady = Boolean(weekly && report?.analysis_job_id && report.analysis_job_id === analysisJob?.job_id && analysisJob.kind === "weekly_preview" && analysisJob.status === "succeeded" && analysisJob.definition)
  const weeklySendReady = Boolean(report?.weekly_current && report.analysis_job_id && !weeklyDirty && weeklySettings?.definition
    && report.window.start === weeklySettings.window.start && report.window.end === weeklySettings.window.end)
  const previewButton = <button type="submit" className={`${primaryButton} w-full`} disabled={previewDisabled} aria-describedby={!definition.impact && previewIssue ? "report-preview-issue" : undefined}>{busy ? <LoaderCircle size={16} className="animate-spin" /> : <Play size={16} />}{t(weekly ? "Preview report" : definition.impact ? busy ? "Analyzing business impact..." : "Analyze business impact" : "Preview analysis")}</button>

  useEffect(() => {
    if (!message) return
    const timer = window.setTimeout(() => setMessage(current => current === message ? "" : current), 5000)
    return () => window.clearTimeout(timer)
  }, [message])

  useEffect(() => {
    if (!reviewDecisionId) return
    const controller = new AbortController()
    void correlationRequest<DecisionReviewContext>(userId, `/business-reports/review-decisions/${reviewDecisionId}`, { signal: controller.signal }, workspaceId)
      .then(context => { if (!controller.signal.aborted) setImpactContext({ key: impactContextKey, value: context, error: false }) })
      .catch(() => { if (!controller.signal.aborted) setImpactContext({ key: impactContextKey, value: null, error: true }) })
    return () => controller.abort()
  }, [reviewDecisionId, userId, workspaceId, impactContextKey])

  useEffect(() => {
    if (addDatasetsManually) return
    const controller = new AbortController()
    const request = <T,>(path: string, init: RequestInit) => correlationRequest<T>(userId, `/business-reports${path}`, init, workspaceId)
    void loadReportCatalogPage(request, catalogOffset, controller.signal, page => {
      setDatasets(current => mergeCatalog(current, page.datasets)); setNextOffset(page.next_offset)
    }, dataset => setDatasets(current => mergeCatalog(current, [dataset])), { scope: "multi" })
      .catch(() => { if (!controller.signal.aborted) setCatalogError(true) })
      .finally(() => { if (!controller.signal.aborted) setCatalogBusy(false) })
    return () => controller.abort()
  }, [userId, workspaceId, catalogOffset, catalogReload, addDatasetsManually])

  useEffect(() => {
    const controller = new AbortController()
    void correlationRequest<SavedReport[]>(userId, `/business-reports?${reportHistoryQuery(weekly, impactPage)}`, { signal: controller.signal }, workspaceId)
      .then(history => { if (!controller.signal.aborted) setSaved(current => [...new Map([...history, ...current].filter(item => !deletedReports.current.has(item.report_id)).map(item => [item.report_id, item])).values()]) })
      .catch(() => { if (!controller.signal.aborted) setHistoryError(true) })
    return () => controller.abort()
  }, [userId, workspaceId, historyReload, weekly, impactPage])

  useEffect(() => {
    let current = true
    const controller = new AbortController()
    routeController.current = controller
    async function addSelectedDatasets(value: ReportDefinition) {
      try {
        const hydrated = await hydrateCatalog(userId, workspaceId, [], value, controller.signal)
        if (current) setDatasets(existing => mergeCatalog(existing, hydrated))
      } catch { if (current) setCatalogError(true) }
    }
    async function load() {
      try {
        const params = new URLSearchParams(window.location.search)
        if (!impactPage && params.has("decision")) {
          router.replace(`/business-analysis/impact?decision=${encodeURIComponent(params.get("decision")!)}`)
          return
        }
        if (!weekly && params.has("weekly")) {
          router.replace(`/weekly-reports?${params}`)
          return
        }
        if (impactPage && !params.has("report") && !params.has("job") && !params.has("decision") && (params.has("run") || params.has("dataset"))) {
          router.replace(`/business-analysis?${params}`)
          return
        }
        let weeklyContext: WeeklySettings | null = null
        if (weekly) {
          weeklyContext = await correlationRequest<WeeklySettings>(userId, "/business-reports/weekly-settings", { signal: controller.signal }, workspaceId)
          if (!current) return
          setWeeklySettings(weeklyContext)
          setReport(weeklyContext.current_report || null)
          const selected = weeklyDefinition(weeklyContext.definition || {}, weeklyContext.history_window)
          setDefinition(selected)
          if (weeklyContext.definition) void addSelectedDatasets(selected)
        }
        if (!weekly && !impactPage && !params.get("report") && !params.get("weekly")) {
          if (!draftName.current) draftName.current = reportDraftName()
          setDefinition(current => ({ ...current, name: current.name || draftName.current }))
        }
        if (params.get("job")) {
          setBusy(true)
          setLoading(false)
          try {
            let restored = false
            let ownerDelivery = false
            const value = await waitForAnalysis<BusinessReport | { cross_dataset_report: BusinessReport } | WeeklyReportDeliveryResult>(
              (path, init) => correlationRequest(userId, `/business-reports${path}`, init, workspaceId),
              params.get("job")!, { signal: controller.signal, onUpdate: job => { if (current) {
                const destination = reportPagePath(job.kind !== "report", Boolean(job.definition?.impact))
                if (destination !== pagePath) {
                  controller.abort()
                  router.replace(`${destination}?job=${encodeURIComponent(job.job_id)}`)
                  return
                }
                setAnalysisJob({ ...job, result: null })
                ownerDelivery = job.kind === "weekly_owner_send"
                if (job.definition && !restored) {
                  restored = true
                  setDefinition(weekly ? weeklyDefinition(job.definition, weeklyContext?.history_window) : restoreReportDraft(job.definition))
                  if (weekly) setWeeklyDirty(!job.weekly_settings_saved)
                  void addSelectedDatasets(job.definition)
                }
              } } },
            )
            if (!current) return
            controller.signal.throwIfAborted()
            if ("delivered_count" in value) {
              setMessage(ownerDelivery ? "Weekly report sent to the workspace owner. Scheduled delivery settings are unchanged." : "Weekly report sent.")
              window.history.replaceState(null, "", window.location.pathname)
            } else {
              const result = "cross_dataset_report" in value ? value.cross_dataset_report : value
              setReport(result); if (!weekly) setDefinition(restoreReportDraft(result.definition)); setView("report")
              void addSelectedDatasets(result.definition)
            }
          } catch (value) {
            if (current && !controller.signal.aborted && value instanceof AnalysisUnavailableError) {
              setAnalysisJob(null); setReport(null); setView("explore")
              window.history.replaceState(null, "", window.location.pathname)
            }
            throw value
          } finally { if (current) setBusy(false) }
        } else if (params.get("report")) {
          const result = await correlationRequest<BusinessReport>(userId, `/business-reports/${encodeURIComponent(params.get("report")!)}`, { signal: controller.signal }, workspaceId)
          if (!current) return
          const destination = reportPagePath(Boolean(result.weekly_report), Boolean(result.definition.impact))
          if (destination !== pagePath) {
            router.replace(`${destination}?report=${encodeURIComponent(result.report_id!)}`)
            return
          }
          setReport(result); if (!weekly) setDefinition(restoreReportDraft(result.definition)); setView("report")
          if (!weekly) void addSelectedDatasets(result.definition)
        } else if (weekly && canManage && params.get("copy")) {
          const source = await correlationRequest<BusinessReport>(userId, `/business-reports/${encodeURIComponent(params.get("copy")!)}`, { signal: controller.signal }, workspaceId)
          if (!current) return
          const currentWeekly = weeklyDefinition(weeklyContext?.definition || {}, weeklyContext?.history_window)
          // Older assessment links may still copy metric selections, but must not
          // import the decision assessment or present it as Performance Insights.
          const copied = source.definition.impact
            ? weeklyDefinition({ ...source.definition, impact: null, name: currentWeekly.name,
              weekly_tools: currentWeekly.weekly_tools, weekly_targets: currentWeekly.weekly_targets,
              reporting_timezone: currentWeekly.reporting_timezone }, weeklyContext?.history_window)
            : importWeeklyPerformanceReport(currentWeekly, source, weeklyContext?.history_window)
          setDefinition(copied); setWeeklyDirty(true)
          void addSelectedDatasets(copied)
          setMessage("Metric selection imported. Weekly dates and lag settings apply. Review weekly targets, then preview before saving.")
        } else if (params.get("weekly")) {
          const request = <T,>(path: string, init: RequestInit = {}) => correlationRequest<T>(userId, `/business-reports${path}`, { ...init, signal: controller.signal }, workspaceId)
          const selected = weeklyContext?.definition
          const editable = canManage && selected && (!selected.impact || selected.impact.decision_id)
          const job = await request<AnalysisJob>(editable ? "/weekly-preview-jobs" : "/weekly-jobs?include_ai_analysis=true", {
            method: "POST", ...(editable ? { body: JSON.stringify(weeklyPreviewDefinition(selected, weeklyContext?.history_window)) } : {}),
          })
          if (!current) return
          setAnalysisJob(job); setBusy(true); setLoading(false)
          window.history.replaceState(null, "", `${window.location.pathname}?job=${encodeURIComponent(job.job_id)}`)
          const result = await waitForAnalysis<BusinessReport>(request, job.job_id, { signal: controller.signal, onUpdate: value => { if (current) setAnalysisJob(value) } })
          if (!current) return
          setReport(result); setView("report")
          void addSelectedDatasets(result.definition)
        } else if (params.get("decision")) {
          const identity = Number(params.get("decision"))
          if (!Number.isSafeInteger(identity) || identity < 1) throw new Error("Choose a valid existing decision.")
          const chosen = await loadDecisionDefinition(userId, workspaceId,
            editableDefinition({ scope: "multi", name: draftName.current }), identity, controller.signal)
          if (!current) return
          const selected = chosen.definition
          setDefinition(selected); setDatasets(existing => mergeCatalog(existing, chosen.datasets))
          void addSelectedDatasets(selected)
        } else if (!weekly && params.get("run")) {
          const result = await correlationRequest<ReportDefinition>(userId, `/business-reports/from-run/${encodeURIComponent(params.get("run")!)}`, { signal: controller.signal }, workspaceId)
          if (!current) return
          if (pagePath !== "/business-analysis") {
            router.replace(`/business-analysis?${params}`)
            return
          }
          setDefinition(editableDefinition({ ...result, name: draftName.current }))
          void addSelectedDatasets(result)
        } else if (!weekly && params.get("dataset")) {
          const identity = Number(params.get("dataset"))
          if (Number.isSafeInteger(identity) && identity > 0) {
            const selectedDataset = await correlationRequest<{ datasets: CatalogDataset[] }>(userId, `/business-reports/catalog?dataset_id=${identity}&scope=multi`, { signal: controller.signal }, workspaceId)
            if (!current) return
            if (selectedDataset.datasets.length) setAddedDatasetIds([identity])
            setDatasets(existing => mergeCatalog(existing, selectedDataset.datasets))
            const dataset = selectedDataset.datasets[0]
            const metric = dataset?.metrics.find(item => item.metric_key === params.get("metric")) || dataset?.metrics[0]
            const dateColumn = dataset && reportDateColumn(dataset, [], {})
            if (metric && dateColumn) {
              setDefinition(current => editableDefinition({ ...current, metrics: [{ dataset_id: identity, metric_key: metric.metric_key, date_column: dateColumn, aggregation: metric.aggregation }], date_range: dataset.availability[dateColumn] }))
            }
          }
        }
      } catch (value) { if (current && !controller.signal.aborted) setError(errorMessage(value)) }
      finally { if (current) { setLoading(false); setBusy(false) } }
      try {
        const organization = await getMyOrganization(userId)
        const workspaces = await getOrganizationWorkspaces(userId)
        if (current) setBrand(getWorkspaceBrand(workspaceId || userId, userId, organization, workspaces, undefined))
      } catch { /* Optional branding must not prevent analysis. */ }
    }
    void load()
    return () => { current = false; controller.abort() }
  }, [userId, workspaceId, weekly, impactPage, pagePath, router, canManage])

  function refreshCatalog() {
    if (catalogBusy || catalogRetry.current) return
    setCatalogBusy(true); setCatalogError(false)
    setCatalogOffset(0); setCatalogReload(value => value + 1)
  }

  function addReportDataset(dataset: CatalogDataset) {
    const signal = routeController.current?.signal
    if (!signal || signal.aborted || busy || weekly && !canManage || reportDatasetIds.has(dataset.dataset_id) || isJoinedReportDataset(dataset)) return
    const cached = datasets.find(item => item.dataset_id === dataset.dataset_id)
    setAddedDatasetIds(current => [...current, dataset.dataset_id])
    if (cached && !cached.error_code) return
    setDatasets(current => mergeCatalog(current.filter(item => item.dataset_id !== dataset.dataset_id), [{ ...dataset, catalog_status: "pending" }]))
    void loadReportCatalogDataset(request, dataset, signal, "multi")
      .then(resolved => { if (!signal.aborted) setDatasets(current => mergeCatalog(current, [resolved])) })
      .catch(() => { /* Navigation cancels this request. */ })
  }

  function removeReportDataset(identity: number) {
    if (busy || weekly && !canManage) return
    setAddedDatasetIds(current => current.filter(id => id !== identity))
    setDateColumns(current => Object.fromEntries(Object.entries(current).filter(([id]) => Number(id) !== identity)))
    if (!definition.metrics.some(metric => metric.dataset_id === identity) && !definition.dimension_filters?.some(filter => filter.dataset_id === identity)) return
    edit({
      metrics: definition.metrics.filter(metric => metric.dataset_id !== identity),
      dimension_filters: definition.dimension_filters?.filter(filter => filter.dataset_id !== identity),
    })
  }

  function startNewReport() {
    if (weekly || impactPage || busy || analysisSubmission.current || managementAction.current || openingDraft.current) return
    const defaults = editableDefinition({ include_relationships: includeRelationships, name: draftName.current })
    const unsaved = !report?.report_id && (Boolean(report) || reportDatasetIds.size > 0 || JSON.stringify(draftDefinition) !== JSON.stringify(defaults))
    if (unsaved && !window.confirm(t("Start a new report? Unsaved changes will be discarded."))) return

    draftName.current = reportDraftName(pagePath)
    setDefinition({ ...defaults, name: draftName.current })
    setAddedDatasetIds([]); setDateColumns({})
    setReport(null); setAnalysisJob(null); setComposingReport(null)
    setSharingContext(""); setReportSharing(null)
    setError(""); setMessage(""); setView("explore")
    setCatalogError(false)
    requestAnimationFrame(() => reportNameInput.current?.focus())
  }

  async function retryDataset(dataset: CatalogDataset) {
    const signal = routeController.current?.signal
    if (!signal || signal.aborted || catalogBusy || catalogRetry.current) return
    catalogRetry.current = true
    setRetryingDataset(dataset.dataset_id)
    try {
      const resolved = await loadReportCatalogDataset(request, dataset, signal, definition.scope)
      if (!signal.aborted) setDatasets(current => mergeCatalog(current, [resolved]))
    } catch { /* Navigation cancels the source retry without changing the new workspace. */ }
    finally {
      catalogRetry.current = false
      if (!signal.aborted) setRetryingDataset(null)
    }
  }

  function edit(patch: Partial<ReportDefinition>) {
    if (weekly && !canManage) return
    if (weekly) setWeeklyDirty(true)
    const analysisChanged = ["metrics", "dimension_filters", "date_range", "grain", "method", "filters", "lag", "relationship_roles", "pair_directions", "excluded_pairs", "seasonal_business", "include_anomalies", "include_relationships", "impact"].some(key => key in patch)
    const nextName = !weekly && report?.report_id && !("name" in patch) && isDefaultReportName(definition.name) ? defaultReportName() : null
    setDefinition(current => {
      const next = { ...current, ...(nextName ? { name: nextName } : {}), ...patch, ...(analysisChanged ? { included_findings: null } : {}) }
      if (next.metric_targets?.length) next.metric_targets = selectedMetricTargets(next, "metric_targets")
      if (next.weekly_targets?.length) next.weekly_targets = selectedMetricTargets(next, "weekly_targets")
      if (next.relationship_roles) {
        next.relationship_roles = retainRelationshipRoles(next.relationship_roles, next.metrics)
        if (weekly) next.include_relationships = Boolean(next.relationship_roles.outcome && next.relationship_roles.inputs.length)
      }
      const legacyPairs = weekly && next.scope === "multi" && next.include_relationships !== false && !next.relationship_roles
      return { ...next,
        impact: retainedImpactStudy(next.impact, next.metrics, "metrics" in patch || "dimension_filters" in patch),
        pair_directions: legacyPairs ? reportPairDirections(next.metrics, next.pair_directions) : [],
        excluded_pairs: legacyPairs ? reportExcludedPairs(next.metrics, next.excluded_pairs) : [] }
    })
    setReport(null); setError(""); setMessage("")
    setAnalysisJob(null)
    if (weekly || new URLSearchParams(window.location.search).has("job")) window.history.replaceState(null, "", window.location.pathname)
  }

  function editImpact(patch: Partial<ImpactStudy>) {
    if (definition.impact) edit({ impact: { ...definition.impact, ...patch, ...("change_date" in patch || "timing_finding_id" in patch ? { comparison_unaffected: false } : {}) } })
  }

  async function chooseReviewDecision(identity: number) {
    if (weekly || !canEditDecisions || busy || managementAction.current) return
    managementAction.current = true
    try {
      await execute(async () => {
        const chosen = await loadDecisionDefinition(userId, workspaceId, definition, identity, routeController.current?.signal)
        const selected = chosen.definition
        setDatasets(existing => mergeCatalog(existing, chosen.datasets))
        edit(selected)
        window.history.replaceState(null, "", `${pagePath}?decision=${identity}`)
        const signal = routeController.current?.signal
        if (signal) void hydrateCatalog(userId, workspaceId, chosen.datasets, selected, signal)
          .then(hydrated => { if (!signal.aborted) setDatasets(existing => mergeCatalog(existing, hydrated)) })
          .catch(() => { if (!signal.aborted) setCatalogError(true) })
      })
    } finally { managementAction.current = false }
  }

  function toggleMetric(dataset: CatalogDataset, key: string) {
    const metric = dataset.metrics.find(item => item.metric_key === key)
    if (!metric) return
    const existing = definition.metrics.find(item => item.dataset_id === dataset.dataset_id && item.metric_key === key)
    if (existing && definition.impact?.decision_id && definition.impact.outcome?.dataset_id === dataset.dataset_id && definition.impact.outcome.metric_key === key) return
    const dateColumn = reportDateColumn(dataset, definition.metrics, dateColumns)
    const metrics = existing ? definition.metrics.filter(item => item !== existing) : [...definition.metrics, {
      dataset_id: dataset.dataset_id, metric_key: key, date_column: dateColumn, aggregation: metric.aggregation,
    }]
    const availability = dataset.availability[dateColumn]
    let range = definition.date_range
    if (!range.end && availability) {
      const start = new Date(`${availability.end}T00:00:00Z`)
      start.setUTCDate(start.getUTCDate() - 29)
      range = { start: definition.impact ? availability.start : availability.start > start.toISOString().slice(0, 10) ? availability.start : start.toISOString().slice(0, 10), end: availability.end }
    }
    edit({ metrics, date_range: range })
  }

  async function execute(action: () => Promise<void>) {
    setBusy(true); setError(""); setMessage("")
    try { await action() } catch (value) {
      if (errorMessage(value) === "Analysis cancelled") setMessage("Analysis cancelled.")
      else if (!routeController.current?.signal.aborted) setError(errorMessage(value))
    } finally { setBusy(false) }
  }

  async function importPerformance(id: string) {
    if (!canManage || busy || managementAction.current) return
    if (!id) {
      edit({ ...weeklyDefinition({ name: definition.name, business_question: definition.business_question,
        reporting_timezone: definition.reporting_timezone, weekly_tools: definition.weekly_tools }, weeklySettings?.history_window),
        compareMetrics: true, weekly_performance_report_id: undefined, weekly_targets: [], relationship_roles: undefined })
      setAddedDatasetIds([]); setDateColumns({})
      return
    }
    const signal = routeController.current?.signal
    if (!signal || signal.aborted) return
    managementAction.current = true
    try {
      await execute(async () => {
        const source = await request<BusinessReport>(`/${encodeURIComponent(id)}`, { signal })
        const copied = importWeeklyPerformanceReport(definition, source, weeklySettings?.history_window)
        const hydrated = await hydrateCatalog(userId, workspaceId, datasets, copied, signal)
        signal.throwIfAborted()
        edit({ ...copied, relationship_roles: copied.relationship_roles, weekly_targets: copied.weekly_targets, forecast_outcome: undefined })
        setDatasets(existing => mergeCatalog(existing, hydrated))
        setAddedDatasetIds([]); setDateColumns({})
        setMessage("Performance Insights imported. Weekly dates and lag settings apply. Review weekly targets, then preview before saving.")
      })
    } finally { managementAction.current = false }
  }

  async function calculate(override?: ReportDefinition) {
    if (analysisSubmission.current || previewDisabled) return
    analysisSubmission.current = true
    const signal = routeController.current?.signal
    const previousUrl = window.location.pathname + window.location.search + window.location.hash
    const previousJob = analysisJob
    let completed = false
    try { await execute(async () => {
      const selected = override || definition
      const settings = weekly ? weeklyPreviewDefinition(selected, weeklySettings?.history_window) : reportPreviewDefinition(selected)
      const { weekly_targets, metric_targets, relationship_roles, ...reportSettings } = settings
      const assigned = retainRelationshipRoles(relationship_roles, settings.metrics)
      const correlate = settings.scope === "multi" && !settings.impact && (weekly ? settings.include_relationships !== false : Boolean(assigned.outcome && assigned.inputs.length))
      const roleSettings = weekly ? { relationship_roles } : settings.impact ? {} : correlate
        ? { include_relationships: true, relationship_roles: assigned, lag: { ...settings.lag, enabled: true, minimum: 1, direction: "a_leads_b" as const }, excluded_pairs: [] }
        : { include_relationships: false, lag: { enabled: false, minimum: 0, maximum: 0, direction: "a_leads_b" as const },
          filters: editableDefinition({}).filters, excluded_pairs: [], source_run_id: null }
      const targetSettings = weekly ? { weekly_targets } : !settings.impact && metric_targets?.length ? { metric_targets } : {}
      const payload = { ...reportSettings, ...roleSettings, ...targetSettings, business_question: selected.business_question.trim() || defaultReportQuestion(settings, weekly), dimension_filters: selectedReportDimensionFilters(settings), included_findings: null,
        pair_directions: weekly && correlate && !relationship_roles ? reportPairDirections(settings.metrics, settings.pair_directions) : [] }
      if (!weekly && payload.impact?.decision_id) {
        const context = await request<DecisionReviewContext>(`/review-decisions/${payload.impact.decision_id}`, { signal })
        Object.assign(payload, automaticImpactDefinition(payload, context, datasets), decisionReviewDetails(context.decision))
        const issue = impactSetupIssue(payload, datasets)
        if (issue) throw new Error(issue)
      }
      signal?.throwIfAborted()
      const job = await request<AnalysisJob>(weekly ? canManage ? "/weekly-preview-jobs" : "/weekly-jobs?include_ai_analysis=true" : "/jobs", { method: "POST", signal, headers: { "Idempotency-Key": crypto.randomUUID() }, ...(!weekly || canManage ? { body: JSON.stringify(payload) } : {}) })
      signal?.throwIfAborted()
      setAnalysisJob(job)
      window.history.replaceState(null, "", `${window.location.pathname}?job=${encodeURIComponent(job.job_id)}`)
      const result = await waitForAnalysis<BusinessReport>(request, job.job_id, { signal, onUpdate: setAnalysisJob })
      signal?.throwIfAborted()
      if (!weekly && result.definition.scope !== "single") {
        const restored = restoreReportDraft(result.definition)
        // The snapshot records what ran; the builder also keeps any partial role selections.
        setDefinition(!settings.impact && !correlate ? { ...restored, relationship_roles: selected.relationship_roles,
          include_relationships: selected.include_relationships, lag: selected.lag, filters: selected.filters, business_question: selected.business_question } : restored)
      }
      else if (weekly && override) { setDefinition(weeklyDefinition(payload)); setWeeklyDirty(true) }
      setReport(result)
      setView("report")
      completed = true
    }) } finally {
      if (override && !completed && !signal?.aborted) {
        setAnalysisJob(previousJob)
        window.history.replaceState(null, "", previousUrl)
      }
      analysisSubmission.current = false
    }
  }

  async function saveSnapshot() {
    if (report?.report_id) return report
    if (weekly && report?.weekly_current) return request<BusinessReport>(`/weekly-current/evidence?preview_job_id=${encodeURIComponent(report.analysis_job_id!)}`, { method: "POST" })
    if (!report?.analysis_job_id) throw new Error("Generate a report preview before saving.")
    const result = await request<BusinessReport>(`/jobs/${encodeURIComponent(report.analysis_job_id)}/save`, { method: "POST", body: JSON.stringify({ name: report.name }) })
    setReport(result)
    setSaved(current => [{ report_id: result.report_id!, name: result.name, created_at: result.generated_at }, ...current.filter(item => item.report_id !== result.report_id)])
    window.history.replaceState(null, "", `${pagePath}?report=${result.report_id}`)
    return result
  }

  async function renameReport(name: string) {
    if (!report || !canSave || busy || managementAction.current) return
    if (!report.report_id && !report.weekly_current) {
      setReport({ ...report, name, definition: { ...report.definition, name } })
      setDefinition(current => ({ ...current, name }))
      return
    }
    managementAction.current = true
    setBusy(true)
    const signal = routeController.current?.signal
    try {
      const init = { method: "PATCH", signal, body: JSON.stringify({ name }) }
      if (report.weekly_current) {
        const result = await request<{ report: BusinessReport; settings: WeeklySettings }>(
          `/weekly-current/name?preview_job_id=${encodeURIComponent(report.analysis_job_id!)}`, init)
        signal?.throwIfAborted()
        setReport(result.report); setWeeklySettings(result.settings)
        setDefinition(weeklyDefinition(result.settings.definition || {}, result.settings.history_window))
      } else {
        const result = await request<BusinessReport>(`/${encodeURIComponent(report.report_id!)}/name`, init)
        signal?.throwIfAborted()
        setReport(result)
        setSaved(items => items.map(item => item.report_id === result.report_id ? { ...item, name: result.name } : item))
        if (!weekly) setDefinition(current => ({ ...current, name: result.name }))
      }
    } finally { managementAction.current = false; setBusy(false) }
  }

  async function openDecisionDraft(decisionId?: number, findingId?: string) {
    if (!canEditDecisions || !canSave || busy || openingDraft.current) return
    openingDraft.current = true
    try {
      await execute(async () => {
        const linkedReportId = decisionId === undefined ? null : report?.decision_drafts?.find(item => item.id === decisionId)?.report_id
        const snapshot = linkedReportId ? { report_id: linkedReportId } : await saveSnapshot()
        if (decisionId === undefined) {
          if (!weekly) {
            setComposingReport(snapshot.report_id!)
            return
          }
          const query = new URLSearchParams({ report: snapshot.report_id!, returnTo: `${pagePath}?report=${snapshot.report_id}` })
          if (findingId) query.set("finding", findingId)
          router.push(`/decisions/new?${query}`)
          return
        }
        const result = await request<{ decision_id: number }>(`/${snapshot.report_id}/decision-drafts/${decisionId}/evidence`, { method: "POST" })
        router.push(`/decisions/${result.decision_id}`)
      })
    } finally { openingDraft.current = false }
  }

  async function saveWeeklyReport() {
    if (!weeklyPreviewReady || !report?.analysis_job_id || !canManage || !canSave || busy || analysisJob?.weekly_settings_saved || managementAction.current) return
    managementAction.current = true
    try {
      await execute(async () => {
        const result = await request<{ report: BusinessReport; settings: WeeklySettings }>(`/jobs/${encodeURIComponent(report.analysis_job_id!)}/save-weekly`, {
          method: "POST", signal: routeController.current?.signal, body: JSON.stringify({ name: report.name }),
        })
        setReport(result.report); setWeeklySettings(result.settings); setWeeklyDirty(false)
        setDefinition(weeklyDefinition(result.settings.definition || {}, result.settings.history_window))
        setAnalysisJob(current => current ? { ...current, weekly_settings_saved: true } : current)
        weeklySendRequest.current = null
        window.history.replaceState(null, "", pagePath)
        setMessage(`${result.report.decision_review_id ? "Weekly report updated and assessment attached to the decision." : "Weekly report updated."} ${result.settings.enabled ? "The workspace owner will receive weekly emails when the report has sufficient data." : "Automatic delivery remains paused."}`)
      })
    } finally { managementAction.current = false }
  }

  async function sendWeeklyNow() {
    if (!weekly || !canManage || busy || !weeklySendReady || previewDisabled || weeklySendIssue || uncertainDelivery || managementAction.current) return
    managementAction.current = true
    try {
      await execute(async () => {
        if (weeklyPreviewReady) weeklyPreviewBeforeSend.current = analysisJob
        weeklySendRequest.current ||= crypto.randomUUID()
        const signal = routeController.current?.signal
        const returnUrl = pagePath
        const job = await request<AnalysisJob<WeeklyReportDeliveryResult>>(`/weekly-owner-jobs?include_ai_analysis=true&preview_job_id=${encodeURIComponent(report!.analysis_job_id!)}`, {
          method: "POST", signal, headers: { "Idempotency-Key": weeklySendRequest.current },
        })
        signal?.throwIfAborted()
        setAnalysisJob({ ...job, result: null })
        window.history.replaceState(null, "", `${pagePath}?job=${encodeURIComponent(job.job_id)}`)
        try {
          await waitForAnalysis<WeeklyReportDeliveryResult>(request, job.job_id, {
            signal, onUpdate: value => setAnalysisJob({ ...value, result: null }),
          })
        } catch (value) {
          if (value instanceof AnalysisFailedError && value.retrySafe) weeklySendRequest.current = null
          throw value
        }
        signal?.throwIfAborted()
        weeklySendRequest.current = null
        setAnalysisJob(weeklyPreviewBeforeSend.current?.job_id === report!.analysis_job_id ? weeklyPreviewBeforeSend.current : null)
        window.history.replaceState(null, "", returnUrl)
        setHistoryReload(value => value + 1)
        setMessage("Weekly report sent to the workspace owner. Scheduled delivery settings are unchanged.")
      })
    } finally { managementAction.current = false }
  }

  async function deleteSavedReport() {
    const identity = report?.report_id
    if (!identity || !canManage || busy || managementAction.current) return
    if (!window.confirm(`${t(impactPage ? "Delete saved assessment" : "Delete saved report")}: "${report.name}"?\n${t("Linked decisions, datasets and independent weekly settings will be kept.")}`)) return
    managementAction.current = true
    try {
      await execute(async () => {
        const result = await request<{ weekly_template_removed: boolean }>(`/${encodeURIComponent(identity)}`, { method: "DELETE" })
        deletedReports.current.add(identity)
        setSaved(current => current.filter(item => item.report_id !== identity))
        setReport(null); setAnalysisJob(null); setView("explore")
        window.history.replaceState(null, "", pagePath)
        setMessage(result.weekly_template_removed ? "Saved report deleted and weekly delivery paused. Linked decisions and datasets were kept." : impactPage ? "Saved assessment deleted. Linked decisions and datasets were kept." : "Saved report deleted. Linked decisions and datasets were kept.")
      })
    } finally { managementAction.current = false }
  }

  async function removeWeeklySettings() {
    if (!weekly || !canManage || busy || managementAction.current) return
    if (!window.confirm(t("Remove weekly settings and pause delivery? Saved snapshots and linked decisions will be kept."))) return
    managementAction.current = true
    try {
      await execute(async () => {
        const result = await request<WeeklySettings>("/weekly-settings", { method: "DELETE" })
        setWeeklySettings(result); setWeeklyDirty(false)
        setDefinition(weeklyDefinition({}, result.history_window))
        setAddedDatasetIds([]); setDateColumns({})
        setReport(null); setAnalysisJob(null); setView("explore")
        window.history.replaceState(null, "", pagePath)
        setMessage("Weekly settings removed and delivery paused. Saved snapshots and linked decisions were kept.")
      })
    } finally { managementAction.current = false }
  }

  const reportDetails = <div className="grid min-w-0 gap-4 md:grid-cols-2">
    <div className="min-w-0"><label htmlFor="report-name" className="block text-xs font-medium text-gray-700">Report name</label><input ref={reportNameInput} id="report-name" aria-describedby="report-name-hint" className={input} required maxLength={120} value={definition.name} onChange={event => edit({ name: event.target.value })} /><p id="report-name-hint" className="mt-1 text-xs text-gray-500">{t("Edit this report name to suit your analysis.")}</p></div>
    <label className="block text-xs font-medium text-gray-700">Business question (optional)<input className={input} maxLength={1000} placeholder={defaultReportQuestion(definition, weekly)} value={definition.business_question} onChange={event => edit({ business_question: event.target.value })} /></label>
  </div>
  const relationshipSettings = showRelationshipSettings && <section aria-label="Relationship analysis" className="border-y border-gray-100 py-3"><h3 className="text-sm font-medium">{t("Relationship analysis")}</h3>
    {legacyWeeklyRelationships && <label className="mt-3 flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={relationships} onChange={event => edit({ include_relationships: event.target.checked, source_run_id: null, lag: { ...definition.lag, enabled: event.target.checked } })} />{t("Enable correlation analysis")}</label>}
    {relationships && <div className={legacyWeeklyRelationships ? "mt-3 space-y-3" : "mt-3 grid items-start gap-3 @min-[36rem]:grid-cols-2"}>
    <label className="block text-xs text-gray-600">Correlation method<select className={input} value={definition.method} onChange={event => edit({ method: event.target.value as ReportDefinition["method"] })}><option value="spearman">Spearman (rank-based)</option><option value="pearson">Pearson (straight-line)</option></select></label>
    <label className="block text-xs text-gray-600">{t("Minimum historical observations")}<input className={input} type="number" min={MINIMUM_RELATIONSHIP_OBSERVATIONS} max={MAXIMUM_RELATIONSHIP_OBSERVATIONS} required value={definition.filters.minimum_observations} onChange={event => edit({ filters: { ...definition.filters, minimum_observations: Number(event.target.value) } })} /></label>
    <section aria-label={t("Delay to check")} className="space-y-3"><h4 className="text-sm font-medium">{t("Delay to check")}</h4><p className="text-xs leading-5 text-gray-600">{t(legacyWeeklyRelationships ? "Lead means changes first. Lag is the time before the other metric changes. Maximum delay sets how far apart to compare the changes, not how long a result is guaranteed to take." : "Each input is compared with the outcome one or more periods later, up to the maximum delay. Timing does not prove cause and effect.")}</p><label className="block text-xs text-gray-600">Maximum delay ({weekly ? "weeks" : { daily: "days", weekly: "weeks", monthly: "months", quarterly: "quarters" }[definition.grain]})<input className={input} type="number" min={legacyWeeklyRelationships ? definition.lag.minimum : 1} max={RELATIONSHIP_DEFAULTS.maximumLag} required value={definition.lag.maximum} onChange={event => edit({ lag: { ...definition.lag, maximum: Number(event.target.value) } })} /></label></section>
    {showPairDirections && <ReportPairDirections sectionRef={pairDirectionsRef} pairs={definition.pair_directions} excludedPairs={definition.excluded_pairs} datasets={datasets}
      onChange={(pair, direction) => edit({ pair_directions: definition.pair_directions.map(item => reportPairKey(item) === reportPairKey(pair) ? { ...item, direction } : item) })}
      onRemove={pair => edit({ excluded_pairs: [...definition.excluded_pairs, pair] })}
      onRestore={pair => edit({ excluded_pairs: definition.excluded_pairs.filter(item => unorderedReportPairKey(item) !== unorderedReportPairKey(pair)) })} />}
  </div>}</section>
  const catalogFooter = nextOffset !== null && <button type="button" className={button} disabled={busy || catalogBusy || retryingDataset !== null} onClick={() => { setCatalogBusy(true); setCatalogError(false); setCatalogOffset(nextOffset) }}>Load more datasets</button>
  const metricSetup = compareMetrics && <>
    <div data-compare-setup={weekly ? undefined : ""} className={importedPerformance ? "min-w-0" : "grid min-w-0 items-start gap-6 border-y border-gray-200 py-5 @min-[36rem]:grid-cols-[minmax(0,1fr)_clamp(17rem,33%,20rem)]"}>
      <ReportMetricPicker targetsOnly={importedPerformance} userId={userId} workspaceId={workspaceId} selectionDisabled={busy} dimensionFilters={definition.dimension_filters}
        onDimensionFilterChange={(identity, filter) => edit({ dimension_filters: [
        ...(definition.dimension_filters || []).filter(item => item.dataset_id !== identity), ...(filter ? [{ dataset_id: identity, ...filter }] : []),
      ] })} datasetAdder={addDatasetsManually ? <ReportDatasetAdder userId={userId} workspaceId={workspaceId} addedIds={reportDatasetIds} disabled={busy || weekly && (!canManage || !weeklySettings)} onAdd={addReportDataset} /> : undefined}
        onRemoveDataset={addDatasetsManually ? removeReportDataset : undefined} weekly={weekly} metricTargets={definition[targetKey]} onTargetChange={(metricId, target) => {
        const retained = (definition[targetKey] || []).filter(item => `${item.dataset_id}:${item.metric_key}` !== metricId)
        edit({ [targetKey]: target ? [...retained, target] : retained })
      }} datasets={reportDatasets} metrics={definition.metrics} dateColumns={dateColumns} loading={catalogBusy || restoringDatasets} error={catalogError} onRetry={addDatasetsManually ? undefined : refreshCatalog} onRetryDataset={dataset => void retryDataset(dataset)} retryingDataset={retryingDataset} onToggleMetric={(dataset, key) => {
        if (addDatasetsManually) setAddedDatasetIds(current => current.includes(dataset.dataset_id) ? current : [...current, dataset.dataset_id])
        toggleMetric(dataset, key)
      }} onDateColumnChange={(dataset, column) => {
        setDateColumns(current => ({ ...current, [dataset.dataset_id]: column }))
        edit({ metrics: definition.metrics.map(item => item.dataset_id === dataset.dataset_id ? { ...item, date_column: column } : item) })
      }} footer={catalogFooter} />
      {!importedPerformance && <section className="report-builder-section gap-4" aria-label="Analysis settings">
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <h2 className="text-base font-semibold">{weekly ? "Weekly settings" : "Analysis settings"}</h2>
          {relationships && showPairDirections && <button type="button" aria-controls="report-metric-pairs"
            className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-[var(--decisionate-brand-primary-ring)] bg-[var(--decisionate-brand-primary-soft)] px-2.5 py-1.5 text-sm font-semibold text-[var(--decisionate-brand-primary-text)] hover:underline disabled:opacity-50"
            onClick={() => {
              const section = pairDirectionsRef.current
              if (!section) return
              section.scrollIntoView({ block: "start", inline: "nearest" })
              section.focus({ preventScroll: true })
            }}><ArrowDown size={15} aria-hidden="true" />{t("Relationship direction")}</button>}
        </div>
        {!weekly && <div className="grid shrink-0 grid-cols-2 gap-3"><label className="block text-xs text-gray-600">Start<input className={input} type="date" required max={definition.date_range.end || undefined} value={definition.date_range.start} onChange={event => edit({ date_range: { ...definition.date_range, start: event.target.value } })} /></label><label className="block text-xs text-gray-600">End<input className={input} type="date" required min={definition.date_range.start || undefined} value={definition.date_range.end} onChange={event => edit({ date_range: { ...definition.date_range, end: event.target.value } })} /></label></div>}
        <div role="group" aria-label="Analysis settings" tabIndex={0} className="report-builder-scroll space-y-4 pr-2 focus-visible:outline-2 focus-visible:outline-blue-600">
          {weekly ? <div className="space-y-2 border-b border-gray-100 pb-3 text-xs text-gray-600"><p className="text-sm font-medium text-gray-950">Report week: daily detail</p><p>Earlier history: grouped weekly.</p><p>Historical window: up to 3 years before the report week.</p></div> : <label className="block text-xs text-gray-600">Group results by<select className={input} value={definition.grain} onChange={event => edit({ grain: event.target.value })}>{["daily", "weekly", "monthly", "quarterly"].map(value => <option key={value}>{value}</option>)}</select></label>}
          <section aria-label="Business context" className="space-y-3 border-b border-gray-100 pb-4">
            <h3 className="text-sm font-medium">{t("Business context")}</h3>
            <label className="flex items-start gap-2 text-sm"><input className="mt-0.5 h-4 w-4 shrink-0" type="checkbox" checked={definition.seasonal_business} onChange={event => edit({ seasonal_business: event.target.checked })} />{t("Business has seasonal activity")}</label>
          </section>
          <section aria-label="Anomaly detection" className="space-y-3">
            <h3 className="text-sm font-medium">{t("Anomaly detection")}</h3>
            <label className="flex items-start gap-2 text-sm"><input className="mt-0.5 h-4 w-4 shrink-0" type="checkbox" checked={definition.include_anomalies !== false} onChange={event => edit({ include_anomalies: event.target.checked })} />{t("Detect unusual changes")}</label>
            <p className="text-xs leading-5 text-gray-600">{t("Checks each selected metric for unusually high or low results compared with its earlier history. A flag is a reason to check, not proof of a problem.")}</p>
          </section>
          {legacyWeeklyRelationships && relationshipSettings}
        </div>
      </section>}
    </div>
    {!importedPerformance && showRelationshipMetrics && <ReportRelationshipRoles metrics={definition.metrics} datasets={datasets} roles={roles} legacyCorrelations={legacyWeeklyRelationships && relationships}
      onChange={relationship_roles => edit({ relationship_roles, source_run_id: null, ...(weekly ? {
        lag: { ...definition.lag, maximum: definition.lag.maximum || RELATIONSHIP_DEFAULTS.maximumLag },
      } : {}) })}>
      {!legacyWeeklyRelationships && relationshipSettings}
    </ReportRelationshipRoles>}
  </>
  const previewActions = <>
    <div className="space-y-1">
    {compareMetrics && <p className="shrink-0 text-sm text-gray-600">{definition.metrics.length} {t(definition.metrics.length === 1 ? "metric" : "metrics")} / {datasetCount} {t(datasetCount === 1 ? "dataset" : "datasets")}{relationships && <> / {legacyWeeklyRelationships ? `${taskCount} relationship checks` : `${pairCount} ${t(pairCount === 1 ? "input comparison" : "input comparisons")}`}</>}</p>}
    {previewIssue && <p id="report-preview-issue" role="status" className="shrink-0 text-sm text-amber-800">{t(previewIssue)}</p>}
    </div>
    {previewButton}
  </>
  if (loading) return <div className="min-w-0 w-full space-y-5"><h1 className="text-2xl font-semibold">{t(pageTitle)}</h1><p role="status" className="py-8 text-sm text-gray-600">{t(weekly ? "Loading weekly reports..." : "Loading analysis...")}</p></div>
  const composer = !weekly && canEditDecisions && canSave && report?.report_id && composingReport === report.report_id
    ? <ReportDecisionComposer key={report.report_id} report={report} userId={userId} workspaceId={workspaceId}
      onCancel={() => setComposingReport(null)} onCreated={decision => {
        const id = report.report_id
        setReport(current => current?.report_id !== id || !current ? current : { ...current, decisions: [
          { id: decision.id, report_id: id, title: decision.title, action: decision.action, is_draft: false,
            owner_user_id: decision.owner_user_id || userId, status: decision.status || "planned", review_date: decision.review_date || null,
            expected_outcome: decision.expected_outcome || null, actual_outcome: decision.actual_outcome || null,
            outcome_status: decision.outcome_status || null, baseline: decision.outcome_baseline_value ?? null,
            measured_value: decision.outcome_measured_value ?? null, change_percent: decision.outcome_delta_percent ?? null },
          ...current.decisions.filter(item => item.id !== decision.id),
        ] })
        setComposingReport(current => current === id ? null : current)
      }} /> : null
  return <div className="min-w-0 w-full space-y-5">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 pb-4 print:hidden">
      <h1 className="text-2xl font-semibold">{t(pageTitle)}</h1>
      <div role="tablist" aria-label={t(weekly ? "Weekly reports workspace" : impactPage ? "Business impact workspace" : "Analysis workspace")} className="flex w-full min-w-0 gap-1 rounded-md border border-gray-200 bg-white p-1 sm:w-auto">
        {(["explore", "report"] as const).map(mode => <button key={mode} type="button" role="tab" tabIndex={view === mode ? 0 : -1} aria-selected={view === mode} aria-controls={`report-${mode}`} id={`tab-${mode}`} onClick={() => setView(mode)} onKeyDown={event => {
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return
          event.preventDefault()
          const next = event.key === "Home" ? "explore" : event.key === "End" ? "report" : mode === "explore" ? "report" : "explore"
          setView(next); document.getElementById(`tab-${next}`)?.focus()
        }} className={`inline-flex min-h-12 min-w-0 flex-1 items-center justify-center gap-2 rounded px-3 text-sm sm:flex-none ${view === mode ? "bg-[var(--decisionate-brand-primary-soft)] font-semibold text-[var(--decisionate-brand-primary-text)]" : "text-gray-600"}`}>{mode === "explore" ? <ChartNoAxesCombined size={16} aria-hidden="true" className="shrink-0" /> : <FileText size={16} aria-hidden="true" className="shrink-0" />}<span className="min-w-0 break-words">{t(mode === "explore" ? setupLabel : previewLabel)}</span></button>)}
      </div>
    </header>
    {!weekly && <AnalysisTools active={impactPage ? "impact" : "metrics"} />}
    {error && <p role="alert" className="break-words rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {weekly && !weeklySettings && <button type="button" className={button} onClick={() => window.location.reload()}><RefreshCw size={16} />Retry weekly settings</button>}
    {message && <p role="status" className="text-sm text-green-800">{t(message)}</p>}
    {analysisJob && ["queued", "running"].includes(analysisJob.status) && <div className="flex flex-wrap items-center justify-between gap-3 border-y border-gray-200 py-3 print:hidden">
      <p role="status" className="flex items-center gap-2 text-sm"><LoaderCircle size={16} className="shrink-0 animate-spin" />{t(analysisPhaseLabel(analysisJob.phase))}</p>
      {!busy && <button type="button" className={button} onClick={() => window.location.reload()}><RefreshCw size={16} />{t("Reconnect")}</button>}
      <button type="button" className={button} disabled={["weekly_send", "weekly_owner_send"].includes(analysisJob.kind) && analysisJob.phase === "sending"} onClick={() => void request<AnalysisJob>(`/jobs/${encodeURIComponent(analysisJob.job_id)}/cancel`, { method: "POST" }).then(setAnalysisJob).catch(value => setError(errorMessage(value)))}><Square size={14} />{t("Cancel analysis")}</button>
    </div>}
    {(!weekly || saved.length > 0 || view === "report" && report) && <div className="flex flex-wrap items-end justify-between gap-3 print:hidden">
      {(!weekly || saved.length > 0) && <div className="flex w-full max-w-md items-end gap-2"><label className="block min-w-0 flex-1 text-xs text-gray-600">{t(historyLabel)}<select aria-label={t(historyLabel)} className={input} disabled={busy} value={report?.weekly_current ? "" : report?.report_id || ""} onChange={event => {
        const id = event.target.value
        if (!id) {
          if (weekly) void execute(async () => {
            const signal = routeController.current?.signal
            if (!signal) return
            const settings = await request<WeeklySettings>("/weekly-settings", { signal })
            const selected = weeklyDefinition(settings.definition || {}, settings.history_window)
            const hydrated = await hydrateCatalog(userId, workspaceId, datasets, selected, signal)
            signal.throwIfAborted()
            setWeeklySettings(settings); setReport(settings.current_report || null); setAnalysisJob(null); setWeeklyDirty(false)
            setDefinition(selected); setAddedDatasetIds([]); setDateColumns({})
            setDatasets(existing => mergeCatalog(existing, hydrated))
            setView(settings.current_report ? "report" : "explore")
            window.history.replaceState(null, "", pagePath)
          })
          else if (!impactPage) startNewReport()
          return
        }
        void execute(async () => {
          const result = await request<BusinessReport>(`/${id}`)
          const destination = reportPagePath(Boolean(result.weekly_report), Boolean(result.definition.impact))
          if (destination !== pagePath) {
            router.push(`${destination}?report=${encodeURIComponent(id)}`)
            return
          }
          setAnalysisJob(null)
          setReport(result); setView("report")
          window.history.replaceState(null, "", `${pagePath}?report=${id}`)
          if (weekly) return
          setDefinition(restoreReportDraft(result.definition)); setAddedDatasetIds([]); setDateColumns({})
          const signal = routeController.current?.signal
          if (signal) void hydrateCatalog(userId, workspaceId, datasets, result.definition, signal)
            .then(hydrated => { if (!signal.aborted) setDatasets(existing => mergeCatalog(existing, hydrated)) })
            .catch(() => { if (!signal.aborted) setCatalogError(true) })
        })
      }}><option value="">{weekly ? "Current weekly report" : impactPage ? "Unsaved assessment" : "Unsaved analysis"}</option>{saved.map(item => <option key={item.report_id} value={item.report_id}>{weekly ? `${item.history_kind === "delivery" ? "Sent" : "Previously saved"} / ${item.window?.start || item.created_at.slice(0, 10)}${item.window?.end ? ` to ${item.window.end}` : ""} / ` : ""}{item.name}{weekly ? "" : ` / ${item.created_at.slice(0, 10)}`}</option>)}</select></label>
        {canManage && report?.report_id && !report.weekly_current && <button type="button" className={`${button} text-red-700`} disabled={busy} title={t(impactPage ? "Delete saved assessment" : "Delete saved report")} aria-label={t(impactPage ? "Delete saved assessment" : "Delete saved report")} onClick={() => void deleteSavedReport()}><Trash2 size={16} /></button>}
      </div>}
      <div className="ml-auto flex flex-wrap gap-2">
        {!weekly && !impactPage && <button type="button" className={button} disabled={busy || sharing} onClick={startNewReport}><Plus size={16} aria-hidden="true" />{t("New report")}</button>}
        {!weekly && !addDatasetsManually && view === "explore" && <button type="button" className={button} disabled={busy || catalogBusy || retryingDataset !== null} title="Refresh available datasets" aria-label="Refresh available datasets" onClick={refreshCatalog}>{catalogBusy ? <LoaderCircle size={16} className="animate-spin" /> : <RefreshCw size={16} />}</button>}
        {report && view === "report" && <>
          <p role="status" className="self-center text-xs text-gray-600">{report.weekly_current ? "Current weekly report" : report.report_id ? "Saved report" : "Preview only / Not saved"}</p>
          {report.definition.impact?.decision_id && <Link className={button} href={`/decisions/${report.definition.impact.decision_id}#business-impact-review`}>Return to decision</Link>}
          {!weekly && !impactPage && canManage && report.report_id && <Link href={`/weekly-reports?copy=${encodeURIComponent(report.report_id)}`} className={button}><CalendarDays size={16} />{t("Copy selection to Weekly Reports")}</Link>}
          {!weekly && !impactPage && canManage && canSave && <button type="button" className={button} disabled={busy || sharing} title="Email a read-only report link" onClick={() => setSharingContext(shareContext)}><Share2 size={16} />Share link</button>}
          {!weekly && !impactPage && canManage && reportSharing?.key === shareContext && reportSharing.enabled && <button type="button" className={button} disabled={busy || sharing} onClick={() => setSharingContext(shareContext)}><Link2 size={16} />Manage shared links</button>}
          <button type="button" className={button} title="Print or save as PDF" aria-label="Print or save as PDF" onClick={() => window.print()}><Printer size={17} /></button>
        </>}
        {weekly && canManage && view === "report" && report && (!report.report_id || report.weekly_current) && <button type="button" className={button} disabled={!weeklySendReady || previewDisabled || Boolean(weeklySendIssue) || uncertainDelivery} title={weeklySendReady ? "Email the current weekly report to the workspace owner" : "Preview and save the weekly report before sending"} onClick={() => void sendWeeklyNow()}><Send size={16} />Email workspace owner</button>}
      </div>
    </div>}
    {historyError && <div className="flex flex-wrap items-center gap-3 text-sm text-amber-900"><p role="alert">{t(impactPage ? "Saved assessments could not be loaded." : "Saved reports could not be loaded.")}</p><button type="button" className={button} onClick={() => { setHistoryError(false); setHistoryReload(value => value + 1) }}><RefreshCw size={16} />{t("Retry")}</button></div>}
    {weekly && view === "report" && report?.report_id && !report.weekly_current && <p role="status" className="border-l-2 border-gray-300 pl-3 text-sm text-gray-600">Historical report / {report.window.start} to {report.window.end}</p>}
    {weekly && <section aria-label="Weekly settings status" className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 pb-4 print:hidden">
      <p className="text-sm text-gray-600">{weeklyDirty ? "Unsaved report changes" : weeklySettings?.definition ? "Weekly report saved" : "No weekly report saved"} / {weeklySettings?.enabled ? "Automatic email on" : "Automatic email off"}</p>
      <div className="flex flex-wrap items-center gap-3">
        {canManageEmail && <Link href="/alerts#weekly-delivery" className={button}><CalendarDays size={16} />Scheduled email</Link>}
        {canManage && weeklySettings?.definition && view === "explore" && <details className="relative"><summary className="cursor-pointer text-sm text-gray-600">Report options</summary><div className="absolute right-0 z-10 mt-2 w-64 max-w-[80vw] rounded-md border border-gray-200 bg-white p-2 shadow-sm"><button type="button" className={`${button} w-full text-red-700`} disabled={busy} onClick={() => void removeWeeklySettings()}><Trash2 size={16} />Remove weekly report setup</button></div></details>}
      </div>
    </section>}
    {weeklySendIssue && <p role="status" className="border-l-2 border-amber-500 pl-3 text-sm leading-6 text-amber-900">{weeklySendIssue}</p>}
    {uncertainDelivery && <p role="status" className="text-sm leading-6 text-amber-900">Delivery could not be confirmed. Check <Link href="/alerts#delivery-history" className="text-blue-700 underline">delivery history</Link> before attempting another send.</p>}
    {deliveryNotStarted && <p role="status" className="text-sm leading-6 text-amber-900">Report preparation stopped before email delivery started. No email was sent. Generate a new preview, then try sending again.</p>}

    <section role="tabpanel" id="report-explore" aria-labelledby="tab-explore" hidden={view !== "explore"} className="space-y-6 print:hidden">
      <form className="@container" onSubmit={event => { event.preventDefault(); void calculate() }}>
        <fieldset disabled={busy || weekly && !canManage || weekly && !weeklySettings} className="min-w-0 space-y-5">
          {joinedSelection && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 border-l-2 border-amber-500 pl-3 text-sm text-amber-900">
            <p>{t("Joined datasets are not available in these reports.")}</p>
            <button type="button" className={button} onClick={() => edit({ metrics: definition.metrics.filter(metric => !joinedDatasetIds.has(metric.dataset_id)), dimension_filters: definition.dimension_filters?.filter(filter => !joinedDatasetIds.has(filter.dataset_id)), source_run_id: null })}><X size={16} />{t("Remove joined datasets")}</button>
          </div>}
          {definition.impact && weekly ? <WeeklyAssessmentSetup definition={definition} issue={impactSetupIssue(definition, datasets)} preview={canManage ? previewButton : null} onSwitch={canManage ? () => {
            if (window.confirm("Switch this weekly setup to metric monitoring? The current setup is replaced only after you preview and save. Saved decision assessments and historical reports are kept.")) edit({ impact: null })
          } : undefined} /> : definition.impact && !weekly ? <ImpactBuilder definition={definition} datasets={datasets} userId={userId} workspaceId={workspaceId} weekly={false} weeklySettings={null}
            periodIssue={periodIssue} onRetryPeriod={impactContextError ? () => setImpactContextReload(value => value + 1) : undefined}
            decisionPicker={<ImpactDecisionPicker key={JSON.stringify([userId, workspaceId])} userId={userId} workspaceId={workspaceId} decisionId={definition.impact.decision_id} readiness={currentImpactContext?.readiness} disabled={!canEditDecisions || busy} onChoose={identity => void chooseReviewDecision(identity)} />}
            actions={previewButton} loading={catalogBusy} catalogError={catalogError} retryingDataset={retryingDataset} footer={catalogFooter}
            onChange={edit} onStudyChange={editImpact} onRetry={refreshCatalog} onRetryDataset={dataset => void retryDataset(dataset)} /> : <>
          {!weekly && reportDetails}
          {weekly && <WeeklyTools userId={userId} workspaceId={workspaceId} definition={definition} edit={edit} onImportPerformance={id => void importPerformance(id)} />}
          {(!weekly || weeklySelected) && <>
            {weekly && <div className="max-w-md border-t border-gray-200 pt-4">
              <WeeklyTimezone zone={definition.reporting_timezone || weeklySettings?.reporting_timezone || "UTC"} settings={weeklySettings} onChange={reporting_timezone => edit({ reporting_timezone })} />
            </div>}
            {weekly && compareMetrics && !importedPerformance
              ? <details className="space-y-4"><summary className="cursor-pointer text-sm font-medium">Existing weekly metrics</summary>{metricSetup}</details>
              : metricSetup}
            {(!weekly || canManage) && <div className="grid items-center gap-3 border-t border-gray-200 pt-4 sm:grid-cols-[1fr_auto]">
              {previewActions}
            </div>}
            {weekly && <details className="space-y-4 border-b border-gray-200 pb-5"><summary className="cursor-pointer text-sm font-medium">Report details</summary>{reportDetails}</details>}
            </>}
          </>}
        </fieldset>
        {weeklySelected && !canManage && <button type="submit" className={primaryButton} disabled={previewDisabled}><Play size={16} />Preview weekly report</button>}
      </form>
    </section>

    <section role="tabpanel" id="report-report" aria-labelledby="tab-report" hidden={view !== "report"} className="space-y-6">
      {view !== "report" ? null : !report ? <div className="border-y border-gray-200 py-12 text-center"><FileText className="mx-auto text-gray-400" size={32} /><h2 className="mt-3 text-lg font-medium">{t(weekly ? "No report generated" : "No analysis generated")}</h2><button type="button" className={`${button} mt-4`} onClick={() => setView("explore")}><ChartNoAxesCombined size={16} />{t(setupLabel)}</button></div> : <>
        <header className="border-b border-gray-200 pb-5">
          <div className="flex items-center gap-3"><WorkspaceBrandMark name={brand.name} logoUrl={brand.logoUrl} primaryColor={brand.primaryColor} className="h-10 w-10 rounded-md text-sm" /><span className="text-sm font-medium">{brand.name}</span></div>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <h2 className="min-w-0 break-words text-2xl font-semibold">{report.name}</h2>
            {canSave && (!weekly || canManage || Boolean(report.report_id && !report.weekly_current)) &&
              (!report.definition.impact?.decision_id || canEditDecisions) && <EditResultName
                key={report.report_id || report.analysis_job_id} name={report.name} disabled={busy} onSave={renameReport} />}
          </div>
          <p className="mt-2 break-words text-base text-gray-700">{report.business_question}</p>
          <p className="mt-2 text-xs text-gray-500">{report.window.start} to {report.window.end} / {report.weekly_results?.length
            ? weeklyAnalysisCount(report.weekly_results.length, !report.tools_only)
            : `${report.dataset_count} ${report.dataset_count === 1 ? "dataset" : "datasets"}`} / Generated {report.generated_at.slice(0, 10)}</p>
          {!report.tools_only && <ReportGrouping report={report} />}
        </header>
        <ReportTargetResults weekly={weekly} targets={weekly ? report.weekly_target_assessments : report.metric_target_assessments} />
        {!weekly && report.impact_analysis && <ImpactResult analysis={report.impact_analysis}>
          <ImpactChart analysis={report.impact_analysis} />
        </ImpactResult>}
        {report.intelligence ? <WeeklyIntelligenceReport report={report} snapshot={<MetricTrends report={report} />} busy={busy}
          outlook={(report.input_analysis || report.outcome_forecast) && <ReportTakeaways report={report} forecastOnly />}
          forecast={(report.input_analysis || report.outcome_forecast) && <OutcomeForecast forecast={(report.input_analysis || report.outcome_forecast)!} includeActions={!report.action_plan && report.intelligence.include_forecast_actions} />}
          onReview={canEditDecisions && canSave ? findingId => void openDecisionDraft(undefined, findingId) : undefined} /> : <>
        <SupportingEvidence collapsed={!weekly && Boolean(report.impact_analysis)}>
        <ReportOverview report={report} />
        <ReportTakeaways report={report} />
        {!report.impact_analysis && <ReportDecisions report={report} businessAnalysis={!weekly} composer={composer} onOpenDraft={canEditDecisions && canSave ? openDecisionDraft : undefined} busy={busy} />}
        {(report.definition.dimension_filters || []).map(selection => <p key={selection.dataset_id} className="break-words text-sm text-gray-600"><span className="font-medium">{report.metrics.find(metric => metric.dataset_id === selection.dataset_id)?.dataset_label || `Dataset ${selection.dataset_id}`}</span> / {dimensionFilterLabel(selection)}</p>)}
        <MetricTrends report={report} />
        {report.weekly_anomaly_analysis && <ReportAnomalies analysis={report.weekly_anomaly_analysis} title="Whole-week assessment" enabled={report.definition.include_anomalies !== false} />}
        <ReportAnomalies analysis={report.anomaly_analysis} enabled={report.definition.include_anomalies !== false} title={report.weekly_anomaly_analysis ? "Daily changes" : "Anomaly detection"} />
        {weekly && <WeeklyDecisionUpdate report={report} />}
        <section aria-label="Analysis findings" className="space-y-3 border-t border-gray-200 pt-5"><h3 className="text-lg font-semibold">{report.definition.scope === "single" ? "Metric findings" : "Changes in selected metrics"}</h3>{report.observations.length + report.contrasts.length === 0 && <p className="text-sm text-gray-500">There is no complete earlier period to compare these totals with. {report.definition.impact || report.impact_analysis ? "The decision assessment uses its own before-and-after checks." : reportRelationships ? "Relationships between the selected metrics are checked separately." : report.definition.include_anomalies !== false ? "Anomaly detection results are shown separately." : "Review the available totals above."}</p>}<Statements statements={report.observations} /><Statements statements={report.contrasts} /></section>
        {reportRelationships && <ReportRelationshipFindings report={report} busy={busy} updatingPair={updatingPair} onDirectionChange={!weekly || !canManage || report.definition.relationship_roles ? undefined : (pair, direction) => {
          if (busy || analysisSubmission.current) return
          const next = { ...definition, included_findings: null, pair_directions: reportPairDirections(definition.metrics,
            definition.pair_directions.map(item => unorderedReportPairKey(item) === unorderedReportPairKey(pair) ? { ...pair, direction } : item)) }
          setUpdatingPair(unorderedReportPairKey(pair))
          void calculate(next).finally(() => setUpdatingPair(null))
        }} />}
        {(report.input_analysis || report.outcome_forecast) && <OutcomeForecast forecast={(report.input_analysis || report.outcome_forecast)!} includeActions={!report.action_plan} />}
        <details className="space-y-2 border-t border-gray-200 pt-5"><summary className="cursor-pointer text-sm font-medium">More about the evidence</summary><p className="text-xs text-gray-500">Calculated from your selected data{reportRelationships && <> / Earlier relationships: {report.history_window.start} to {report.history_window.end}</>}</p><Statements statements={report.impact_analysis?.limitations || report.limitations} /></details>
        </SupportingEvidence>
        {report.impact_analysis && <ReportDecisions report={report} businessAnalysis={!weekly} composer={composer} onOpenDraft={canEditDecisions && canSave ? openDecisionDraft : undefined} busy={busy} />}
        </>}
        {(!weekly || weeklyPreviewReady && canManage && !report.weekly_current && !analysisJob?.weekly_settings_saved) && <div className="flex flex-wrap items-center gap-3 border-t border-gray-200 pt-5 print:hidden">
          {!weekly && <button type="button" className={button} disabled={busy || !canSave || Boolean(report.report_id) || Boolean(report.definition.impact?.decision_id && !canEditDecisions)} onClick={() => void execute(async () => { const saved = await saveSnapshot(); setMessage(saved.decision_review_id ? "Assessment saved to the existing decision. Its recorded outcome and lessons are unchanged." : "Report saved.") })}><Save size={16} />{report.definition.impact?.decision_id ? "Save assessment to decision" : report.report_id ? "Saved report" : "Save report"}</button>}
          {weekly && <button type="button" className={primaryButton} disabled={busy || !canSave || Boolean(report.definition.impact?.decision_id && !canEditDecisions)} onClick={() => void saveWeeklyReport()}><Save size={16} />{weeklySettings?.definition ? "Save changes" : "Save report"}</button>}
        </div>}
      </>}
    </section>
    {relationships && !weekly && <div className="print:hidden"><CorrelationInsights key={`${userId}:${workspaceId}`} userId={userId} workspaceId={workspaceId} /></div>}
    {report && sharingContext === shareContext && <ShareEmailModal key={shareContext} title={report.name} kind="report" unsaved={!report.report_id}
      userId={userId} workspaceId={workspaceId} target={{ kind: "report", report_id: report.report_id || undefined }}
      onChanged={active => { reportSharingRequest.current++; setReportSharing({ key: shareContext, enabled: active }) }}
      onClose={() => setSharingContext("")} onSend={async (recipients, requestKey) => {
      if (!canManage || !canSave || busy || managementAction.current) throw new Error("The report is not ready to share.")
      managementAction.current = true; setSharing(true)
      try {
        const snapshot = await saveSnapshot()
        const result = await correlationRequest<ShareEmailResult>(userId, "/share-emails", {
          method: "POST", headers: { "Idempotency-Key": requestKey }, body: JSON.stringify({ kind: "report", report_id: snapshot.report_id, recipients }),
        }, workspaceId)
        reportSharingRequest.current++
        setReportSharing({ key: shareContext, enabled: result.share_enabled })
        setMessage("")
        return result
      } finally { managementAction.current = false; setSharing(false) }
    }} />}
  </div>
}

function SupportingEvidence({ collapsed, children }: { collapsed: boolean; children: ReactNode }) {
  const content = <div className="min-w-0 space-y-6">{children}</div>
  return collapsed ? <details className="min-w-0 border-y border-gray-200 py-4"><summary className="cursor-pointer text-sm font-medium">Supporting business results</summary><div className="mt-5">{content}</div></details> : content
}

function Statements({ statements }: { statements: string[] }) {
  return statements.length > 0 ? <ul className="list-disc space-y-2 pl-5 text-sm leading-6 text-gray-700">{statements.map((text, index) => <li key={index} className="break-words">{text}</li>)}</ul> : null
}

function ReportOverview({ report }: { report: BusinessReport }) {
  const single = report.definition.scope === "single"
  return <section aria-label="Report coverage" className="space-y-2 border-b border-gray-200 pb-4"><div className="flex flex-wrap items-center gap-x-5 gap-y-2"><h2 className="text-base font-semibold">{single ? report.status === "ready" ? "Dataset coverage available" : "Limited dataset coverage" : report.status === "ready" ? "Cross-dataset coverage available" : "Limited cross-dataset coverage"}</h2><span className="text-xs text-gray-500">Previous period: {report.previous_window.start} to {report.previous_window.end}</span></div>{report.source_analysis && <p className="text-xs leading-5 text-gray-600">{report.source_analysis.note} <Link href={historicalEvidenceHref(report.source_analysis.run_id)} className="text-blue-700 underline">Original analysis</Link> / {report.source_analysis.engine_version}</p>}{report.warnings.length > 0 && <div className="border-l-2 border-amber-500 pl-3"><Statements statements={report.warnings} /></div>}</section>
}
