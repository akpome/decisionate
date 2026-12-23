"use client"

import Link from "next/link"
import { useCallback, useEffect, useRef, useState } from "react"
import { ArrowLeft, Check, LoaderCircle, Plus, Play, RefreshCw, Save, Target, Trash2, TriangleAlert, X } from "lucide-react"
import { correlationRequest } from "@/lib/api"
import { SearchableSelect } from "@/components/searchable-select"
import { MetricBar } from "@/components/charts/metric-bar"
import { AnalysisUnavailableError, analysisPhaseLabel, waitForAnalysis, type AnalysisJob } from "@/features/reports/analysis-jobs"
import { EditResultName } from "@/features/reports/edit-result-name"
import { SourcePicker } from "./source-picker"
import { ExtraSpendingResults } from "./extra-spending-results"
import { SpendingBreakdown } from "./result-breakdown"
import type { ForecastGoal } from "./forecast-goal"
import { amount, blankSelection, budgetSetupIssue, budgetStartDateIssue, newBudgetDefinition, recommendedScenario, recordGrains, sharedBudgetRecordGrain, withBudgetRecordGrain, type BudgetDateWindow, type BudgetDefinition, type BudgetResult, type RecordGrain, type Selection } from "./types"
import styles from "./planner.module.css"

type SavedPlans = { plans: { plan_id: string; name: string; created_at: string }[]; next_offset: number | null }
export function BudgetPlanner({ userId, workspaceId, canSave, canDecide, forecastGoal, archivedResult, archivedSourceNames, onDefinitionChange, onPreviewChange }: {
  userId: string; workspaceId?: string; canSave: boolean; canDecide: boolean; forecastGoal?: ForecastGoal
  archivedResult?: BudgetResult
  archivedSourceNames?: Record<string, string>
  onDefinitionChange?: (definition: BudgetDefinition) => void
  onPreviewChange?: (result: BudgetResult | null, jobId?: string) => void
}) {
  const [definition, setDefinition] = useState<BudgetDefinition>(() => {
    if (archivedResult) return archivedResult.definition
    const initial = {
      ...newBudgetDefinition(), ...forecastGoal, ...(forecastGoal?.mode === "extra_spending"
        ? { name: "Extra spending test", budget: undefined, options: [{ ...blankSelection(), name: "Option 1" }] } : {}),
    }
    return withBudgetRecordGrain(initial, initial.outcome.data_grain)
  })
  const extra = definition.mode === "extra_spending"
  const [result, setResult] = useState<BudgetResult | null>(archivedResult ?? null)
  const [step, setStep] = useState(archivedResult ? 1 : 0)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [phase, setPhase] = useState("")
  const [jobId, setJobId] = useState<string | null>(null)
  const [saved, setSaved] = useState<SavedPlans>({ plans: [], next_offset: null })
  const [decision, setDecision] = useState<{ title: string; action: string; expected_outcome: string; review_date: string } | null>(null)
  const [plansError, setPlansError] = useState("")
  const [dateWindow, setDateWindow] = useState<BudgetDateWindow>()
  const [datesError, setDatesError] = useState("")
  const active = useRef<AbortController | null>(null)
  const pending = useRef(false)
  const requestKey = useRef<string | null>(null)
  const mounted = useRef(true)
  const request = useCallback(<T,>(path: string, init?: RequestInit) => correlationRequest<T>(userId, `/budget-plans${path}`, init, workspaceId), [userId, workspaceId])
  const loadPlans = useCallback(async (offset = 0) => {
    try {
      const data = await request<SavedPlans>(`?offset=${offset}`)
      if (mounted.current) { setSaved(previous => ({ ...data, plans: offset ? [...previous.plans, ...data.plans] : data.plans })); setPlansError("") }
    } catch { if (mounted.current) setPlansError("Saved plans could not be loaded. Your current setup is unchanged.") }
  }, [request])
  const loadDates = useCallback(async (signal?: AbortSignal) => {
    try {
      const window = await request<BudgetDateWindow>("/date-window", { signal })
      if (mounted.current && !signal?.aborted) {
        setDateWindow(window)
        setDatesError("")
        // An embedded test takes its date from Forecasts or from the test setup.
        if (!forecastGoal) setDefinition(current => current.start_date ? current : { ...current, start_date: window.first_monday })
      }
      return window
    } catch {
      if (mounted.current && !signal?.aborted) setDatesError("Planning dates could not be loaded. Retry to check them.")
      return null
    }
  }, [forecastGoal, request])
  useEffect(() => {
    if (archivedResult) return
    mounted.current = true
    let current = true
    const dates = new AbortController()
    queueMicrotask(() => {
      if (!current) return
      void loadDates(dates.signal)
      if (!forecastGoal) void loadPlans()
    })
    return () => { current = false; mounted.current = false; dates.abort(); active.current?.abort() }
  }, [archivedResult, forecastGoal, loadDates, loadPlans])
  function change(next: BudgetDefinition) {
    active.current?.abort(); pending.current = false; requestKey.current = null; setBusy(false); setDefinition(next); setResult(null); setJobId(null); setDecision(null); setError("")
    onDefinitionChange?.(next)
    onPreviewChange?.(null)
  }
  async function preview() {
    if (pending.current || !dateWindow) return
    const issue = budgetSetupIssue(definition, dateWindow)
    if (issue) { setError(issue); return }
    pending.current = true
    const controller = new AbortController(); active.current?.abort(); active.current = controller
    setBusy(true); setError(""); setPhase("queued")
    onPreviewChange?.(null)
    try {
      let id = result ? null : jobId
      if (!id) {
        // A tab may have been open since before the reporting date rolled over.
        const window = await loadDates(controller.signal)
        if (!window || controller.signal.aborted || budgetStartDateIssue(definition.start_date, window)) return
        if (result) { requestKey.current = null; setResult(null); setJobId(null); setDecision(null) }
        requestKey.current ||= crypto.randomUUID()
        const payload = extra ? { ...definition, budget: undefined } : definition
        const job = await request<AnalysisJob<BudgetResult>>("/jobs", { method: "POST", body: JSON.stringify(payload), headers: { "Idempotency-Key": requestKey.current }, signal: controller.signal })
        id = job.job_id; setJobId(id)
      }
      const data = await waitForAnalysis<BudgetResult>(request, id, { signal: controller.signal, onUpdate: job => { setPhase(job.phase); if (["failed", "cancelled"].includes(job.status)) { setJobId(null); requestKey.current = null } } })
      if (!controller.signal.aborted) { setResult(data); setStep(1); onPreviewChange?.(data, id) }
    } catch (failure) { if (!controller.signal.aborted) {
      if (failure instanceof AnalysisUnavailableError) { setJobId(null); requestKey.current = null }
      setError(failure instanceof Error ? failure.message : "Preview could not be completed.")
    } }
    finally { if (!controller.signal.aborted) { setBusy(false); pending.current = false } }
  }
  async function action(work: () => Promise<void>, inlineError = false) {
    if (pending.current) return
    pending.current = true
    setBusy(true); setError("")
    try { await work() } catch (failure) {
      if (inlineError) throw failure
      if (mounted.current) setError(failure instanceof Error ? failure.message : "The request could not be completed.")
    }
    finally { pending.current = false; if (mounted.current) setBusy(false) }
  }
  async function savePlan() {
    if (result?.plan_id) return result
    if (!canSave || !jobId || result?.status !== "ready") throw new Error("Preview a supported spending test first.")
    const savedPlan = await request<BudgetResult>(`/jobs/${jobId}/save`, { method: "POST", body: JSON.stringify({ name: result.definition.name }) })
    if (mounted.current) {
      setResult(savedPlan)
      if (!forecastGoal) void loadPlans()
    }
    return savedPlan
  }
  const recordGrain = sharedBudgetRecordGrain(definition)
  const picker = { userId, workspaceId }
  const newSource = () => blankSelection(definition.outcome.data_grain)
  const setupIssue = dateWindow ? budgetSetupIssue(definition, dateWindow) : datesError || "Checking available planning dates..."
  const archivedSource = (source: Selection) => [archivedSourceNames?.[source.dataset_id] ?? `Dataset ${source.dataset_id}`,
    source.metric_key, `dated by ${source.date_column}`, source.data_grain === "weekly" ? "weekly totals" : "daily totals",
    source.dimension_filter && `${source.dimension_filter.column}: ${source.dimension_filter.values.join(", ")}`].filter(Boolean).join(" / ")
  return <div className={styles.planner} aria-busy={busy}>
    {archivedResult ? <h3 className="font-semibold">Saved spending test</h3> : forecastGoal ? <h3 className="font-semibold">{extra ? "Extra spending test" : "Spending Tests"}</h3> : <>
    <header className="flex flex-wrap items-center justify-between gap-4 border-b pb-5">
      <div><h1>Spending Tests</h1><p className="mt-1 text-sm text-gray-600">See what might happen before you change what you spend.</p></div>
      <Link href="/help">Help &amp; Support</Link>
    </header>
    <div className="flex flex-wrap items-end gap-3 py-5">
      <div className="min-w-0 flex-1 sm:max-w-lg"><SearchableSelect label="Saved plans" options={saved.plans.map(item => ({ value: item.plan_id, label: `${item.name} (${item.created_at.slice(0, 10)})` }))} value={result?.plan_id || null} placeholder="Unsaved plan" disabled={busy}
        onChange={id => void action(async () => { const data = await request<BudgetResult>(`/${id}`); if (mounted.current) { requestKey.current = null; setResult(data); setDefinition(data.definition); setJobId(null); setDecision(null); setStep(1) } })}
        footer={saved.next_offset !== null && <button disabled={busy} onClick={() => void action(() => loadPlans(saved.next_offset!))}>Load more plans</button>} /></div>
      <button disabled={busy} onClick={() => { change(newBudgetDefinition(dateWindow?.first_monday)); setStep(0) }}><Plus size={16} />New plan</button>
      {result?.plan_id && canSave && <button disabled={busy} title="Delete saved plan" aria-label="Delete saved plan" onClick={() => {
        if (window.confirm("Delete this saved plan? Its linked decision will remain.")) void action(async () => { await request(`/${result.plan_id}`, { method: "DELETE" }); if (mounted.current) { setResult(null); setStep(0) }; await loadPlans() })
      }}><Trash2 size={16} /></button>}
    </div>
    </>}
    {plansError && <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-amber-800"><span>{plansError}</span><button disabled={busy} onClick={() => void action(() => loadPlans())}><RefreshCw size={16} />Retry saved plans</button></div>}
    {datesError && <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-amber-800"><span>{datesError}</span><button disabled={busy} onClick={() => void action(async () => { await loadDates() })}><RefreshCw size={16} />Retry planning dates</button></div>}
    {error && <p role="alert" className="border-l-2 border-red-600 bg-red-50 p-3 text-red-800">{error}</p>}
    {!archivedResult && <nav aria-label="Spending test steps" className="flex flex-wrap gap-2 border-b py-3">{["Set up budget", "Results"].map((label, index) =>
      <button key={label} disabled={busy || (index === 1 && !result)} aria-current={step === index ? "step" : undefined} onClick={() => setStep(index)}>{index + 1}. {label}</button>)}</nav>}
    {archivedResult && <details className="border-b py-4"><summary>Spending test setup</summary>
      <p className="mt-3">{definition.name} / {definition.weeks} {definition.weeks === 1 ? "week" : "weeks"} starting {definition.start_date}</p>
      <p>{definition.budget != null
        ? `${extra ? "Maximum extra spend" : "Total budget"}: ${amount(definition.budget, definition.currency)}`
        : "Increases tested: 5%, 10%, and 20%"}</p>
      <p className="break-words">Result to improve: {archivedSource(definition.outcome)}{definition.outcome_goal != null ? ` / Goal: ${amount(definition.outcome_goal, archivedResult.outcome?.currency)}` : ""}</p>
      {definition.contribution_margin_pct != null && <p>Contribution margin: {definition.contribution_margin_pct}%</p>}
      <ul className="mt-2 space-y-1 break-words">{definition.options.map(option => <li key={option.name}>
        <strong>{option.name}:</strong> {archivedSource(option)}
        {option.minimum != null ? ` / Minimum ${amount(option.minimum, definition.currency)}` : ""}
        {option.maximum != null ? ` / Maximum ${amount(option.maximum, definition.currency)}` : ""}
      </li>)}{definition.controls.map((source, index) => <li key={index}><strong>Business influence {index + 1}:</strong> {archivedSource(source)}</li>)}</ul>
    </details>}
    {step === 0 && <form onSubmit={event => { event.preventDefault(); void preview() }}>
      <fieldset disabled={busy} className="space-y-6 py-6">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <label>Plan name<input required maxLength={120} value={definition.name} onChange={event => change({ ...definition, name: event.target.value })} /></label>
          {!extra && <label>Total budget<input type="number" required min="0.01" max="1000000000000" step="0.01" value={definition.budget || ""} onChange={event => change({ ...definition, budget: Number(event.target.value) })} /></label>}
          <label>Currency<select value={definition.currency} onChange={event => change({ ...definition, currency: event.target.value })}>{["CAD", "USD", "EUR", "GBP", "AUD", "NZD", "JPY", "INR", "NGN", "ZAR", "BRL", "MXN", "SGD", "CHF"].map(code => <option key={code}>{code}</option>)}</select></label>
          <label>Starts on Monday<input type="date" required min={dateWindow?.first_monday} max={dateWindow?.last_monday} value={definition.start_date} onChange={event => change({ ...definition, start_date: event.target.value })} /></label>
          <label>Planning weeks<input type="number" required min={1} max={13} value={definition.weeks} onChange={event => change({ ...definition, weeks: Number(event.target.value) })} /></label>
        </div>
        <label className="sm:max-w-sm">Records contain<select value={recordGrain ?? ""} onChange={event => change(withBudgetRecordGrain(definition, event.target.value as RecordGrain))}>
          {recordGrain === null && <option value="" disabled>Choose a record format</option>}
          {recordGrains.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <section className="space-y-4 border-t pt-5"><h2>Result to improve</h2><SourcePicker {...picker} label="Outcome" value={definition.outcome} onChange={outcome => change({ ...definition, outcome,
          outcome_goal: outcome.metric_key === definition.outcome.metric_key && outcome.dataset_id === definition.outcome.dataset_id ? definition.outcome_goal : undefined,
          contribution_margin_pct: outcome.metric_key === definition.outcome.metric_key && outcome.dataset_id === definition.outcome.dataset_id ? definition.contribution_margin_pct : undefined })} />
          {!extra && <label className="sm:max-w-sm">Result goal for the whole plan (optional)<input type="number" min="0" max="1000000000000" step="any" value={definition.outcome_goal ?? ""} onChange={event => change({ ...definition, outcome_goal: event.target.value ? Number(event.target.value) : undefined })} /></label>}
          {extra && /sales|revenue/i.test(definition.outcome.metric_key) && <label className="sm:max-w-sm">Share of extra revenue left after variable costs, before this expense (%, optional)<input type="number" min="0" max="100" step="any" value={definition.contribution_margin_pct ?? ""} onChange={event => change({ ...definition, contribution_margin_pct: event.target.value ? Number(event.target.value) : null })} /></label>}
        </section>
        <section aria-label="Spending options" aria-describedby="budget-spending-warning" className="border-t pt-5"><h2>Spending options</h2>
          <p id="budget-spending-warning" className="mt-2 flex items-start gap-2 text-sm text-amber-900">
            <TriangleAlert size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
            <span>Only include expenses you have a clear reason to expect will directly affect the selected outcome. For example, an ad campaign may affect online orders; office rent usually does not. The model cannot prove that spending caused the result.</span>
          </p>
          {definition.options.map((option, index) => <div key={index} className="space-y-4 border-b py-5">
            <div className="flex items-end gap-3"><label className="min-w-0 flex-1">Option {index + 1} name<input required maxLength={80} value={option.name} onChange={event => change({ ...definition, options: definition.options.map((item, at) => at === index ? { ...item, name: event.target.value } : item) })} /></label>
              <button type="button" disabled={definition.options.length <= (extra ? 1 : 2)} title={`Remove ${option.name}`} aria-label={`Remove ${option.name}`} onClick={() => change({ ...definition, options: definition.options.filter((_, at) => at !== index) })}><Trash2 size={16} /></button></div>
            <SourcePicker {...picker} spending label={option.name} value={option} onChange={selection => change({ ...definition, options: definition.options.map((item, at) => at === index ? { ...item, ...selection, dimension_filter: selection.dimension_filter } : item) })} />
            {!extra && <details><summary>Spending limits (optional)</summary><div className="grid gap-4 pt-3 sm:grid-cols-2">{(["minimum", "maximum"] as const).map(bound => <label key={bound}>{bound === "minimum" ? "Minimum" : "Maximum"} for the entire plan<input type="number" min={0} step="0.01" value={option[bound] ?? ""} onChange={event => change({ ...definition, options: definition.options.map((item, at) => at === index ? { ...item, [bound]: event.target.value === "" ? undefined : Number(event.target.value) } : item) })} /></label>)}</div></details>}
          </div>)}
          <button type="button" disabled={definition.options.length >= 6} className="mt-4" onClick={() => change({ ...definition, options: [...definition.options, { ...newSource(), name: `Option ${definition.options.length + 1}` }] })}><Plus size={16} />Add spending option</button>
        </section>
        <section className="border-t pt-5"><h2>Other business influences</h2>
          {definition.controls.map((control, index) => <div key={index} className="space-y-3 border-b py-4"><SourcePicker {...picker} label={`Business influence ${index + 1}`} value={control} onChange={selection => change({ ...definition, controls: definition.controls.map((item, at) => at === index ? selection : item) })} /><button type="button" title="Remove business influence" aria-label={`Remove business influence ${index + 1}`} onClick={() => change({ ...definition, controls: definition.controls.filter((_, at) => at !== index) })}><Trash2 size={16} /></button></div>)}
          <button type="button" disabled={definition.controls.length >= 3} onClick={() => change({ ...definition, controls: [...definition.controls, newSource()] })}><Plus size={16} />Add business influence</button>
        </section>
        <div className="space-y-3 border-t pt-5">
          <label className={styles.check}><input type="checkbox" checked={definition.comparable_spend_confirmed} onChange={event => change({ ...definition, comparable_spend_confirmed: event.target.checked })} />These spending options do not overlap.</label>
          <label className={styles.check}><input type="checkbox" checked={definition.business_context_confirmed} onChange={event => change({ ...definition, business_context_confirmed: event.target.checked })} />I have considered other influences, such as promotions and availability. Any added context is not itself a result of this spending.</label>
        </div>
      </fieldset>
      {setupIssue && <p id="budget-setup-issue" role="status" className="py-3 text-sm text-gray-600">{setupIssue}</p>}
      <div className="flex flex-wrap items-center gap-3 border-t py-5"><button className={styles.primary} disabled={busy || Boolean(setupIssue)} aria-describedby={setupIssue ? "budget-setup-issue" : undefined} type="submit">{busy ? <LoaderCircle className="animate-spin" size={16} /> : <Play size={16} />}{result ? "Refresh preview" : jobId ? "Resume preview" : "Preview budget"}</button>
        {busy && <><span role="status">{analysisPhaseLabel(phase)}</span><button type="button" onClick={() => { active.current?.abort(); pending.current = false; requestKey.current = null; setBusy(false); if (jobId) void request(`/jobs/${jobId}`, { method: "DELETE" }).catch(failure => { if (mounted.current) setError(failure.message) }); setJobId(null) }}><X size={16} />Cancel</button></>}
      </div>
    </form>}
    {step === 1 && result && result.status !== "ready" && <section className="space-y-5 py-6"><h2>{extra ? "No spending increase suggested" : "More evidence needed"}</h2>
      {extra && <ExtraSpendingResults result={result} />}
      <SpendingBreakdown result={result} />
      {result.history && <p>{result.history.weeks} shared weeks: {result.history.start} to {result.history.end}.</p>}
      <ul className="list-disc space-y-3 pl-5">{[...result.checks, ...result.limitations].map(check => <li key={check}>{check}</li>)}</ul>
      {!extra && result.definition.outcome_goal != null && <p>There is not enough evidence to say whether this budget could reach your goal.</p>}
      <p>No budget changes have been made.</p>
      {!archivedResult && <button onClick={() => setStep(0)}><ArrowLeft size={16} />Edit setup</button>}
    </section>}
    {step === 1 && result?.status === "ready" && <section className="space-y-6 py-6">
      <div><div className="flex flex-wrap items-center gap-3"><h2 className="min-w-0 break-words">{result.definition.name}</h2>
        {canSave && !archivedResult && !forecastGoal && <EditResultName key={result.plan_id || jobId} label="Plan name" name={result.definition.name} disabled={busy}
          onSave={name => action(async () => {
            const renamed = result.plan_id
              ? await request<BudgetResult>(`/${encodeURIComponent(result.plan_id)}/name`, { method: "PATCH", body: JSON.stringify({ name }) })
              : { ...result, definition: { ...result.definition, name } }
            if (mounted.current) {
              setResult(renamed); setDefinition(current => ({ ...current, name: renamed.definition.name }))
              setSaved(current => ({ ...current, plans: current.plans.map(item => item.plan_id === renamed.plan_id
                ? { ...item, name: renamed.definition.name } : item) }))
            }
          }, true)} />}
      </div><p>{result.definition.weeks} {result.definition.weeks === 1 ? "week" : "weeks"} from {result.definition.start_date} / {result.definition.budget != null
        ? `${amount(result.definition.budget, result.definition.currency)} ${extra ? "extra spending limit" : "total"}` : "5%, 10%, and 20% increases"}</p>
        <p className="mt-2 text-sm text-gray-600">{result.plan_id ? "Saved estimate" : "Preview calculated"}: {result.generated_at?.slice(0, 10)}{result.outcome?.dataset_label ? ` / Result: ${result.outcome.dataset_label} / ${result.outcome.label}` : ""}</p></div>
      {extra ? <ExtraSpendingResults result={result} /> : <><div className="grid gap-6 border-y py-5 lg:grid-cols-2"><div><h3>Estimated additional {result.outcome?.label || "result"}</h3><p className="text-2xl font-semibold text-emerald-700">{amount(result.estimate!.additional_result, result.outcome?.currency)}</p><p>Model range: {amount(result.estimate!.lower, result.outcome?.currency)} to {amount(result.estimate!.upper, result.outcome?.currency)}</p></div><p>Compared with keeping the recent spending mix at the same total budget. This is a candidate for a measured test, not a guaranteed improvement.</p></div>
      {result.estimate?.usual_result != null && result.estimate.suggested_result != null && <div>
        <h3>Expected {result.outcome?.label || "result"} for the whole plan</h3>
        <dl className="mt-3 flex flex-wrap gap-x-10 gap-y-2">
          <div><dt>Keep the recent split</dt><dd>{amount(result.estimate.usual_result, result.outcome?.currency)}</dd></div>
          <div><dt>Test the suggested split</dt><dd>{amount(result.estimate.suggested_result, result.outcome?.currency)}</dd></div>
          {result.definition.outcome_goal != null && <div><dt>Your goal</dt><dd>{amount(result.definition.outcome_goal, result.outcome?.currency)}</dd></div>}
        </dl>
        {result.definition.outcome_goal != null && <p className="mt-3">{result.estimate.suggested_result < result.definition.outcome_goal
          ? `Even with the suggested split, the estimate is ${amount(result.definition.outcome_goal - result.estimate.suggested_result, result.outcome?.currency)} short of your goal.`
          : "The suggested split is estimated to reach your goal. Check the actual result after the test."}</p>}
      </div>}
      <div className="flex flex-wrap gap-5 text-sm"><span><i className="mr-2 inline-block h-3 w-3 bg-gray-400" />Recent mix at this budget</span><span><i className="mr-2 inline-block h-3 w-3 bg-emerald-600" />Suggested test</span></div>
      {result.allocations.map(item => <div key={item.name} className="space-y-2">
        <h3>{item.name}</h3>
        {(["current", "suggested"] as const).map(kind => <div key={kind} className="grid grid-cols-[minmax(0,1fr)_8rem] items-center gap-3">
          <MetricBar value={item[kind]} max={result.definition.budget ?? 0} color={kind === "current" ? "var(--color-gray-400)" : "var(--color-emerald-600)"} height={16} />
          <span className="text-right text-sm"><span className="sr-only">{kind === "current" ? "Recent mix at this budget: " : "Suggested test: "}</span>{amount(item[kind], result.definition.currency)}</span>
        </div>)}
        <p className="text-sm">{item.suggested === item.current ? "Keep this amount unchanged" :
          `${item.suggested > item.current ? "Increase" : "Decrease"} by ${amount(Math.abs(item.suggested - item.current), result.definition.currency)}${item.current > 0 ? ` (${(100 * Math.abs(item.suggested - item.current) / item.current).toFixed(1)}%)` : ""} vs. the recent mix at this budget`}</p>
        {item.recent_spend != null && <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-gray-600">
          <div><dt>Actual spend (8-week average scaled to this plan)</dt><dd className="font-medium text-gray-900">{amount(item.recent_spend, result.definition.currency)}</dd></div>
          <div><dt>Allowed range (up to 20% above or below actual)</dt><dd className="font-medium text-gray-900">{amount(item.minimum, result.definition.currency)} to {amount(item.maximum, result.definition.currency)}</dd></div>
        </dl>}
        {item.reason && <p className="text-sm text-gray-600">{item.reason}</p>}
      </div>)}</>}
      <SpendingBreakdown result={result} />
      <p className="break-words text-sm leading-6"><strong>Review the test: </strong>
        Record actual spending and {result.outcome?.label || result.definition.outcome.metric_key} for the {result.definition.weeks}-week plan starting {result.definition.start_date}.
        Compare with an unchanged group over the same dates. Check costs and your minimum acceptable result before continuing.
      </p>
      <details className="border-t pt-5"><summary>What this estimate is based on</summary>{result.history && <p className="my-2">{result.history.weeks} shared weeks: {result.history.start} to {result.history.end}.</p>}<ul className="list-disc space-y-2 pl-5">{[...result.checks, ...result.limitations].map(text => <li key={text}>{text}</li>)}</ul></details>
      {!archivedResult && <div className="flex flex-wrap gap-3 border-t pt-5">
        <button disabled={busy} onClick={() => setStep(0)}><ArrowLeft size={16} />Edit setup</button>
        {!forecastGoal && canSave && !result.plan_id && <button className={styles.primary} disabled={busy || !jobId} onClick={() => void action(async () => { await savePlan() })}><Save size={16} />Save plan</button>}
        {result.plan_id && <span className="flex items-center gap-2 text-emerald-800"><Check size={16} />Saved</span>}
        {result.decision_id ? <Link href={`/decisions/${result.decision_id}`}>Open decision</Link> : canDecide && (result.plan_id || (forecastGoal && canSave && jobId)) && !decision && <button disabled={busy} onClick={() => {
          const { definition: plan } = result
          const end = new Date(plan.start_date + "T00:00:00Z")
          end.setUTCDate(end.getUTCDate() + plan.weeks * 7)
          const chosen = recommendedScenario(result)
          const outcomeLabel = result.outcome?.label || plan.outcome.metric_key
          const expected = chosen?.increase_pct != null ? `Compare actual ${outcomeLabel} with the modeled result of ${amount(chosen.suggested_result, result.outcome?.currency)} over the test period.`
            : plan.outcome_goal == null ? "" : `Reach ${amount(plan.outcome_goal, result.outcome?.currency)} in ${outcomeLabel} over the plan period.`
          setDecision({ title: `${plan.name.slice(0, 120)}: spending test`, action: chosen ? `Increase ${chosen.name} by ${amount(chosen.extra, plan.currency)} to ${amount(chosen.suggested, plan.currency)} for the plan period. Keep other spending unchanged.` : `Test this spending split: ${result.allocations.map(item => item.name + ": " + amount(item.suggested, plan.currency)).join("; ")}.`,
            expected_outcome: expected, review_date: end.toISOString().slice(0, 10) })
        }}><Target size={16} />Create Decision</button>}
      </div>}
      {decision && canDecide && <form aria-label="Spending test decision" className="space-y-4 border-t pt-5" onSubmit={event => { event.preventDefault(); void action(async () => {
        const plan = await savePlan()
        if (!mounted.current) return
        const data = plan.decision_id ? plan : await request<{ decision_id: number }>(`/${plan.plan_id}/decision`, { method: "POST", body: JSON.stringify(decision) })
        if (mounted.current) { setResult({ ...plan, decision_id: data.decision_id }); setDecision(null) }
      }) }}><h3>Create Decision</h3>
        <fieldset disabled={busy} className="space-y-4"><label>Decision name<input required maxLength={200} value={decision.title} onChange={event => setDecision({ ...decision, title: event.target.value })} /></label>
          <label>Action to take<textarea required minLength={8} maxLength={5000} value={decision.action} onChange={event => setDecision({ ...decision, action: event.target.value })} /></label>
          <label>Expected result<textarea required minLength={8} maxLength={3000} value={decision.expected_outcome} onChange={event => setDecision({ ...decision, expected_outcome: event.target.value })} /></label>
          <label>Review date<input required type="date" value={decision.review_date} onChange={event => setDecision({ ...decision, review_date: event.target.value })} /></label>
          <div className="flex gap-3"><button className={styles.primary} type="submit"><Target size={16} />Create Decision</button><button type="button" onClick={() => setDecision(null)}><X size={16} />Cancel</button></div>
        </fieldset></form>}
    </section>}
  </div>
}
