import type { Selection } from "./types"

export type ForecastGoal = { outcome: Selection; outcome_goal?: number; start_date: string; weeks: 1; mode?: "extra_spending" | "fixed_split" }

export function canPlanWeek(start: string, now = new Date()) {
  const day = Date.parse(start + "T00:00:00Z")
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
  return /^\d{4}-\d\d-\d\d$/.test(start) && new Date(day).getUTCDay() === 1 && day >= today && day <= today + 28 * 86400000
}
