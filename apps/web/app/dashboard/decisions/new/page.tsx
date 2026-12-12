"use client"

import { trackProductAction } from "@/features/product-usage/events"

import Link from "next/link"
import { intelligenceDraft } from "@/features/decisions/lib/intelligence-draft"
import {
    useRouter,
    useSearchParams,
} from "next/navigation"
import {
    Suspense,
    useCallback,
    useEffect,
    useRef,
    useState,
} from "react"
import { useUser } from "@clerk/nextjs"
import {
    ArrowLeft,
    X,
} from "lucide-react"

import {
    createDecision,
    correlationRequest,
    getDatasets,
    getDatasetMetrics,
    getDecisionTemplates,
    type DatasetSummary,
    type DecisionCategory,
    type DecisionConfidenceScore,
    type DecisionPriority,
    type DecisionTemplate,
    type DecisionCreatePayload,
} from "@/lib/api"
import {
    decisionCategoryOptions,
    decisionConfidenceOptions,
    decisionPriorityOptions,
    defaultDecisionCategory,
    defaultDecisionPriority,
} from "@/lib/decision-options"
import {
    useActiveWorkspace,
} from "@/lib/use-active-workspace"
import {
    useWorkspaceAccess,
} from "@/lib/use-workspace-access"
import {
    getDatasetSourceDetails,
} from "@/features/datasets/lib/source-config"
import {
    MetricSelector,
    formatMetricLabel,
} from "@/features/dashboard/components/metric-selector"
import { DashboardPageHeader } from "@/features/dashboard/components/dashboard-page-header"
import { CreateDecisionButton } from "@/features/decisions/components/create-decision-action"
import { DecisionReportEvidence, useDecisionReportEvidence } from "@/features/decisions/components/decision-report-evidence"
import { MetricPlanForm } from "@/features/decisions/components/metric-plan-form"
import { decisionCreationKey } from "@/features/decisions/lib/creation-request"
import { decisionDraftId, defaultDecisionTitle } from "@/features/decisions/lib/default-decision-title"

type DecisionDatasetOption = Pick<
    DatasetSummary,
    | "id"
    | "file_name"
    | "source_type"
    | "source_config"
    | "source_label"
>

const reviewDateQuickActions = [
    {
        label: "7 days",
        days: 7,
    },
    {
        label: "30 days",
        days: 30,
    },
    {
        label: "90 days",
        days: 90,
    },
]

function getCreateDecisionDatasetId(
    value: string
) {
    const datasetId = Number(value)

    return Number.isInteger(datasetId) &&
        datasetId > 0
        ? datasetId
        : null
}

function getDateInputValueFromToday(days: number) {
    const date = new Date()
    date.setHours(0, 0, 0, 0)
    date.setDate(date.getDate() + days)

    const year = date.getFullYear()
    const month = String(date.getMonth() + 1).padStart(2, "0")
    const day = String(date.getDate()).padStart(2, "0")

    return `${year}-${month}-${day}`
}

function getDecisionPageErrorMessage(
    error: unknown,
    fallbackMessage: string
) {
    return error instanceof Error &&
        error.message
        ? error.message
        : fallbackMessage
}

function applyDecisionTemplateTokens(
    value: string,
    metric?: string
) {
    return value.replace(
        /\{metric\}/g,
        metric ? formatMetricLabel(metric) : "key metric"
    )
}

function getSafeReturnPath(
    value: string | null
) {
    if (
        !value ||
        !value.startsWith("/dashboard") ||
        value.startsWith("//") ||
        value.includes("://")
    ) {
        return "/decisions"
    }

    return value
}

function formatDecisionDatasetOption(
    dataset: DecisionDatasetOption
) {
    const sourceDetails =
        getDatasetSourceDetails(
            dataset.source_type,
            dataset.source_config,
            dataset.source_label
        )

    return `${dataset.file_name} (${sourceDetails.label})`
}

function formatDecisionDatasetSourceLabel(
    dataset: DecisionDatasetOption
) {
    return getDatasetSourceDetails(
        dataset.source_type,
        dataset.source_config,
        dataset.source_label
    ).label
}

function NewDecisionContent() {
    const { user } = useUser()
    const router = useRouter()
    const searchParams = useSearchParams()
    const {
        activeWorkspaceId,
        workspaceVersion,
    } =
        useActiveWorkspace(user?.id)
    const {
        canCreateDecisions,
        loadingWorkspaceAccess,
    } = useWorkspaceAccess(user?.id)

    const returnPath =
        getSafeReturnPath(
            searchParams.get("returnTo")
        )
    const initialDatasetId =
        getCreateDecisionDatasetId(
            searchParams.get("dataset") ?? ""
        )
    const initialTemplateSlug =
        searchParams.get("template") ?? ""
    const initialMetric =
        searchParams.get("metric") ?? ""

    const [decisionDatasets, setDecisionDatasets] =
        useState<DecisionDatasetOption[]>([])
    const [decisionTemplates, setDecisionTemplates] =
        useState<DecisionTemplate[]>([])
    const [selectedTemplateSlug, setSelectedTemplateSlug] =
        useState("")
    const [createDatasetId, setCreateDatasetId] =
        useState("")
    const [selectedMetric, setSelectedMetric] =
        useState<string>()
    const [decisionMetricColumns, setDecisionMetricColumns] =
        useState<string[]>([])
    const [loadingMetrics, setLoadingMetrics] =
        useState(false)
    const [createDecisionTitle, setCreateDecisionTitle] =
        useState("")
    const [createDecisionAction, setCreateDecisionAction] =
        useState("")
    const [createDecisionDescription, setCreateDecisionDescription] =
        useState("")
    const [createDecisionExpectedOutcome, setCreateDecisionExpectedOutcome] =
        useState("")
    const [createDecisionPriority, setCreateDecisionPriority] =
        useState<DecisionPriority>(defaultDecisionPriority)
    const [createDecisionCategory, setCreateDecisionCategory] =
        useState<DecisionCategory>(defaultDecisionCategory)
    const [createDecisionConfidence, setCreateDecisionConfidence] =
        useState<DecisionConfidenceScore | "">("")
    const [createDecisionReviewDate, setCreateDecisionReviewDate] =
        useState("")
    const [creatingDecision, setCreatingDecision] =
        useState(false)
    const submissionInFlight = useRef(false)
    const submissionRequest = useRef<{ signature: string; key: string } | null>(null)
    const draftIdentity = useRef<string | null>(null)
    const generatedTitle = useRef<string | null>(null)
    const [loadingDatasets, setLoadingDatasets] =
        useState(false)
    const [datasetLoadRetryKey, setDatasetLoadRetryKey] =
        useState(0)
    const [metricLoadRetryKey, setMetricLoadRetryKey] =
        useState(0)
    const [metricLoadError, setMetricLoadError] =
        useState("")
    const [createDecisionError, setCreateDecisionError] =
        useState("")
    const [reportOutcome, setReportOutcome] = useState("")
    const [plannedStart, setPlannedStart] = useState("")
    const [reviewMode, setReviewMode] = useState("manual")
    const reportEvidence = useDecisionReportEvidence(
        user?.id, activeWorkspaceId, !loadingWorkspaceAccess && canCreateDecisions,
        searchParams.get("report") || ""
    )
    const selectedFindingId = reportEvidence.reportId === searchParams.get("report") ? searchParams.get("finding") || "" : ""
    const findingDraft = intelligenceDraft(reportEvidence.report, selectedFindingId)
    const findingPrefill = useRef("")
    useEffect(() => {
        const draft = intelligenceDraft(reportEvidence.report, selectedFindingId)
        const key = JSON.stringify([activeWorkspaceId, reportEvidence.reportId, selectedFindingId])
        if (!draft || findingPrefill.current === key) return
        findingPrefill.current = key
        setCreateDecisionTitle(draft.title)
        setCreateDecisionAction(draft.action)
        setCreateDecisionDescription(draft.reasoning)
        setReportOutcome(draft.outcome)
    }, [activeWorkspaceId, reportEvidence.reportId, reportEvidence.report, selectedFindingId])
    const reportOutcomeMetric = reportEvidence.report?.metrics.find(metric => metric.id === reportOutcome && metric.value !== null)

    const selectedDecisionDataset =
        decisionDatasets.find(
            dataset =>
                String(dataset.id) ===
                createDatasetId
        )
    const selectedDecisionDatasetLabel =
        selectedDecisionDataset
            ? formatDecisionDatasetOption(
                selectedDecisionDataset
            )
            : undefined
    const selectedDecisionDatasetSourceLabel =
        selectedDecisionDataset
            ? formatDecisionDatasetSourceLabel(
                selectedDecisionDataset
            )
            : undefined
    const selectedDecisionTemplate =
        decisionTemplates.find(
            template =>
                template.slug === selectedTemplateSlug
        )
    function decisionSetupIssue() {
        if (selectedFindingId && findingDraft?.existingDecisionId) return "This recommendation already has a decision."
        if (selectedFindingId && !findingDraft) return "Choose a recommendation available in this report."
        if (reportEvidence.reportId && reportEvidence.loadingReport) return "Loading report evidence..."
        if (reportEvidence.reportId && reportEvidence.report?.status !== "ready") return "Choose an available report before creating a decision."
        if (!reportEvidence.reportId && !createDatasetId) return "Choose the dataset this decision is based on."
        if (reportEvidence.reportId && !reportOutcomeMetric) return "Choose the result you will measure."
        const minimumLength = reportEvidence.reportId ? 3 : 1
        if (createDecisionTitle.trim().length < minimumLength) return "Give the decision a clear name."
        if (createDecisionAction.trim().length < minimumLength) return "Describe the action you will take."
        if (createDecisionExpectedOutcome.trim().length < minimumLength) return "Describe the result you expect."
        if (reportEvidence.reportId && createDecisionDescription.trim().length < 3) return "Record why you are taking this action."
        if (reportEvidence.reportId && !createDecisionReviewDate) return "Choose when to review the result."
        if (plannedStart && createDecisionReviewDate && createDecisionReviewDate < plannedStart) return "Choose a review date on or after the planned start."
        return ""
    }
    const setupIssue = decisionSetupIssue()
    const canCreateDecision = !setupIssue && !creatingDecision && canCreateDecisions

    const applyDefaultDecisionTitle = useCallback((prefix = "Decision", replace = false) => {
        if (!draftIdentity.current) draftIdentity.current = decisionDraftId()
        const previous = generatedTitle.current
        const next = defaultDecisionTitle(draftIdentity.current, prefix)
        generatedTitle.current = next
        setCreateDecisionTitle(current => replace || !current || current === previous ? next : current)
    }, [])

    const applyDecisionTemplate = useCallback(
        (
            template: DecisionTemplate | undefined,
            metric = initialMetric,
            replaceTitle = false
        ) => {
        if (!template) {
            setSelectedTemplateSlug("")
            applyDefaultDecisionTitle("Decision", replaceTitle)
            setCreateDecisionAction("")
            setCreateDecisionDescription("")
            setCreateDecisionExpectedOutcome("")
            setCreateDecisionPriority(defaultDecisionPriority)
            setCreateDecisionCategory(defaultDecisionCategory)
            setCreateDecisionConfidence("")
            setCreateDecisionReviewDate("")
            return
        }

        setSelectedTemplateSlug(template.slug)
        applyDefaultDecisionTitle(
            applyDecisionTemplateTokens(
                template.title_template,
                metric
            ),
            replaceTitle
        )
        setCreateDecisionAction(
            applyDecisionTemplateTokens(
                template.decision_description,
                metric
            )
        )
        setCreateDecisionDescription(
            applyDecisionTemplateTokens(
                template.decision_description,
                metric
            )
        )
        setCreateDecisionExpectedOutcome(
            applyDecisionTemplateTokens(
                template.expected_outcome,
                metric
            )
        )
        setCreateDecisionPriority(template.priority)
        setCreateDecisionCategory(template.category)
        setCreateDecisionConfidence(
            template.confidence_score
        )
        setCreateDecisionReviewDate(
            getDateInputValueFromToday(
                template.review_days
            )
        )
        },
        [initialMetric, applyDefaultDecisionTitle]
    )

    useEffect(() => {
        if (
            !user?.id ||
            loadingWorkspaceAccess ||
            canCreateDecisions
        ) {
            return
        }

        router.replace(returnPath)
    }, [
        canCreateDecisions,
        loadingWorkspaceAccess,
        returnPath,
        router,
        user?.id,
    ])

    useEffect(() => {
        if (!user?.id || loadingWorkspaceAccess || !canCreateDecisions) return
        const userId = user.id
        let ignoreResult = false

        async function loadDecisionDatasets() {
            try {
                if (!draftIdentity.current) applyDefaultDecisionTitle()
                setLoadingDatasets(true)
                setCreateDecisionError("")
                setDecisionDatasets([])
                setCreateDatasetId("")
                setDecisionTemplates([])
                setSelectedTemplateSlug("")

                const [datasetsResult, templatesResult] =
                    await Promise.allSettled([
                        getDatasets(
                            userId,
                            activeWorkspaceId,
                            user?.primaryEmailAddress?.emailAddress
                        ),
                        getDecisionTemplates(
                            userId,
                            activeWorkspaceId
                        ),
                    ])

                if (ignoreResult) {
                    return
                }

                if (datasetsResult.status === "rejected") {
                    throw datasetsResult.reason
                }

                const datasetData = datasetsResult.value

                setDecisionDatasets(datasetData)

                const templateData =
                    templatesResult.status === "fulfilled"
                        ? templatesResult.value
                        : []
                setDecisionTemplates(templateData)

                const requestedTemplate =
                    templateData.find(
                        template =>
                            template.slug ===
                            initialTemplateSlug
                    )
                if (requestedTemplate) {
                    applyDecisionTemplate(
                        requestedTemplate,
                        initialMetric
                    )
                }

                let nextDatasetId: number | undefined
                if (datasetData.length > 0) {
                    const initialDataset =
                        initialDatasetId
                            ? datasetData.find(
                                dataset =>
                                    dataset.id ===
                                    initialDatasetId
                            )
                            : undefined

                    nextDatasetId =
                        initialDataset?.id

                    setCreateDecisionReviewDate(
                        currentReviewDate =>
                            currentReviewDate ||
                            getDateInputValueFromToday(30)
                    )
                }

                setCreateDatasetId(
                    nextDatasetId
                        ? String(nextDatasetId)
                        : ""
                )
                setSelectedMetric(undefined)
                setLoadingDatasets(false)

            } catch (error) {
                if (ignoreResult) {
                    return
                }

                console.error(error)
                setDecisionDatasets([])
                setCreateDecisionError(
                    getDecisionPageErrorMessage(
                        error,
                        "Could not load datasets for decision creation."
                    )
                )
            } finally {
                if (!ignoreResult) {
                    setLoadingDatasets(false)
                }
            }
        }

        void loadDecisionDatasets()

        return () => {
            ignoreResult = true
            setLoadingDatasets(false)
        }
    }, [
        activeWorkspaceId,
        canCreateDecisions,
        datasetLoadRetryKey,
        initialDatasetId,
        initialMetric,
        initialTemplateSlug,
        applyDecisionTemplate,
        applyDefaultDecisionTitle,
        loadingWorkspaceAccess,
        user?.id,
        user?.primaryEmailAddress?.emailAddress,
        workspaceVersion,
    ])

    useEffect(() => {
        const datasetId =
            getCreateDecisionDatasetId(
                createDatasetId
            )

        if (!user?.id || datasetId === null) {
            return
        }

        const userId = user.id
        const safeDatasetId = datasetId
        let ignoreResult = false

        async function loadDecisionMetrics() {
            try {
                setLoadingMetrics(true)
                setMetricLoadError("")
                setDecisionMetricColumns([])

                const data =
                    await getDatasetMetrics(
                        safeDatasetId,
                        userId,
                        activeWorkspaceId
                    )

                if (ignoreResult) {
                    return
                }

                const metricColumns =
                    Array.from(
                        new Set(
                            data.metrics
                                .map(metric =>
                                    metric.column.trim()
                                )
                                .filter(Boolean)
                        )
                    )

                setDecisionMetricColumns(
                    metricColumns
                )

                if (
                    initialMetric &&
                    metricColumns.includes(initialMetric)
                ) {
                    setSelectedMetric(initialMetric)
                }

                setSelectedMetric(currentMetric =>
                    currentMetric &&
                    !metricColumns.includes(currentMetric)
                        ? undefined
                        : currentMetric
                )
            } catch (error) {
                if (!ignoreResult) {
                    console.error(error)
                    setDecisionMetricColumns([])
                    setMetricLoadError(
                        getDecisionPageErrorMessage(
                            error,
                            "Could not load metrics for this dataset."
                        )
                    )
                }
            } finally {
                if (!ignoreResult) {
                    setLoadingMetrics(false)
                }
            }
        }

        void loadDecisionMetrics()

        return () => {
            ignoreResult = true
        }
    }, [
        activeWorkspaceId,
        createDatasetId,
        initialMetric,
        metricLoadRetryKey,
        user?.id,
        workspaceVersion,
    ])

    useEffect(() => {
        const datasetId =
            getCreateDecisionDatasetId(
                createDatasetId
            )

        if (
            !user?.id ||
            datasetId === null ||
            !selectedMetric ||
            loadingMetrics ||
            decisionMetricColumns.includes(
                selectedMetric
            )
        ) {
            return
        }

        queueMicrotask(() =>
            setSelectedMetric(undefined)
        )
    }, [
        activeWorkspaceId,
        createDatasetId,
        decisionMetricColumns,
        loadingMetrics,
        selectedMetric,
        user?.id,
    ])

    function handleClose() {
        router.push(returnPath)
    }

    function handleDatasetChange(
        datasetValue: string
    ) {
        setCreateDecisionError("")
        setCreateDatasetId(datasetValue)
        setSelectedMetric(undefined)
        setMetricLoadError("")
        setDecisionMetricColumns([])
        setLoadingMetrics(false)

        const datasetId =
            getCreateDecisionDatasetId(
                datasetValue
            )

        if (datasetId === null) {
            return
        }
    }

    function handleMetricChange(
        metric: string | undefined
    ) {
        setSelectedMetric(metric)

        if (selectedDecisionTemplate) {
            applyDecisionTemplate(
                selectedDecisionTemplate,
                metric
            )
        }

        setCreateDecisionError("")
    }

    function handleTemplateChange(
        templateSlug: string
    ) {
        const template =
            decisionTemplates.find(
                item => item.slug === templateSlug
            )
        applyDecisionTemplate(
            template,
            selectedMetric || initialMetric,
            true
        )
        setCreateDecisionError("")
    }

    async function handleCreateDecision(
        event: React.FormEvent<HTMLFormElement>
    ) {
        event.preventDefault()

        if (!user?.id || !canCreateDecisions || creatingDecision) return
        if (submissionInFlight.current) return
        if (setupIssue) { setCreateDecisionError(setupIssue); return }

        const cleanTitle =
            createDecisionTitle.trim()
        const cleanExpectedOutcome =
            createDecisionExpectedOutcome.trim()
        const datasetId =
            getCreateDecisionDatasetId(
                createDatasetId
            )

        if (!reportEvidence.reportId && datasetId === null) {
            setCreateDecisionError("Choose the dataset this decision is based on.")
            return
        }

        submissionInFlight.current = true
        setCreatingDecision(true)
        setCreateDecisionError("")

        let saved = false
        try {
            let payload: DecisionCreatePayload
            if (reportEvidence.reportId) {
                const evidence = await correlationRequest<{ decision_payload: DecisionCreatePayload }>(
                    user.id, `/business-reports/${encodeURIComponent(reportEvidence.reportId)}/decision-evidence`, {
                        method: "POST",
                        body: JSON.stringify({ title: cleanTitle, action: createDecisionAction.trim(),
                            reasoning: createDecisionDescription.trim(), expected_outcome: cleanExpectedOutcome,
                            outcome_metric: reportOutcome, review_date: createDecisionReviewDate,
                            ...(selectedFindingId ? { finding_id: selectedFindingId } : {}) }),
                    }, activeWorkspaceId
                )
                payload = evidence.decision_payload
            } else {
                payload = {
                    dataset_id: datasetId!,
                    metric_column: selectedMetric,
                    title: cleanTitle,
                    action: createDecisionAction.trim(),
                    description:
                        createDecisionDescription.trim() || undefined,
                    expected_outcome: cleanExpectedOutcome,
                    review_date: createDecisionReviewDate
                        ? `${createDecisionReviewDate}T00:00:00`
                        : undefined,
                }
            }
            const requestPayload = { ...payload, priority: createDecisionPriority, category: createDecisionCategory,
                planned_start_date: plannedStart || undefined,
                confidence_score: createDecisionConfidence || undefined }
            const signature = JSON.stringify([user.id, activeWorkspaceId, requestPayload])
            if (submissionRequest.current?.signature !== signature) {
                submissionRequest.current = { signature, key: await decisionCreationKey(signature) }
            }
            await createDecision(
                requestPayload,
                user.id,
                activeWorkspaceId,
                submissionRequest.current.key
            )

            saved = true
            trackProductAction("decision_created")
            router.replace(returnPath)
        } catch (error) {
            console.error(error)
            setCreateDecisionError(
                getDecisionPageErrorMessage(
                    error,
                    "Decision could not be created."
                )
            )
        } finally {
            if (!saved) {
                setCreatingDecision(false)
                submissionInFlight.current = false
            }
        }
    }

    return (
        <div className="mx-auto max-w-5xl space-y-6">
            <DashboardPageHeader
                leading={
                    <Link
                        href={returnPath}
                        className="inline-flex items-center gap-2 text-sm font-medium text-gray-600 transition hover:text-[var(--decisionate-brand-primary-text)]"
                    >
                        <ArrowLeft size={16} />
                        Back
                    </Link>
                }
                title="Create decision"
                actions={
                    <button
                    type="button"
                    onClick={handleClose}
                        className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border px-3 text-sm font-medium text-gray-700 transition hover:bg-gray-50"
                >
                    <X size={16} />
                    Cancel
                    </button>
                }
            />

            <DashboardCard>
                <label className="mb-4 block max-w-xs text-sm font-medium">Review method
                    <select className="mt-1 block h-10 w-full rounded-md border bg-white px-2" value={reviewMode} onChange={event => setReviewMode(event.target.value)}>
                        <option value="manual">Review the result myself</option><option value="automatic">Track metric targets automatically</option>
                    </select>
                </label>

                {loadingDatasets ? (
                    <p className="text-sm text-gray-500">
                        Loading datasets...
                    </p>
                ) : decisionDatasets.length > 0 && reviewMode === "automatic" && user?.id && canCreateDecisions ? (
                    <>
                      <label className="block text-sm">Source report
                        <select className="mt-1 block h-10 w-full rounded-md border bg-white px-2" value={reportEvidence.reportId} onChange={e => reportEvidence.select(e.target.value)}>
                          <option value="">Choose metrics from my datasets</option>
                          {reportEvidence.reports.map(r => <option key={r.report_id} value={r.report_id}>{r.name}</option>)}
                        </select>
                      </label>
                      {reportEvidence.loadingReport ? <p role="status">Loading report...</p> : reportEvidence.reportError ? <p role="alert">{reportEvidence.reportError} <button onClick={reportEvidence.retry}>Retry</button></p>
                        : findingDraft?.existingDecisionId ? <Link href={`/decisions/${findingDraft.existingDecisionId}`}>View existing decision</Link>
                        : reportEvidence.reportId && (reportEvidence.report?.status !== "ready" || reportEvidence.report.metrics.filter(m => m.value !== null).length < 2 || (selectedFindingId && !findingDraft)) ? <p className="mt-3 text-sm">This report does not have two available metrics for this plan. Choose another source or review manually.</p>
                        : <MetricPlanForm key={JSON.stringify([user.id, activeWorkspaceId, reportEvidence.reportId, selectedFindingId])} userId={user.id} workspace={activeWorkspaceId}
                            datasets={decisionDatasets} initialDataset={initialDatasetId} initialMetric={initialMetric} report={reportEvidence.report} reportId={reportEvidence.reportId}
                            findingId={selectedFindingId} lockedOutcome={findingDraft?.outcome} />}
                    </>
                ) : decisionDatasets.length > 0 ? (
                    <form
                        onSubmit={handleCreateDecision}
                    >
                        <fieldset disabled={creatingDecision} className="grid min-w-0 gap-4 lg:grid-cols-3">
                        {selectedFindingId && !reportEvidence.loadingReport && !findingDraft && <p role="alert" className="text-sm text-amber-800 lg:col-span-3">This recommendation is not available in the selected report.</p>}
                        {findingDraft?.existingDecisionId && <p role="status" className="text-sm lg:col-span-3">This finding already has an active decision. <Link className="text-blue-700 underline" href={`/decisions/${findingDraft.existingDecisionId}`}>View existing decision</Link></p>}
                        <DecisionReportEvidence evidence={reportEvidence} outcome={reportOutcome} disabled={creatingDecision} outcomeLocked={Boolean(selectedFindingId)}
                            onReportChange={id => { reportEvidence.select(id); setReportOutcome(""); setCreateDecisionError("") }}
                            onOutcomeChange={id => { setReportOutcome(id); setCreateDecisionError("") }} />
                        {decisionTemplates.length > 0 && (
                            <details className="min-w-0 lg:col-span-3">
                                <summary className="cursor-pointer text-sm font-medium">{selectedDecisionTemplate ? `Template: ${selectedDecisionTemplate.name}` : "Use a template (optional)"}</summary>
                                <select
                                    id="decision-template"
                                    aria-label="Decision template"
                                    value={selectedTemplateSlug}
                                    onChange={(event) =>
                                        handleTemplateChange(
                                            event.target.value
                                        )
                                    }
                                    className="mt-1 block h-10 w-full rounded-lg border border-gray-200 bg-white px-3 pr-9 text-sm text-gray-700 focus:border-[var(--decisionate-brand-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--decisionate-brand-primary-ring)]"
                                >
                                    <option value="">
                                        Start from scratch
                                    </option>

                                    {decisionTemplates.map(template => (
                                        <option
                                            key={template.slug}
                                            value={template.slug}
                                        >
                                            {template.name}
                                        </option>
                                    ))}
                                </select>

                                {selectedDecisionTemplate && (
                                    <p className="mt-1 text-xs text-gray-600">
                                        {selectedDecisionTemplate.description}
                                    </p>
                                )}
                            </details>
                        )}

                        <div className={`min-w-0 ${reportEvidence.reportId ? "lg:col-span-3" : ""}`}>
                            <label
                                htmlFor="decision-title"
                                className="text-xs font-medium uppercase tracking-wider text-gray-500"
                            >
                                Decision Title
                            </label>

                            <input
                                id="decision-title"
                                aria-describedby="decision-name-hint"
                                required
                                minLength={reportEvidence.reportId ? 3 : 1}
                                maxLength={200}
                                value={createDecisionTitle}
                                onChange={(event) => {
                                    setCreateDecisionError("")
                                    setCreateDecisionTitle(
                                        event.target.value
                                    )
                                }}
                                placeholder="e.g. Increase retention campaign budget"
                                className="mt-1 h-10 w-full rounded-lg border border-gray-200 px-3 text-sm focus:border-[var(--decisionate-brand-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--decisionate-brand-primary-ring)]"
                            />
                            <p id="decision-name-hint" className="mt-1 text-xs text-gray-500">
                                Edit this decision name to suit your analysis.
                            </p>
                        </div>

                        {!reportEvidence.reportId && <div className="min-w-0">
                            <label
                                htmlFor="decision-dataset"
                                className="text-xs font-medium uppercase tracking-wider text-gray-500"
                            >
                                Dataset
                            </label>

                            <select
                                id="decision-dataset"
                                value={createDatasetId}
                                title={
                                    selectedDecisionDatasetLabel ??
                                    "Choose dataset"
                                }
                                onChange={(event) => {
                                    void handleDatasetChange(
                                        event.target.value
                                    )
                                }}
                                className="mt-1 block h-10 w-full max-w-full truncate rounded-lg border border-gray-200 px-3 pr-9 text-sm text-gray-700 focus:border-[var(--decisionate-brand-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--decisionate-brand-primary-ring)]"
                            >
                                <option value="">
                                    Choose dataset
                                </option>

                                {decisionDatasets.map(dataset => (
                                    <option
                                        key={dataset.id}
                                        value={dataset.id}
                                    >
                                        {formatDecisionDatasetOption(
                                            dataset
                                        )}
                                    </option>
                                ))}
                            </select>

                            {selectedDecisionDataset && (
                                <p className="mt-2 max-w-full break-words text-xs text-gray-500">
                                    Source:{" "}
                                    <span className="font-medium text-gray-600">
                                        {selectedDecisionDatasetSourceLabel}
                                    </span>
                                    {" · "}
                                    <Link
                                        href={`/datasets/${selectedDecisionDataset.id}`}
                                        className="font-medium text-[var(--decisionate-brand-primary-text)] hover:opacity-80"
                                    >
                                        Open dataset
                                    </Link>
                                </p>
                            )}
                        </div>}

                        {!reportEvidence.reportId && <div className="min-w-0">
                            <label
                                htmlFor="decision-metric"
                                className="text-xs font-medium uppercase tracking-wider text-gray-500"
                            >
                                Metric
                            </label>

                            <MetricSelector
                                ariaLabel="Select decision metric"
                                metrics={decisionMetricColumns}
                                value={selectedMetric}
                                loadError={Boolean(metricLoadError)}
                                disabled={
                                    !createDatasetId ||
                                    loadingMetrics ||
                                    decisionMetricColumns.length === 0
                                }
                                placeholder={
                                    !createDatasetId
                                        ? "Choose dataset first"
                                        : loadingMetrics
                                            ? "Loading metrics..."
                                            : decisionMetricColumns.length === 0
                                                ? "No numeric metrics"
                                                : "All Metrics"
                                }
                                onChange={(metric) => {
                                    void handleMetricChange(metric)
                                }}
                            />

                            {metricLoadError && (
                                <div
                                    role="alert"
                                    className="mt-2 flex flex-col gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 sm:flex-row sm:items-center sm:justify-between"
                                >
                                    <span>{metricLoadError}</span>

                                    <button
                                        type="button"
                                        onClick={() =>
                                            setMetricLoadRetryKey(
                                                currentKey => currentKey + 1
                                            )
                                        }
                                        className="w-fit rounded-md border border-red-200 bg-white px-2 py-1 font-medium text-red-700 transition hover:bg-red-100"
                                    >
                                        Retry metrics
                                    </button>
                                </div>
                            )}

                            <p className="mt-2 text-xs text-gray-500">
                                {selectedMetric
                                    ? `Focused on ${formatMetricLabel(selectedMetric)}. This metric will be saved with the decision.`
                                    : "Optional focus for this decision. The record remains linked to the selected dataset."}
                            </p>
                        </div>}

                        <div className="min-w-0 lg:col-span-3">
                            <label
                                htmlFor="decision-action"
                                className="text-xs font-medium uppercase tracking-wider text-gray-500"
                            >
                                What will you change?
                                <span className="ml-1 text-amber-600">
                                    Required
                                </span>
                            </label>

                            <textarea
                                id="decision-action"
                                required
                                minLength={reportEvidence.reportId ? 3 : 1}
                                maxLength={5000}
                                value={createDecisionAction}
                                onChange={(event) => {
                                    setCreateDecisionError("")
                                    setCreateDecisionAction(
                                        event.target.value
                                    )
                                }}
                                placeholder="What will you do? For example: Increase paid search ad spend by 50% for 30 days."
                                rows={3}
                                className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:border-[var(--decisionate-brand-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--decisionate-brand-primary-ring)]"
                            />
                        </div>

                        <div className="min-w-0 lg:col-span-3">
                            <label
                                htmlFor="decision-description"
                                className="text-xs font-medium uppercase tracking-wider text-gray-500"
                            >
                                {reportEvidence.reportId ? "Why are you making this change?" : "Notes (optional)"}
                            </label>

                            <textarea
                                id="decision-description"
                                required={Boolean(reportEvidence.reportId)}
                                minLength={reportEvidence.reportId ? 3 : undefined}
                                maxLength={5000}
                                value={createDecisionDescription}
                                onChange={(event) => {
                                    setCreateDecisionError("")
                                    setCreateDecisionDescription(
                                        event.target.value
                                    )
                                }}
                                placeholder={reportEvidence.reportId ? "Why this action? Record competing explanations and assumptions." : "Optional context, hypothesis, or expected business impact."}
                                rows={3}
                                className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:border-[var(--decisionate-brand-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--decisionate-brand-primary-ring)]"
                            />
                        </div>

                        <div className="min-w-0 lg:col-span-3">
                            <label
                                htmlFor="decision-expected-outcome"
                                className="text-xs font-medium uppercase tracking-wider text-gray-500"
                            >
                                What result do you want?
                                <span className="ml-1 text-amber-600">
                                    Required
                                </span>
                            </label>

                            <textarea
                                id="decision-expected-outcome"
                                required
                                minLength={reportEvidence.reportId ? 3 : 1}
                                maxLength={3000}
                                value={createDecisionExpectedOutcome}
                                onChange={(event) => {
                                    setCreateDecisionError("")
                                    setCreateDecisionExpectedOutcome(
                                        event.target.value
                                    )
                                }}
placeholder="For example: Increase weekly orders from 100 to 110."
                                rows={3}
                                className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:border-[var(--decisionate-brand-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--decisionate-brand-primary-ring)]"
                            />
                        </div>

                        <div className="min-w-0">
                            <label htmlFor="decision-planned-start" className="text-xs font-medium uppercase tracking-wider text-gray-500">Planned start (optional)</label>
                            <input id="decision-planned-start" type="date" value={plannedStart} onChange={event => {
                                setCreateDecisionError("")
                                setPlannedStart(event.target.value)
                            }} className="mt-1 h-10 w-full rounded-lg border border-gray-200 px-3 text-sm text-gray-700" />
                        </div>
                        <div className="min-w-0">
                            <label
                                htmlFor="decision-review-date"
                                className="text-xs font-medium uppercase tracking-wider text-gray-500"
                            >
                                Review on
                            </label>

                            <input
                                id="decision-review-date"
                                type="date"
                                required={Boolean(reportEvidence.reportId)}
                                min={reportEvidence.reportId ? [getDateInputValueFromToday(0), plannedStart].sort()[1] : plannedStart || undefined}
                                value={createDecisionReviewDate}
                                onChange={(event) => {
                                    setCreateDecisionError("")
                                    setCreateDecisionReviewDate(
                                        event.target.value
                                    )
                                }}
                                className="mt-1 h-10 w-full rounded-lg border border-gray-200 px-3 text-sm text-gray-700 focus:border-[var(--decisionate-brand-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--decisionate-brand-primary-ring)]"
                            />

                            <div className="mt-2 flex flex-wrap gap-2">
                                {reviewDateQuickActions.map(action => (
                                    <button
                                        key={action.days}
                                        type="button"
                                        onClick={() => {
                                            setCreateDecisionError("")
                                            setCreateDecisionReviewDate(
                                                getDateInputValueFromToday(
                                                    action.days
                                                )
                                            )
                                        }}
                                        className="rounded-full border border-[var(--decisionate-brand-primary-ring)] bg-[var(--decisionate-brand-primary-soft)] px-3 py-1 text-xs font-medium text-[var(--decisionate-brand-primary-text)] transition hover:opacity-80"
                                    >
                                        In {action.label}
                                    </button>
                                ))}
                            </div>

                            <p className="mt-2 text-xs text-gray-500">
                                Defaults to 30 days so every decision has a review loop.
                            </p>
                        </div>

                        <details className="lg:col-span-3">
                            <summary className="cursor-pointer text-sm font-medium">More options</summary>
                            <div className="mt-3 grid gap-4 sm:grid-cols-3">
                                <div className="min-w-0">
                                    <label
                                        htmlFor="decision-priority"
                                        className="text-xs font-medium uppercase tracking-wider text-gray-500"
                                    >
                                        Priority
                                    </label>

                                    <select
                                        id="decision-priority"
                                        value={createDecisionPriority}
                                        onChange={(event) => {
                                            setCreateDecisionError("")
                                            setCreateDecisionPriority(
                                                event.target.value as DecisionPriority
                                            )
                                        }}
                                        className="mt-1 h-10 w-full rounded-lg border border-gray-200 px-3 text-sm text-gray-700 focus:border-[var(--decisionate-brand-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--decisionate-brand-primary-ring)]"
                                    >
                                        {decisionPriorityOptions.map(option => (
                                            <option
                                                key={option.value}
                                                value={option.value}
                                            >
                                                {option.label}
                                            </option>
                                        ))}
                                    </select>
                                </div>

                                <div className="min-w-0">
                                    <label
                                        htmlFor="decision-category"
                                        className="text-xs font-medium uppercase tracking-wider text-gray-500"
                                    >
                                        Category
                                    </label>

                                    <select
                                        id="decision-category"
                                        value={createDecisionCategory}
                                        onChange={(event) => {
                                            setCreateDecisionError("")
                                            setCreateDecisionCategory(
                                                event.target.value as DecisionCategory
                                            )
                                        }}
                                        className="mt-1 h-10 w-full rounded-lg border border-gray-200 px-3 text-sm text-gray-700 focus:border-[var(--decisionate-brand-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--decisionate-brand-primary-ring)]"
                                    >
                                        {decisionCategoryOptions.map(option => (
                                            <option
                                                key={option.value}
                                                value={option.value}
                                            >
                                                {option.label}
                                            </option>
                                        ))}
                                    </select>
                                </div>

                                <div className="min-w-0">
                                    <label
                                        htmlFor="decision-confidence"
                                        className="text-xs font-medium uppercase tracking-wider text-gray-500"
                                    >
                                        Your confidence in the decision (optional)
                                    </label>

                                    <select
                                        id="decision-confidence"
                                        aria-describedby="new-decision-confidence-hint"
                                        value={createDecisionConfidence}
                                        onChange={(event) => {
                                            setCreateDecisionError("")
                                            setCreateDecisionConfidence(
                                                event.target.value as
                                                    | DecisionConfidenceScore
                                                    | ""
                                            )
                                        }}
                                        className="mt-1 h-10 w-full rounded-lg border border-gray-200 px-3 text-sm text-gray-700 focus:border-[var(--decisionate-brand-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--decisionate-brand-primary-ring)]"
                                    >
                                        <option value="">Set later</option>
                                        {decisionConfidenceOptions.map(option => (
                                            <option
                                                key={option.value}
                                                value={option.value}
                                            >
                                                {option.label}
                                            </option>
                                        ))}
                                    </select>
                                    <p id="new-decision-confidence-hint" className="mt-1 text-xs leading-5 text-gray-500">Your own assessment. Not calculated from the data and not a statistical confidence level.</p>
                                </div>
                            </div>
                        </details>

                        {createDecisionError && (
                            <p role="alert" className="text-sm text-red-600 lg:col-span-3">
                                {createDecisionError}
                            </p>
                        )}

                        {setupIssue && !creatingDecision && <p id="decision-setup-issue" role="status" className="text-sm text-gray-600 lg:col-span-3">{setupIssue}</p>}

                        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap lg:col-span-3">
                            <CreateDecisionButton
                                type="submit"
                                disabled={!canCreateDecision}
                                aria-describedby={setupIssue ? "decision-setup-issue" : undefined}
                                creating={creatingDecision}
                                className="w-full sm:w-auto"
                            />

                            <button
                                type="button"
                                onClick={handleClose}
                                className="inline-flex h-10 w-full items-center justify-center rounded-lg border px-4 text-sm font-medium text-gray-700 transition hover:bg-gray-50 sm:w-auto"
                            >
                                Cancel
                            </button>
                        </div>
                        </fieldset>
                    </form>
                ) : (
                    <div>
                        {createDecisionError ? (
                            <div
                                role="alert"
                                className="flex flex-col gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 sm:flex-row sm:items-center sm:justify-between"
                            >
                                <span>{createDecisionError}</span>

                                <button
                                    type="button"
                                    onClick={() =>
                                        setDatasetLoadRetryKey(
                                            currentKey => currentKey + 1
                                        )
                                    }
                                    className="w-fit rounded-xl border border-red-200 bg-white px-3 py-2 text-xs font-medium text-red-700 transition hover:bg-red-100"
                                >
                                    Retry dataset load
                                </button>
                            </div>
                        ) : (
                            <p className="text-sm text-gray-500">
                                Upload a dataset first so each decision has a clear source of context.
                            </p>
                        )}

                        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
                            <Link
                                href="/datasets"
                                className="inline-flex h-11 w-full items-center justify-center rounded-xl border border-[var(--decisionate-brand-primary-ring)] px-3 text-sm font-medium text-[var(--decisionate-brand-primary-text)] transition hover:bg-[var(--decisionate-brand-primary-soft)] sm:w-auto"
                            >
                                View datasets
                            </Link>

                            <button
                                type="button"
                                onClick={handleClose}
                                className="inline-flex h-11 w-full items-center justify-center rounded-xl border px-3 text-sm font-medium text-gray-700 transition hover:bg-gray-50 sm:w-auto"
                            >
                                Cancel
                            </button>
                        </div>
                    </div>
                )}
            </DashboardCard>
        </div>
    )
}

export default function NewDecisionPage() {
    return (
        <Suspense
            fallback={
                <div
                    role="status"
                    aria-live="polite"
                    className="mx-auto max-w-5xl rounded-2xl border bg-white p-6 text-sm text-gray-500 shadow-sm"
                >
                    Loading decision form...
                </div>
            }
        >
            <NewDecisionContent />
        </Suspense>
    )
}

function DashboardCard({
    children,
    className = "",
}: {
    children: React.ReactNode
    className?: string
}) {
    return (
        <div
            className={`min-w-0 rounded-2xl border border-gray-200 bg-white p-6 shadow-sm ${className}`}
        >
            {children}
        </div>
    )
}
