import { editableDefinition, reportPreviewDefinition, type BusinessReport, type ReportDefinition } from "./types"
import { weeklyReportName } from "./default-report-name"
import { retainRelationshipRoles } from "./pair-directions"

export type WeeklySettings = {
  definition: ReportDefinition | null; enabled: boolean; reporting_timezone: string
  window: { start: string; end: string }; history_window: { start: string; end: string }
  current_report?: BusinessReport | null
}

export function weeklyAnalysisCount(tools: number, withMetrics: boolean) {
  const total = tools + Number(withMetrics)
  return total === 1 ? "1 selected analysis" : `${total} selected analyses`
}

export function weeklyDefinition(value: Partial<ReportDefinition>, history?: WeeklySettings["history_window"]): ReportDefinition {
  const base = { ...value }
  delete base.metric_targets
  // Archived snapshots or a stale API response may still contain retired kinds.
  const retired = new Set<string>(["spending", "impact"])
  const tools = (value.weekly_tools || []).filter(tool => !retired.has(tool.kind))
  delete base.weekly_tools
  const copied = value.grain && value.grain !== "weekly"
    ? { ...base, lag: undefined, pair_directions: (base.pair_directions || []).map(pair => ({ ...pair, direction: "auto" as const })) }
    : base
  return { ...editableDefinition({ ...copied, name: weeklyReportName(value.name), grain: "weekly", scope: "multi", date_range: history || value.date_range,
    include_relationships: copied.include_relationships ?? false, source_run_id: null, included_findings: null }),
    ...(value.reporting_timezone ? { reporting_timezone: value.reporting_timezone } : {}),
    ...(tools.length ? { weekly_tools: tools.map(({ kind, setup_id }) => ({ kind, setup_id })) } : {}),
    ...(value.compareMetrics === false || (value.compareMetrics === undefined && tools.length && !value.metrics?.length)
      ? { compareMetrics: false } : {}) }
}

export function weeklyPreviewDefinition(value: ReportDefinition, history?: WeeklySettings["history_window"]): ReportDefinition {
  const { relationship_roles, compareMetrics, ...base } = reportPreviewDefinition(weeklyDefinition(value, history))
  // Keep hidden selections in the draft only. A tool-only report must not query their sources.
  if (compareMetrics === false) return { ...base, scope: "multi", metrics: [], weekly_targets: [], dimension_filters: [],
    include_relationships: false, include_anomalies: false, pair_directions: [], excluded_pairs: [],
    lag: { enabled: false, minimum: 0, maximum: 0, direction: "a_leads_b" } }
  const { outcome, inputs } = retainRelationshipRoles(relationship_roles, base.metrics)
  if (!outcome || base.impact) return base
  const correlate = base.scope === "multi" && inputs.length > 0
  return { ...base, forecast_outcome: outcome, include_relationships: correlate, pair_directions: [], excluded_pairs: [],
    lag: correlate ? { ...base.lag, enabled: true, minimum: 1, direction: "a_leads_b" }
      : { enabled: false, minimum: 0, maximum: 0, direction: "a_leads_b" },
    ...(correlate ? { relationship_roles: { outcome, inputs } } : {}) }
}

export function weeklyDeliveryIssue(report: BusinessReport | null, window?: WeeklySettings["window"]) {
  if (!report?.weekly_report || !window || report.window.start !== window.start || report.window.end !== window.end) return ""
  if (report.tools_only) return report.status === "ready" ? "" : "No analysis has usable results. Check the selected setups and data before sending."
  const single = report.definition?.scope === "single"
  if (report.status === "ready" && report.dataset_count >= (single ? 1 : 2)) return ""
  const coverage = single ? "the selected dataset has no usable data" : "fewer than two datasets have usable data"
  return `This weekly report cannot be sent: ${coverage} for ${window.start} to ${window.end}. Sync or upload data for that week and preview again. Use Business Analysis for historical data.`
}
