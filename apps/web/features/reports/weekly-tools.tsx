"use client"

import { useEffect, useState } from "react"
import { ExternalLink, RefreshCw } from "lucide-react"
import { correlationRequest } from "@/lib/api"
import { performancePath, toolLabels } from "@/features/performance/types"
import type { ReportDefinition, WeeklyTool } from "./types"

type Saved = { name: string; created_at: string }
type History = {
  plans?: (Saved & { plan_id: string })[]
  analyses?: (Saved & { analysis_id: string })[]
  next_offset: number | null
}
type Choice = Saved & { id: string }
type Workspace = { userId: string; workspaceId?: string }
const labels = { ...toolLabels, spending: "Spending Tests", impact: "Business impact" }
const kinds = Object.keys(labels) as WeeklyTool["kind"][]

async function choices({ userId, workspaceId }: Workspace, kind: WeeklyTool["kind"], signal: AbortSignal) {
  if (kind === "impact") {
    const reports = await correlationRequest<(Saved & { report_id: string })[]>(userId,
      "/business-reports?workflow=instant&analysis_type=impact", { signal }, workspaceId)
    return reports.map(item => ({ ...item, id: item.report_id }))
  }
  const results: Choice[] = []
  let offset: number | null = 0
  while (offset !== null) {
    const path = kind === "spending" ? "/budget-plans?offset=" : "/performance-analyses?kind=" + kind + "&offset="
    const page: History = await correlationRequest<History>(userId, path + offset, { signal }, workspaceId)
    for (const item of page.plans || []) results.push({ ...item, id: item.plan_id })
    for (const item of page.analyses || []) results.push({ ...item, id: item.analysis_id })
    offset = page.next_offset !== null && page.next_offset > offset ? page.next_offset : null
  }
  return results
}

function SavedSetup({ userId, workspaceId, tool, onChange }: Workspace & { tool: WeeklyTool; onChange: (id: string) => void }) {
  const { kind, setup_id } = tool
  const [items, setItems] = useState<Choice[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [reload, setReload] = useState(0)
  const path = kind === "spending" ? "/budget-planner" : kind === "impact" ? "/business-analysis/impact" : performancePath(kind)
  useEffect(() => {
    const controller = new AbortController()
    choices({ userId, workspaceId }, kind, controller.signal)
      .then(rows => { if (!controller.signal.aborted) setItems(rows) })
      .catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [kind, userId, workspaceId, reload])
  const missing = setup_id && items && !items.some(item => item.id === setup_id)
  const placeholder = failed ? "Could not load setups" : !items ? "Loading..." : items.length ? "Choose saved setup" : "No saved setup"
  return <div className="grid min-w-0 items-center gap-2 text-sm sm:grid-cols-[11rem_minmax(0,1fr)_auto]">
    <label htmlFor={"weekly-" + kind} className="font-medium">{labels[kind]}</label>
    <select id={"weekly-" + kind} aria-label={labels[kind] + " saved setup"} required value={setup_id}
      disabled={!items?.length} onChange={event => onChange(event.target.value)}
      className="h-10 w-full min-w-0 truncate rounded-md border border-gray-300 bg-white px-3 disabled:text-gray-600">
      <option value="">{placeholder}</option>
      {missing && <option value={setup_id}>Saved setup unavailable</option>}
      {items?.map(item => <option key={item.id} value={item.id}>{item.name} / Saved {new Date(item.created_at).toLocaleString()}</option>)}
    </select>
    <div className="flex items-center gap-3">
      <a className="inline-flex items-center gap-1 text-blue-700 underline" href={path} target="_blank" rel="noopener noreferrer">
        Open tool <ExternalLink size={14} aria-hidden="true" /></a>
      <button type="button" className="flex h-9 w-9 items-center justify-center rounded-md border border-gray-200 hover:bg-gray-50"
        title={"Reload " + labels[kind] + " setups"} aria-label={"Reload " + labels[kind] + " setups"}
        onClick={() => { setItems(null); setFailed(false); setReload(value => value + 1) }}><RefreshCw size={15} /></button>
    </div>
  </div>
}

export function WeeklyTools({ userId, workspaceId, definition, edit }: Workspace & {
  definition: ReportDefinition; edit: (patch: Partial<ReportDefinition>) => void
}) {
  const tools = definition.weekly_tools || []
  return <section aria-label="Weekly analyses" className="min-w-0 space-y-4">
    <h2 className="text-base font-semibold">Analyses to include</h2>
    <div className="grid gap-x-5 gap-y-2 text-sm @min-[24rem]:grid-cols-2 @min-[42rem]:grid-cols-3">
      <label className="flex min-h-8 items-center gap-2">
        <input type="checkbox" className="h-4 w-4" checked={definition.compareMetrics !== false}
          onChange={event => edit({ compareMetrics: event.target.checked })} />Compare metrics
      </label>
      {kinds.map(kind => <label key={kind} className="flex min-h-8 items-center gap-2">
        <input type="checkbox" className="h-4 w-4" checked={tools.some(tool => tool.kind === kind)}
          onChange={event => edit({ weekly_tools: event.target.checked
            ? [...tools, { kind, setup_id: "" }] : tools.filter(item => item.kind !== kind) })} />{labels[kind]}
      </label>)}
    </div>
    {tools.length > 0 && <div className="min-w-0 space-y-3 border-t border-gray-200 pt-4">
      <h3 className="text-sm font-semibold">Saved setups</h3>
      {tools.map(tool => <SavedSetup key={tool.kind} userId={userId} workspaceId={workspaceId} tool={tool}
        onChange={setup_id => edit({ weekly_tools: tools.map(item => item.kind === tool.kind ? { ...item, setup_id } : item) })} />)}
    </div>}
  </section>
}
