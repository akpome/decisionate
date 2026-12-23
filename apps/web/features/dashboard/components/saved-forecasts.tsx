"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"
import { ArrowLeft, Save, Trash2 } from "lucide-react"
import { SearchableSelect } from "@/components/searchable-select"
import { EditResultName } from "@/features/reports/edit-result-name"
import type { BudgetResult } from "@/features/budget-planner/types"
import { correlationRequest, type DashboardAggregation, type DashboardValueAggregation, type ForecastPeriodFilter, type ForecastResponse } from "@/lib/api"

type ForecastEntry = { forecast_id: string; name: string; created_at: string }
export type SavedForecast = ForecastEntry & {
  forecast: ForecastResponse
  setup: { start_date: string | null; period_filter: ForecastPeriodFilter; aggregation: DashboardAggregation; aggregation_type: DashboardValueAggregation; seasonal_business: boolean }
  spending_test: BudgetResult | null
  source_names?: Record<string, string>
}
type History = { forecasts: ForecastEntry[]; next_offset: number | null }
const path = "/saved-forecasts"
const command = "inline-flex min-h-10 items-center gap-2 rounded-md border px-3 py-2 text-sm font-medium disabled:opacity-50"

export function formatSavedForecastDate(value: string) {
  return new Date(value).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })
}

// The history selector and save footer share one workspace-scoped request state.
// Render them at their respective positions in the forecast workflow.
export function SavedForecasts({ userId, workspaceId, canSave, preview, saved, onOpen, children }: {
  userId: string; workspaceId?: string; canSave: boolean
  preview?: { name: string; token: string; spendingJob?: string }
  saved: SavedForecast | null; onOpen: (result: SavedForecast | null) => void
  children: (historyPanel: ReactNode, savePanel: ReactNode) => ReactNode
}) {
  const [history, setHistory] = useState<History>({ forecasts: [], next_offset: null })
  const [name, setName] = useState<string | null>(null)
  const [error, setError] = useState("")
  const [message, setMessage] = useState("")
  const [statusArea, setStatusArea] = useState<"history" | "save">("history")
  const [busy, setBusy] = useState(false)
  const active = useRef<AbortController | null>(null)
  const start = () => {
    active.current?.abort()
    const controller = new AbortController()
    active.current = controller
    return controller
  }
  useEffect(() => {
    if (!userId) return
    const controller = new AbortController()
    active.current = controller
    void correlationRequest<History>(userId, path, { signal: controller.signal }, workspaceId).then(data => {
      if (!controller.signal.aborted) setHistory(data)
    }).catch(() => { if (!controller.signal.aborted) setError("Saved forecasts could not be loaded.") })
    return () => active.current?.abort()
  }, [userId, workspaceId])

  async function run(action: (signal: AbortSignal) => Promise<void>, area: "history" | "save" = "history", inlineError = false) {
    const controller = start()
    setBusy(true); setError(""); setMessage(""); setStatusArea(area)
    try { await action(controller.signal) }
    catch (failure) {
      if (inlineError) throw failure
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Could not complete the forecast request.")
    } finally { if (!controller.signal.aborted) setBusy(false) }
  }
  async function loadMore(offset: number, signal: AbortSignal) {
    const data = await correlationRequest<History>(userId, `${path}?offset=${offset}`, { signal }, workspaceId)
    if (!signal.aborted) setHistory(previous => ({ ...data, forecasts: offset ? [...previous.forecasts, ...data.forecasts] : data.forecasts }))
  }

  if (!userId) return children(null, null)

  const historyPanel = <section className="mt-5 space-y-3 border-b pb-5" aria-label="Forecast history">
    <div className="flex flex-wrap items-end gap-3">
      <div className="min-w-0 flex-1 sm:max-w-lg">
        <SearchableSelect label="Saved forecasts" placeholder="Choose a saved forecast" emptyLabel="No saved forecasts found."
          options={history.forecasts.map(item => ({ value: item.forecast_id, label: `${item.name} (${formatSavedForecastDate(item.created_at)})` }))}
          value={saved?.forecast_id ?? null} disabled={busy} onChange={id => void run(async signal => {
            const data = await correlationRequest<SavedForecast>(userId, `${path}/${id}`, { signal }, workspaceId)
            if (!signal.aborted) { setName(null); onOpen(data) }
          })} footer={history.next_offset != null && <button type="button" className={command}
            onClick={() => void run(signal => loadMore(history.next_offset!, signal))}>Load more forecasts</button>} />
      </div>
      {saved ? <>
        {canSave && <EditResultName key={saved.forecast_id} name={saved.name} label="Forecast name" disabled={busy}
          onSave={name => run(async signal => {
            const entry = await correlationRequest<ForecastEntry>(userId, `${path}/${encodeURIComponent(saved.forecast_id)}/name`, {
              method: "PATCH", signal, body: JSON.stringify({ name }),
            }, workspaceId)
            if (!signal.aborted) {
              setHistory(previous => ({ ...previous, forecasts: previous.forecasts.map(item => item.forecast_id === entry.forecast_id ? entry : item) }))
              onOpen({ ...saved, ...entry })
            }
          }, "history", true)} />}
        <button className={command} type="button" disabled={busy} onClick={() => onOpen(null)}><ArrowLeft size={16} />Back to forecast setup</button>
        {canSave && <button className={command} type="button" disabled={busy} aria-label="Delete saved forecast" title="Delete saved forecast" onClick={() => {
          if (window.confirm(`Delete the saved forecast "${saved.name}"?`)) void run(async signal => {
            await correlationRequest(userId, `${path}/${saved.forecast_id}`, { method: "DELETE", signal }, workspaceId)
            if (signal.aborted) return
            setHistory(previous => ({ ...previous, forecasts: previous.forecasts.filter(item => item.forecast_id !== saved.forecast_id) }))
            onOpen(null); setMessage("Saved forecast deleted.")
            await loadMore(0, signal)
          })
        }}><Trash2 size={16} /></button>}
      </> : null}
    </div>
    {statusArea === "history" && error && <p role="alert" className="text-sm text-red-800">{error} <button type="button" className="underline" disabled={busy} onClick={() => void run(signal => loadMore(0, signal))}>Reload saved forecasts</button></p>}
    {statusArea === "history" && message && <p role="status" className="text-sm text-emerald-800">{message}</p>}
  </section>

  const savePanel = canSave && preview && !saved ? <section className="space-y-3 border-t py-5" aria-label="Save forecast">
    {name === null ? <button className={command} type="button" disabled={busy} onClick={() => setName(preview.name.slice(0, 120))}>
      <Save size={16} />{preview.spendingJob ? "Save forecast with spending test" : "Save forecast"}
    </button> : <form className="flex flex-wrap items-end gap-3" onSubmit={event => {
      event.preventDefault()
      const body = JSON.stringify({ name: name.trim(), preview_token: preview.token, spending_job_id: preview.spendingJob })
      void run(async signal => {
        const entry = await correlationRequest<ForecastEntry>(userId, path, { method: "POST", signal, body }, workspaceId)
        if (signal.aborted) return
        setName(null)
        setHistory(previous => ({ ...previous, forecasts: [entry, ...previous.forecasts],
          next_offset: previous.next_offset == null ? null : previous.next_offset + 1 }))
        setMessage(preview.spendingJob ? "Forecast and spending test saved." : "Forecast saved.")
      }, "save")
    }}>
      <label className="grid min-w-0 gap-1 text-sm">Forecast name<input className="min-h-10 rounded-md border px-3" maxLength={120} required value={name} disabled={busy} onChange={event => setName(event.target.value)} /></label>
      <button className={command} type="submit" disabled={busy || !name.trim()}><Save size={16} />{preview.spendingJob ? "Save forecast and spending test" : "Save forecast only"}</button>
      <button className={command} type="button" disabled={busy} onClick={() => setName(null)}>Cancel</button>
    </form>}
    {statusArea === "save" && error && <p role="alert" className="text-sm text-red-800">{error}</p>}
    {statusArea === "save" && message && <p role="status" className="text-sm text-emerald-800">{message}</p>}
  </section> : null

  return children(historyPanel, savePanel)
}
