import type { Selection } from "./types"

export type ForecastGoal = { outcome: Selection; outcome_goal: number; start_date: string; weeks: 1 }

export function canPlanWeek(start: string, now = new Date()) {
  const day = Date.parse(start + "T00:00:00Z")
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
  return /^\d{4}-\d\d-\d\d$/.test(start) && new Date(day).getUTCDay() === 1 && day >= today && day <= today + 28 * 86400000
}

// Only a short-lived draft moves across pages. Keep dataset IDs, segment values
// and goals out of URLs and never reuse a draft across accounts or workspaces.
const key = (user: string, workspace?: string) => "decisionate:forecast-goal:" + JSON.stringify([user, workspace || user])

export function storeForecastGoal(goal: ForecastGoal, user: string, workspace?: string) {
  window.sessionStorage.setItem(key(user, workspace), JSON.stringify({ goal, expires: Date.now() + 15 * 60000 }))
}

export function readForecastGoal(user: string, workspace?: string): ForecastGoal | undefined {
  if (typeof window === "undefined" || new URLSearchParams(window.location.search).get("from") !== "forecast") return
  try {
    const { goal, expires } = JSON.parse(window.sessionStorage.getItem(key(user, workspace)) || "{}")
    if (!(expires > Date.now()) || !canPlanWeek(goal.start_date) || goal.weeks !== 1 ||
        !Number.isFinite(goal.outcome_goal) || goal.outcome_goal <= 0 || goal.outcome_goal > 1e12) return
    const source = goal.outcome
    if (!Number.isSafeInteger(source.dataset_id) || source.dataset_id <= 0 || typeof source.metric_key !== "string" || !source.metric_key ||
        typeof source.date_column !== "string" || !source.date_column) return
    const filter = source.dimension_filter
    if (filter != null && (typeof filter.column !== "string" || !Array.isArray(filter.values) || !filter.values.length ||
        !filter.values.every((value: unknown) => value === null || typeof value === "string"))) return
    return { start_date: goal.start_date, weeks: 1, outcome_goal: goal.outcome_goal,
      outcome: { dataset_id: source.dataset_id, metric_key: source.metric_key, date_column: source.date_column, data_grain: "daily", dimension_filter: filter } }
  } catch { return }
}

export function clearForecastGoal(user: string, workspace?: string) {
  try { window.sessionStorage.removeItem(key(user, workspace)) } catch { /* Storage may be disabled. */ }
}
