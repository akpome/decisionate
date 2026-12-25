"use client"

import { useEffect, useState } from "react"
import { ExternalLink, RefreshCw } from "lucide-react"
import { correlationRequest } from "@/lib/api"
import { performancePath, toolLabels } from "@/features/performance/types"
import type { ReportDefinition, WeeklyTool } from "./types"
import { reportHistoryQuery } from "./report-navigation"

type Saved = { name: string; created_at: string }
type History = {
  forecasts?: (Saved & { forecast_id: string })[]
  analyses?: (Saved & { analysis_id: string })[]
  next_offset: number | null
}
type Choice = Saved & { id: string }
type Workspace = { userId: string; workspaceId?: string }
type Kind = WeeklyTool["kind"] | "metrics"
const labels = { ...toolLabels, forecast: "Forecasts", metrics: "Performance Insights" }
const kinds = ["forecast", ...Object.keys(toolLabels)] as WeeklyTool["kind"][]

async function choices({ userId, workspaceId }: Workspace, kind: Kind, signal: AbortSignal) {
  if (kind === "metrics") {
    const reports = await correlationRequest<(Saved & { report_id: string })[]>(
      userId, "/business-reports?" + reportHistoryQuery(), { signal }, workspaceId)
    return reports.map(item => ({ ...item, id: item.report_id }))
  }
  const results: Choice[] = []
  let offset: number | null = 0
  while (offset !== null) {
    const path = kind === "forecast" ? "/saved-forecasts?offset=" : "/performance-analyses?kind=" + kind + "&offset="
    const page: History = await correlationRequest<History>(userId, path + offset, { signal }, workspaceId)
    if (kind === "forecast") {
      for (const item of page.forecasts || []) results.push({ ...item, id: item.forecast_id })
    } else {
      for (const item of page.analyses || []) results.push({ ...item, id: item.analysis_id })
    }
    offset = page.next_offset !== null && page.next_offset > offset ? page.next_offset : null
  }
  return results
}

function SavedSetup({ userId, workspaceId, kind, setup_id, existingMetrics, onChange }: Workspace & {
  kind: Kind; setup_id: string; existingMetrics?: boolean; onChange: (id: string) => void
}) {
  const [items, setItems] = useState<Choice[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [reload, setReload] = useState(0)
  const metrics = kind === "metrics"
  const path = metrics ? "/business-analysis" : kind === "forecast" ? "/business-analysis/forecasts" : performancePath(kind)
  useEffect(() => {
    const controller = new AbortController()
    choices({ userId, workspaceId }, kind, controller.signal)
      .then(rows => { if (!controller.signal.aborted) setItems(rows) })
      .catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [kind, userId, workspaceId, reload])
  const missing = setup_id && items && !items.some(item => item.id === setup_id)
  const placeholder = failed ? "Could not load reports" : !items ? "Loading..." : items.length ? "Choose saved report" : "No saved reports"
  return <div className="grid min-w-0 items-center gap-2 text-sm sm:grid-cols-[11rem_minmax(0,1fr)_auto]">
    <label htmlFor={"weekly-" + kind} className="font-medium">{labels[kind]}</label>
    <select id={"weekly-" + kind} aria-label={labels[kind] + " saved report"} required={!existingMetrics} value={setup_id}
      disabled={!items?.length} onChange={event => onChange(event.target.value)}
      className="h-10 w-full min-w-0 truncate rounded-md border border-gray-300 bg-white px-3 disabled:text-gray-600">
      <option value="" disabled={Boolean(existingMetrics)}>{existingMetrics ? "Existing weekly metrics" : placeholder}</option>
      {setup_id && (!items || missing) && <option value={setup_id}>{items ? "Saved report unavailable" : failed ? "Could not load report" : "Loading saved report..."}</option>}
      {items?.map(item => <option key={item.id} value={item.id}>{item.name} / Saved {new Date(item.created_at).toLocaleString()}</option>)}
    </select>
    <div className="flex items-center gap-3">
      <a className="inline-flex items-center gap-1 text-blue-700 underline" href={path} target="_blank" rel="noopener noreferrer">
        Open tool <ExternalLink size={14} aria-hidden="true" /></a>
      <button type="button" className="flex h-9 w-9 items-center justify-center rounded-md border border-gray-200 hover:bg-gray-50"
        title={"Reload " + labels[kind] + " reports"} aria-label={"Reload " + labels[kind] + " reports"}
        onClick={() => { setItems(null); setFailed(false); setReload(value => value + 1) }}><RefreshCw size={15} /></button>
    </div>
  </div>
}

export function WeeklyTools({ userId, workspaceId, definition, edit, onImportPerformance }: Workspace & {
  definition: ReportDefinition; edit: (patch: Partial<ReportDefinition>) => void; onImportPerformance: (id: string) => void
}) {
  const tools = definition.weekly_tools || []
  return <section aria-label="Weekly analyses" className="min-w-0 space-y-4">
    <h2 className="text-base font-semibold">Analyses to include</h2>
    <div className="grid gap-x-5 gap-y-2 text-sm @min-[24rem]:grid-cols-2 @min-[42rem]:grid-cols-3">
      <label className="flex min-h-8 items-center gap-2">
        <input type="checkbox" className="h-4 w-4" checked={definition.compareMetrics !== false}
          onChange={event => edit({ compareMetrics: event.target.checked })} />Performance Insights
      </label>
      {kinds.map(kind => <label key={kind} className="flex min-h-8 items-center gap-2">
        <input type="checkbox" className="h-4 w-4" checked={tools.some(tool => tool.kind === kind)}
          onChange={event => edit({ weekly_tools: event.target.checked
            ? [...tools, { kind, setup_id: "" }] : tools.filter(item => item.kind !== kind) })} />{labels[kind]}
      </label>)}
    </div>
    {(tools.length > 0 || definition.compareMetrics !== false) && <div className="min-w-0 space-y-3 border-t border-gray-200 pt-4">
      <h3 className="text-sm font-semibold">Saved reports</h3>
      {definition.compareMetrics !== false && <SavedSetup key="metrics" userId={userId} workspaceId={workspaceId}
        kind="metrics" setup_id={definition.weekly_performance_report_id || ""}
        existingMetrics={!definition.weekly_performance_report_id && definition.metrics.length > 0}
        onChange={onImportPerformance} />}
      {tools.map(tool => <SavedSetup key={tool.kind} userId={userId} workspaceId={workspaceId} {...tool}
        onChange={setup_id => edit({ weekly_tools: tools.map(item => item.kind === tool.kind ? { ...item, setup_id } : item) })} />)}
    </div>}
  </section>
}
