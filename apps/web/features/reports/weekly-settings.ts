import { editableDefinition, type BusinessReport, type ReportDefinition } from "./types"
import { weeklyReportName } from "./default-report-name"

export type WeeklySettings = {
  definition: ReportDefinition | null; enabled: boolean; reporting_timezone: string
  window: { start: string; end: string }; history_window: { start: string; end: string }
  current_report?: BusinessReport | null
}

export function weeklyDefinition(value: Partial<ReportDefinition>, history?: WeeklySettings["history_window"]): ReportDefinition {
  const copied = value.grain && value.grain !== "weekly"
    ? { ...value, lag: undefined, pair_directions: (value.pair_directions || []).map(pair => ({ ...pair, direction: "auto" as const })) }
    : value
  return { ...editableDefinition({ ...copied, name: weeklyReportName(value.name), grain: "weekly", scope: "multi", date_range: history || value.date_range,
    source_run_id: null, included_findings: null }), ...(value.reporting_timezone ? { reporting_timezone: value.reporting_timezone } : {}) }
}

export function weeklyPreviewDefinition(value: ReportDefinition, history?: WeeklySettings["history_window"]): ReportDefinition {
  const settings = weeklyDefinition(value, history)
  if (settings.impact || new Set(settings.metrics.map(metric => metric.dataset_id)).size !== 1) return settings
  return { ...settings, scope: "single", include_relationships: false, filters: editableDefinition({}).filters,
    lag: { enabled: false, minimum: 0, maximum: 0, direction: "a_leads_b" }, pair_directions: [], excluded_pairs: [] }
}

export function weeklyDeliveryIssue(report: BusinessReport | null, window?: WeeklySettings["window"]) {
  if (!report?.weekly_report || !window || report.window.start !== window.start || report.window.end !== window.end) return ""
  const single = report.definition?.scope === "single"
  if (report.status === "ready" && report.dataset_count >= (single ? 1 : 2)) return ""
  const coverage = single ? "the selected dataset has no usable data" : "fewer than two datasets have usable data"
  return `This weekly report cannot be sent: ${coverage} for ${window.start} to ${window.end}. Sync or upload data for that week and preview again. Use Business Analysis for historical data.`
}
