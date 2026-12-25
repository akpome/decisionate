import { editableDefinition, reportPreviewDefinition, type BusinessReport, type ReportDefinition } from "./types"
import { weeklyReportName } from "./default-report-name"
import { retainRelationshipRoles } from "./pair-directions"

export type WeeklySettings = {
  definition: ReportDefinition | null; enabled: boolean; reporting_timezone: string
  window: { start: string; end: string }; history_window: { start: string; end: string }
  current_report?: BusinessReport | null
  available_timezones?: string[]
  timezone_week_ends?: Record<string, string>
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
    ...(value.weekly_performance_report_id ? { weekly_performance_report_id: value.weekly_performance_report_id } : {}),
    ...(tools.length ? { weekly_tools: tools.map(({ kind, setup_id }) => ({ kind, setup_id })) } : {}),
    // Saved weekly setups can predate the saved Performance Insights selector.
    ...(value.compareMetrics === false || (value.compareMetrics === undefined && !value.metrics?.length)
      ? { compareMetrics: false } : {}) }
}

// Import the analysis configuration, not its historical results or one-off targets.
// The current weekly template remains independent of the saved report and its dates.
export function importWeeklyPerformanceReport(current: ReportDefinition, source: BusinessReport, history?: WeeklySettings["history_window"]): ReportDefinition {
  if (!source.report_id || source.weekly_report || source.definition.impact) throw new Error("Choose a saved Performance Insights report.")
  return weeklyDefinition({
    ...source.definition, name: current.name, business_question: current.business_question,
    weekly_targets: current.weekly_targets, weekly_tools: current.weekly_tools,
    reporting_timezone: current.reporting_timezone, compareMetrics: true,
    weekly_performance_report_id: source.report_id,
  }, history || current.date_range)
}

export function weeklyPreviewDefinition(value: ReportDefinition, history?: WeeklySettings["history_window"]): ReportDefinition {
  const { relationship_roles, compareMetrics, weekly_performance_report_id, ...base } = reportPreviewDefinition(weeklyDefinition(value, history))
  // Keep hidden selections in the draft only. A tool-only report must not query their sources.
  if (compareMetrics === false) return { ...base, scope: "multi", metrics: [], weekly_targets: [], dimension_filters: [],
    include_relationships: false, include_anomalies: false, pair_directions: [], excluded_pairs: [],
    lag: { enabled: false, minimum: 0, maximum: 0, direction: "a_leads_b" } }
  const { outcome, inputs } = retainRelationshipRoles(relationship_roles, base.metrics)
  const provenance = weekly_performance_report_id && base.metrics.length ? { weekly_performance_report_id } : {}
  if (!outcome || base.impact) return { ...base, ...provenance }
  const correlate = base.scope === "multi" && inputs.length > 0
  return { ...base, ...provenance, include_relationships: correlate, pair_directions: [], excluded_pairs: [],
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
