export function reportPagePath(weekly = false, impact = false) {
  if (weekly) return "/weekly-reports"
  if (impact) return "/business-analysis/impact"
  return "/business-analysis"
}

export function reportHistoryQuery(weekly = false, impact = false) {
  return weekly ? "workflow=weekly" : `workflow=instant&analysis_type=${impact ? "impact" : "metrics"}`
}
