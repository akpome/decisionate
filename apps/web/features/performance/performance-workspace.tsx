"use client"

import Link from "next/link"
import { AnalysisCurrency, useAnalysisCurrency } from "@/components/analysis-currency"
import { workspaceCurrency } from "@/lib/currency"
import { useCallback, useEffect, useId, useRef, useState } from "react"
import { ArrowLeft, Check, LoaderCircle, Play, Plus, Save, Target, Trash2, X } from "lucide-react"
import { SearchableSelect } from "@/components/searchable-select"
import { ApiError, correlationRequest } from "@/lib/api"
import { AnalysisActionForm } from "@/features/decisions/components/analysis-action-form"
import { AnalysisTools } from "@/features/reports/analysis-tools"
import { EditResultName } from "@/features/reports/edit-result-name"
import { AnalysisFailedError, AnalysisUnavailableError, analysisPhaseLabel, isTemporaryAnalysisError, startAnalysis, waitForAnalysis } from "@/features/reports/analysis-jobs"
import { AmountSources, command, field, primary, WrappingSelect } from "./amount-source"
import { SeparateDatasetSetup, SingleDatasetSetup } from "./performance-setup"
import { PerformanceResults } from "./performance-results"
import { GrowthConfirmation, GrowthSetup } from "./growth-setup"
import { GrowthResults } from "./growth-results"
import { LinkedAnalysisSetup } from "./linked-analysis-setup"
import { ProductSalesResults } from "./product-sales-results"
import { decisionOutcomeOptions, isCombinedOutcome } from "./decision-outcomes"
import { blankAmount, blankItem, firstComparisonName, isMoneyDefinition, itemSources, missingSetup, moneySources, newPerformance, performancePath, productDateIssue, returnView, sameDatasetLayout, toolLabels, type ProductSalesCoverage, type ReturnView, type ToolDefinition, type ToolKind, type ToolResult as PerformanceResult } from "./types"

type History = { analyses: { analysis_id: string; name: string; created_at: string }[]; next_offset: number | null }
type SavedComparison = { id: string; name: string; decisionId?: number }

function setComparisonLocation(kind: ToolKind, comparison?: string, job?: string) {
  const params = new URLSearchParams()
  if (comparison) params.set("comparison", comparison)
  if (job) params.set("job", job)
  const path = `${performancePath(kind)}${params.size ? `?${params}` : ""}`
  if (path !== window.location.pathname + window.location.search) window.history.replaceState(null, "", path)
}

function isWaitingForReturns(preview: PerformanceResult) {
  return "highlights" in preview && preview.definition.kind === "retention"
    && preview.status === "needs_data" && preview.rows.some(row => Number(row.waiting) > 0)
}

const decisionExamples: Record<ToolKind, readonly [string, string]> = {
  return: ["For example, test a smaller campaign budget.", "Maintain sales per dollar spent."],
  profit: ["For example, test a new price on one product.", "Keep more of each sale after costs."],
  product_sales: ["For example, give a top-selling product more shelf space.", "Sell more of this product without adding excess stock."],
  retention: ["For example, send a reminder after the first purchase.", "More customers return for a second purchase."],
  conversion: ["For example, simplify the checkout form.", "More shoppers who start checkout finish it."],
  cashflow: ["For example, collect overdue invoices this week.", "Keep the cash balance above our reserve."],
}

export function PerformanceWorkspace({ kind, userId, workspaceId, canSave, canManage, canDecide, embedded = false, defaultCurrency = workspaceCurrency() }: {
  defaultCurrency?: string
  kind: ToolKind; userId: string; workspaceId?: string; canSave: boolean; canManage: boolean; canDecide: boolean; embedded?: boolean
}) {
  const viewControlId = useId()
  const [definition, setDefinition] = useState(() => newPerformance(kind, defaultCurrency))
  const { detect, rememberCurrency } = useAnalysisCurrency()
  const currency = detect(moneySources(definition))
  const [layout, setLayout] = useState<"one" | "separate">("one")
  const [view, setView] = useState<"setup" | "results">("setup")
  const [result, setResult] = useState<PerformanceResult | null>(null)
  const [savedComparison, setSavedComparison] = useState<SavedComparison | null>(null)
  const [reportName, setReportName] = useState<string | null>(null)
  const [history, setHistory] = useState<History>({ analyses: [], next_offset: null })
  const [historyError, setHistoryError] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [phase, setPhase] = useState("")
  const [jobId, setJobId] = useState<string | null>(null)
  const [decision, setDecision] = useState(false)
  const [outcomeSelection, setOutcomeSelection] = useState("")
  const [cashConfirmed, setCashConfirmed] = useState(false)
  const [coverageState, setCoverageState] = useState<{ datasetId: number; data?: ProductSalesCoverage; error?: string } | null>(null)
  const [coverageRevision, setCoverageRevision] = useState(0)
  const productDatasetId = definition.kind === "product_sales" && view === "setup" ? definition.source.dataset_id : 0
  const active = useRef<AbortController | null>(null), mounted = useRef(true), pending = useRef(false), requestKey = useRef<string | null>(null)
  const updateLocation = useCallback((comparison?: string, job?: string) => {
    if (!embedded) setComparisonLocation(kind, comparison, job)
  }, [embedded, kind])
  const request = useCallback(<T,>(path: string, init?: RequestInit) => correlationRequest<T>(userId, `/performance-analyses${path}`, init, workspaceId, {
    notifyAvailability: false,
    refreshSessionBeforeRequest: path.startsWith("/jobs"),
    timeoutMs: path === "/jobs" || (path.startsWith("/jobs/") && !init?.method) ? 12_000 : undefined,
  }), [userId, workspaceId])
  useEffect(() => {
    if (!productDatasetId) return
    const controller = new AbortController()
    void request<ProductSalesCoverage>(`/linked-products/${productDatasetId}/coverage`, { signal: controller.signal }).then(data => {
      if (controller.signal.aborted) return
      setCoverageState({ datasetId: productDatasetId, data })
      // Only initialize empty dates. Editing a saved result must preserve its dates.
      setDefinition(current => current.kind === "product_sales" && current.source.dataset_id === productDatasetId &&
        !current.date_range.start && !current.date_range.end && data.suggested_range
        ? { ...current, date_range: data.suggested_range, amounts_confirmed: false } : current)
    }).catch(() => {
      if (!controller.signal.aborted) setCoverageState({ datasetId: productDatasetId, error: "Recorded dates could not be loaded." })
    })
    return () => controller.abort()
  }, [productDatasetId, request, coverageRevision])
  const coverage = coverageState?.datasetId === productDatasetId ? coverageState : null
  const loadHistory = useCallback(async (offset = 0) => {
    try {
      const data = await request<History>(`?kind=${kind}&offset=${offset}`)
      if (mounted.current) { setHistory(previous => ({ ...data, analyses: offset ? [...previous.analyses, ...data.analyses] : data.analyses })); setHistoryError("") }
    } catch { if (mounted.current) setHistoryError("Saved reports could not be loaded.") }
  }, [kind, request])
  const showSaved = useCallback((data: PerformanceResult, closeDecision = true) => {
    setReportName(null)
    if (data.analysis_id) setSavedComparison({ id: data.analysis_id, name: data.name, decisionId: data.decision_id })
    setResult(data); setDefinition(data.definition); setLayout(sameDatasetLayout(data.definition) ? "one" : "separate")
    setJobId(null); if (closeDecision) setDecision(false)
    setView("results"); requestKey.current = null
  }, [])
  useEffect(() => {
    mounted.current = true
    const controller = new AbortController(); active.current = controller
    const timer = setTimeout(() => {
      void loadHistory()
      // The host owns the URL. Its query parameters are not cash plan IDs.
      if (embedded) return
      const params = new URLSearchParams(window.location.search), savedId = params.get("comparison"), resumeId = params.get("job")
      if (!savedId && !resumeId) {
        const dataset_id = Number(params.get("linked_dataset"))
        if (dataset_id > 0 && Number.isSafeInteger(dataset_id)) {
          const initial = newPerformance(kind)
          const source = { dataset_id, date_column: "record_date" }
          if (initial.kind === "product_sales") setDefinition({ ...initial, source })
          if (initial.kind === "retention") setDefinition({ ...initial, source, customer_column: undefined, order_column: undefined, linked_order_columns: {} })
        }
        return
      }
      setBusy(true); pending.current = true; setPhase("loading")
      let canResume = false
      void (async () => {
        const saved = savedId ? await request<PerformanceResult>(`/${encodeURIComponent(savedId)}`, { signal: controller.signal }) : null
        if (controller.signal.aborted) return
        if (saved) {
          if (saved.definition.kind !== kind) { window.location.replace(`${performancePath(saved.definition.kind)}?${params}`); return }
          showSaved(saved)
        }
        if (!resumeId) return
        canResume = true
        setJobId(resumeId)
        const data = await waitForAnalysis<PerformanceResult>(request, resumeId, { signal: controller.signal, onRetry: () => setPhase("reconnecting"), onUpdate: job => {
          if (!controller.signal.aborted) {
            canResume = !["failed", "cancelled"].includes(job.status)
            setPhase(job.phase)
          }
        } })
        if (controller.signal.aborted) return
        if (data.definition.kind !== kind) {
          canResume = false
          if (saved) throw new Error("This preview belongs to a different analysis tool.")
          window.location.replace(`${performancePath(data.definition.kind)}?${params}`); return
        }
        setDefinition(data.definition); setResult(saved ? { ...data, name: saved.name } : data)
        setLayout(sameDatasetLayout(data.definition) ? "one" : "separate"); setView("results")
      })().catch(failure => {
        if (controller.signal.aborted) return
        setError(failure instanceof Error ? failure.message : "The preview could not be loaded.")
        if (canResume && !(failure instanceof AnalysisUnavailableError) &&
            (isTemporaryAnalysisError(failure) || (failure instanceof ApiError && failure.status === 401))) {
          setView("setup")
        } else {
          setJobId(null); updateLocation(savedId || undefined)
        }
      }).finally(() => { if (!controller.signal.aborted) { setBusy(false); pending.current = false } })
    }, 0)
    return () => { clearTimeout(timer); mounted.current = false; controller.abort(); active.current?.abort() }
  }, [embedded, kind, request, loadHistory, showSaved, updateLocation])

  function change(value: ToolDefinition, { preserveConfirmation = false, startNew = false } = {}) {
    active.current?.abort(); requestKey.current = null
    if ("currency" in value) {
      const next = detect(moneySources(value))
      if (next.code || currency.code) value = { ...value, currency: next.code || defaultCurrency }
    }
    setDefinition(preserveConfirmation ? value : { ...value, amounts_confirmed: false })
    setResult(null); setJobId(null); setDecision(false); setError(""); setReportName(null)
    if (startNew) setSavedComparison(null)
    updateLocation(startNew ? undefined : savedComparison?.id)
  }
  function changeReturnView(view: ReturnView) {
    if (definition.kind !== "return" || returnView(definition) === view) return
    // Do not silently pool previously separated channels or expand a filtered group.
    const resetSources = view === "combined" && (definition.items.length > 1 || Boolean(definition.group_filter) || definition.revenue_basis === "platform_reported")
    if (resetSources && definition.items.some(item => itemSources(item).some(source => source.metric_key)) &&
        !window.confirm("Switch to combined return and clear the current channel selections?")) return
    const next = { ...definition, return_view: view, group_column: null, group_filter: undefined, business_revenue: undefined,
      revenue_basis: view === "combined" ? "assigned_sales" as const : "platform_reported" as const }
    change({ ...next, items: resetSources ? [blankItem(firstComparisonName(next))] :
      definition.items.map(item => ({ ...item, name: firstComparisonName(next) })) })
  }

  async function preview() {
    if (pending.current || (!jobId && setupIssue)) return
    pending.current = true; setBusy(true); setError(""); setPhase("queued")
    const controller = new AbortController(); active.current?.abort(); active.current = controller
    try {
      let id = jobId
      if (!id) {
        requestKey.current ||= crypto.randomUUID()
        const job = await startAnalysis<PerformanceResult>(request, JSON.stringify(definition), requestKey.current, {
          signal: controller.signal, onRetry: () => setPhase("reconnecting"),
        })
        id = job.job_id
        if (controller.signal.aborted) return
        setJobId(id); updateLocation(savedComparison?.id, id)
      }
      const data = await waitForAnalysis<PerformanceResult>(request, id, { signal: controller.signal, onRetry: () => setPhase("reconnecting"), onUpdate: job => {
        if (!controller.signal.aborted) {
          setPhase(job.phase)
          if (["failed", "cancelled"].includes(job.status)) { setJobId(null); requestKey.current = null }
        }
      } })
      if (!controller.signal.aborted) {
        setDefinition(data.definition); setLayout(sameDatasetLayout(data.definition) ? "one" : "separate")
        setResult(savedComparison ? { ...data, name: savedComparison.name } : data); setView("results")
      }
    } catch (failure) { if (!controller.signal.aborted) {
      if (failure instanceof AnalysisFailedError || failure instanceof AnalysisUnavailableError) {
        setJobId(null); requestKey.current = null; updateLocation(savedComparison?.id)
      }
      setError(failure instanceof Error ? failure.message : "The comparison could not be completed.")
    } } finally { if (!controller.signal.aborted) { pending.current = false; setBusy(false) } }
  }
  async function action(work: () => Promise<void>, inlineError = false) {
    if (pending.current) return
    pending.current = true; setBusy(true); setError(""); setPhase("")
    try { await work() } catch (failure) {
      if (inlineError) throw failure
      if (mounted.current) setError(failure instanceof Error ? failure.message : "The request could not be completed.")
    }
    finally { pending.current = false; if (mounted.current) setBusy(false) }
  }
  function reset() { change(newPerformance(kind, defaultCurrency), { startNew: true }); setLayout("one"); setView("setup") }
  async function saveComparison() {
    if (result?.analysis_id) return result
    if (!canSave || !jobId || !result || !(result.rows.some(row => row.ready) || isWaitingForReturns(result))) throw new Error("Preview a complete result first.")
    const savePath = `/jobs/${encodeURIComponent(jobId)}/save`
    const body = JSON.stringify({ name: (reportName?.trim() || result.name).slice(0, 120) })
    const data = savedComparison
      ? await request<PerformanceResult>(`${savePath}/${encodeURIComponent(savedComparison.id)}`, { method: "PUT", body })
      : await request<PerformanceResult>(savePath, { method: "POST", body })
    if (!mounted.current) throw new Error("Comparison closed.")
    showSaved(data, false)
    updateLocation(data.analysis_id)
    void loadHistory()
    return data
  }
  const coverageIssue = definition.kind === "product_sales" && productDatasetId
    ? coverage?.data ? productDateIssue(definition, coverage.data) : coverage?.error || "Loading recorded dates..."
    : ""
  const setupIssue = jobId ? "" : currency.issue || coverageIssue || missingSetup(definition, layout) ||
    ("currency" in definition && !definition.currency ? "Choose the currency used in your records." : "")
  const returns = kind === "return", context = { userId, workspaceId, rememberCurrency, detectedCurrency: currency }
  const runLabel = kind === "cashflow" ? "Preview cash plan" : "Show results"
  const ready = result?.rows.some(row => row.ready)
  const waitingForReturns = result && isWaitingForReturns(result)
  const showSave = canSave && result && !result.analysis_id && (ready || kind === "retention")
  const canSavePreview = showSave && (ready || waitingForReturns)
  const sourceQuestion = `Where are your revenue and ${returns ? "spending" : "costs"} figures stored?`
  const decisionId = result?.decision_id || savedComparison?.decisionId
  const outcomeOptions = result && !decisionId ? decisionOutcomeOptions(result) : []
  const separator = outcomeSelection.indexOf(":")
  const outcomeKey = outcomeSelection ? outcomeSelection.slice(separator + 1) : null
  const combinedOutcome = isCombinedOutcome(outcomeKey)
  const cashOutcome = kind === "cashflow" && combinedOutcome
  const historyOptions = history.analyses.map(item => ({ value: item.analysis_id, label: `${item.name} / saved ${item.created_at.slice(0, 10)}` }))
  if (savedComparison && !historyOptions.some(option => option.value === savedComparison.id)) {
    historyOptions.unshift({ value: savedComparison.id, label: savedComparison.name })
  }
  return <div className="min-w-0 space-y-5" aria-busy={busy}>
    {!embedded && <><header className="border-b border-gray-200 pb-4"><h1 className="text-2xl font-semibold">Business Analysis</h1></header>
    <AnalysisTools active={kind} /></>}
    <div className="flex flex-wrap items-center justify-between gap-3"><div className="min-w-0">
      {embedded ? <h3 className="font-semibold">{toolLabels[kind]}</h3> : <h2 className="text-lg font-semibold">{toolLabels[kind]}</h2>}
      {savedComparison && <div className="flex flex-wrap items-center gap-2">
        <p className="break-words text-sm text-gray-600">{savedComparison.name}</p>
        {canSave && result?.analysis_id && <EditResultName key={result.analysis_id} name={result.name} disabled={busy}
          onSave={name => action(async () => {
            const renamed = await request<PerformanceResult>(`/${encodeURIComponent(result.analysis_id!)}/name`, {
              method: "PATCH", body: JSON.stringify({ name }),
            })
            if (mounted.current) {
              showSaved(renamed, false)
              setHistory(current => ({ ...current, analyses: current.analyses.map(item =>
                item.analysis_id === renamed.analysis_id ? { ...item, name: renamed.name } : item) }))
            }
          }, true)} />}
      </div>}
    </div>
      {(result || savedComparison) && <button className={command} disabled={busy} onClick={reset}><Plus size={16} />New report</button>}
    </div>
    {(historyOptions.length > 0 || historyError) && <div className="text-sm"><div className="flex max-w-3xl items-end gap-3">
      <div className="min-w-0 flex-1"><SearchableSelect label="Saved reports" value={savedComparison?.id || null} options={historyOptions} placeholder="Choose a saved report" disabled={busy}
        onChange={id => void action(async () => {
          const data = await request<PerformanceResult>(`/${encodeURIComponent(id)}`)
          if (!mounted.current) return
          showSaved(data)
          updateLocation(data.analysis_id)
        })} footer={history.next_offset !== null && <button type="button" disabled={busy} className={command} onClick={() => void loadHistory(history.next_offset!)}>Load more</button>} /></div>
      {result?.analysis_id && canManage && <button className={command} disabled={busy} title="Delete saved report" aria-label="Delete saved report" onClick={() => {
        if (window.confirm("Delete this saved report? Linked decisions will be kept.")) void action(async () => {
          await request(`/${result.analysis_id}`, { method: "DELETE" }); if (mounted.current) reset(); await loadHistory()
        })
      }}><Trash2 size={16} /></button>}
    </div>{historyError && <p role="alert" className="mt-3 text-amber-900">{historyError} <button className={command} disabled={busy} onClick={() => void loadHistory()}>Retry</button></p>}</div>}
    {error && <p role="alert" className="break-words rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {busy && phase && <div role="status" className="flex flex-wrap items-center gap-3 text-sm"><LoaderCircle size={16} className="animate-spin" />{analysisPhaseLabel(phase)}
      {jobId && <button className={command} onClick={() => {
        active.current?.abort(); pending.current = false; setBusy(false); setPhase(""); requestKey.current = null
        void request(`/jobs/${encodeURIComponent(jobId)}`, { method: "DELETE" }).catch(failure => { if (mounted.current) setError(failure.message) })
        setJobId(null); updateLocation(savedComparison?.id)
      }}><X size={16} />Cancel</button>}
    </div>}
    {view === "setup" && <form onSubmit={event => { event.preventDefault(); void preview() }}>
      <fieldset disabled={busy} className="min-w-0 space-y-6">
        {isMoneyDefinition(definition) ? <>
        {definition.kind === "return" && <fieldset className="min-w-0">
          <legend className="text-xs font-medium text-gray-600">How do you want to compare revenue and spend?</legend>
          <div className="mt-2 inline-grid max-w-full grid-cols-2 rounded-md border border-gray-300 p-1">
            {([["combined", "Combined return"], ["by_channel", "Return by channel"]] as const).map(([view, label]) => <label key={view} className="min-w-0 cursor-pointer">
              <input type="radio" className="peer sr-only" name={viewControlId} checked={returnView(definition) === view} onChange={() => changeReturnView(view)} />
              <span className="flex min-h-9 items-center justify-center rounded px-3 text-center text-sm font-medium peer-checked:bg-blue-50 peer-checked:text-blue-700 peer-focus-visible:outline-2 peer-focus-visible:outline-blue-600">{label}</span>
            </label>)}
          </div>
        </fieldset>}
        <div className="grid min-w-0 items-end gap-4 sm:grid-cols-3 lg:grid-cols-5">
          <div className="min-w-0 sm:col-span-3 lg:col-span-2"><WrappingSelect label={sourceQuestion} value={layout} options={[
            { value: "one", label: "Both in the same dataset" },
            { value: "separate", label: `Revenue and ${returns ? "spending" : "costs"} in different datasets` },
          ]} onChange={value => {
            const next = value as typeof layout
            if (definition.items.some(item => itemSources(item).some(source => source.metric_key)) && !window.confirm(`Change the source selection and clear your selected revenue and ${returns ? "spending" : "costs"}?`)) return
            setLayout(next); change({ ...definition, group_column: null, group_filter: undefined, items: [blankItem(firstComparisonName(definition))] })
          }} /></div>
          <label className="text-xs font-medium text-gray-600">From<input className={field} type="date" required value={definition.date_range.start} onChange={event => change({ ...definition, date_range: { ...definition.date_range, start: event.target.value } })} /></label>
          <label className="text-xs font-medium text-gray-600">To<input className={field} type="date" required min={definition.date_range.start} value={definition.date_range.end} onChange={event => change({ ...definition, date_range: { ...definition.date_range, end: event.target.value } })} /></label>
          <AnalysisCurrency className={field} value={definition.currency} detected={currency} onChange={currency => change({ ...definition, currency })} />
        </div>
        <div className="border-t border-gray-200 pt-5">{layout === "one" ? <SingleDatasetSetup context={context} definition={definition} onChange={change} /> : <SeparateDatasetSetup context={context} definition={definition} onChange={change} />}</div>
        <div className="space-y-4 border-t border-gray-200 pt-5">
          {definition.kind === "return" && returnView(definition) === "by_channel" && <label className="flex max-w-4xl items-start gap-3 text-sm leading-6">
            <input type="checkbox" className="mt-1 h-4 w-4 shrink-0" checked={definition.revenue_basis === "assigned_sales"}
              onChange={event => change({ ...definition, revenue_basis: event.target.checked ? "assigned_sales" : "platform_reported", business_revenue: event.target.checked ? definition.business_revenue : undefined })} />
            Each sale is credited to one channel using the same tracking method.
          </label>}
          {definition.kind === "return" && returnView(definition) === "by_channel" && definition.revenue_basis === "assigned_sales" &&
            (definition.business_revenue ? <section className="space-y-3 border-y border-gray-200 py-4">
              <div className="flex items-center justify-between gap-2"><p className="text-sm font-medium">Business-wide revenue (optional)</p>
                <button type="button" className={command} aria-label="Remove business-wide revenue" title="Remove business-wide revenue" onClick={() => change({ ...definition, business_revenue: undefined })}><Trash2 size={16} /></button></div>
              <AmountSources label="Business-wide revenue" limit={1} sources={[definition.business_revenue]} context={context}
                onChange={sources => change({ ...definition, business_revenue: sources[0] })} />
            </section> : <button type="button" className={command} onClick={() => change({ ...definition, business_revenue: blankAmount() })}><Plus size={16} />Add business-wide revenue total</button>)}
          <div className="max-w-4xl space-y-2 text-sm leading-6">
            <label className="flex items-start gap-3"><input type="checkbox" aria-describedby="performance-record-checks" className="mt-1 h-4 w-4 shrink-0" checked={definition.amounts_confirmed} onChange={event => setDefinition({ ...definition, amounts_confirmed: event.target.checked })} />
              <span>I have checked the following:</span>
            </label>
            <ul id="performance-record-checks" className="ml-7 list-disc space-y-1 pl-4">
              <li>The records cover the selected dates and all amounts are in {definition.currency}.</li>
              <li>Revenue has refunds, discounts and tax removed.</li>
              <li>{returns ? "Spending is counted only once, including across datasets." : "Sales and costs are counted only once, including across datasets."}</li>
              {definition.kind === "return" && (returnView(definition) === "combined"
                ? <li>Revenue is counted once across all selected sources. Overlapping platform-reported sales are not added together.</li>
                : <li>Each row uses that channel&apos;s own revenue and spend, without reusing the business total.{definition.revenue_basis === "platform_reported"
                  ? " The same sale may appear in more than one platform's report, so the results will stay separate without a leading channel." : ""}</li>)}
              {definition.business_revenue && <li>The business-wide total includes every selected channel and other sales, using the same dates, currency, scope and revenue definition. The channel figures are non-overlapping parts of that total.</li>}
            </ul>
          </div>
        </div>
        </> : <>
          {definition.kind === "retention" && <div className="max-w-md"><WrappingSelect label="Purchase records" value={definition.linked_order_columns ? "linked" : "one"} options={[
            { value: "one", label: "One purchase dataset" }, { value: "linked", label: "Customers matched across sources" },
          ]} onChange={mode => change({ ...definition, source: { dataset_id: 0, date_column: mode === "linked" ? "record_date" : "" },
            customer_column: undefined, order_column: undefined, linked_order_columns: mode === "linked" ? {} : undefined })} /></div>}
          {definition.kind === "product_sales" || (definition.kind === "retention" && definition.linked_order_columns)
            ? <LinkedAnalysisSetup value={definition} onChange={change} context={context} coverage={coverage?.data}
                coverageError={coverage?.error} retryCoverage={() => { setCoverageState(null); setCoverageRevision(current => current + 1) }} />
            : <GrowthSetup definition={definition} onChange={change} context={context} />}
          <label className="flex max-w-4xl items-start gap-3 border-t border-gray-200 pt-5 text-sm leading-6"><input type="checkbox" className="mt-1 h-4 w-4 shrink-0" checked={definition.amounts_confirmed} onChange={event => setDefinition({ ...definition, amounts_confirmed: event.target.checked })} />
            <span><GrowthConfirmation definition={definition} /></span>
          </label>
        </>}
        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-gray-200 py-5">
          <p id="performance-setup-status" role="status" className="text-sm text-gray-600">{setupIssue}</p>
          {jobId ? <button className={primary} type="button" disabled={busy} onClick={() => void preview()}><Play size={16} />Resume preview</button>
            : <button className={primary} type="submit" disabled={busy || Boolean(setupIssue)} aria-describedby={setupIssue ? "performance-setup-status" : undefined}><Play size={16} />{runLabel}</button>}
        </div>
      </fieldset>
    </form>}
    {view === "results" && result && <>
      {"highlights" in result ? result.product_sales
        ? <ProductSalesResults key={`${result.generated_at}:${result.analysis_id ?? "preview"}`} result={result} sales={result.product_sales} />
        : <GrowthResults result={result} /> : <PerformanceResults result={result} />}
      {showSave && !canSavePreview && <p className="text-sm text-gray-600">No customer groups are available to save. Check your purchase records and dates, then show results again.</p>}
      {canSavePreview && waitingForReturns && <p className="text-sm text-gray-600">You can save this report now. Run it again with more purchase history once customers have had the full time to return.</p>}
      {canSavePreview && <label className="block max-w-md text-xs text-gray-600 print:hidden">Report name
        <input className={field} value={reportName ?? result.name} maxLength={120} disabled={busy} onChange={event => setReportName(event.target.value)} />
      </label>}
      <div className="flex flex-wrap items-center gap-3 print:hidden">
        <button className={command} disabled={busy} onClick={() => {
          const next = definition.kind === "return" && !definition.return_view ? { ...definition, return_view: returnView(definition) } : definition
          change(next, { preserveConfirmation: next === definition }); setView("setup")
        }}><ArrowLeft size={16} />Edit report</button>
        {showSave && <button className={command} disabled={busy || !jobId || !canSavePreview} onClick={() => void action(async () => { await saveComparison() })}><Save size={16} />{savedComparison ? "Save changes" : "Save report"}</button>}
        {result.analysis_id && <span className="inline-flex items-center gap-2 text-sm text-emerald-800"><Check size={16} />Saved</span>}
        {decisionId ? <Link className={command} href={`/decisions/${decisionId}`}>Open decision</Link> : canSave && canDecide && (result.analysis_id || jobId) && ready && !decision && <button className={primary} disabled={busy} onClick={() => {
          const combined = outcomeOptions.filter(option => option.value.startsWith("0:"))
          setOutcomeSelection(kind !== "cashflow" && combined.length === 1 ? combined[0].value : "")
          setCashConfirmed(false); setDecision(true)
        }}><Target size={16} />Create decision</button>}
      </div>
      {decision && canDecide && canSave && <AnalysisActionForm evidence={result.headline} suggestion={result.next_action} examples={decisionExamples[kind]} disabled={busy} requireStart={combinedOutcome} onCancel={() => setDecision(false)} onSave={draft => action(async () => {
        if (cashOutcome && !cashConfirmed) throw new Error("Confirm that the sources record completed payments, not expected payments.")
        const saved = await saveComparison()
        const outcome = outcomeOptions.length ? { outcome_metric_key: outcomeKey,
          outcome_dataset_id: outcomeSelection && !combinedOutcome ? Number(outcomeSelection.slice(0, separator)) : null,
          cash_actual_confirmed: cashOutcome && cashConfirmed } : {}
        const data = saved.decision_id ? saved : await request<{ decision_id: number }>(`/${saved.analysis_id}/decision`, { method: "POST", body: JSON.stringify({ ...draft, ...outcome }) })
        if (mounted.current) showSaved({ ...saved, decision_id: data.decision_id })
      }, true)}>
        {outcomeOptions.length > 0 && <label className="text-sm sm:col-span-2">Outcome metric<select className={field} value={outcomeSelection} onChange={event => {
          setOutcomeSelection(event.target.value); setCashConfirmed(false)
        }}><option value="">Review manually</option>{outcomeOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>}
        {cashOutcome && <label className="flex items-start gap-2 text-sm sm:col-span-2"><input type="checkbox" required checked={cashConfirmed} onChange={event => setCashConfirmed(event.target.checked)} />These sources record completed receipts and payments, not expected payments.</label>}
      </AnalysisActionForm>}
    </>}
  </div>
}
