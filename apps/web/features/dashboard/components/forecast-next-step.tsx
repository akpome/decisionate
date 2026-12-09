"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useState } from "react"
import { ArrowRight } from "lucide-react"
import type { DashboardAggregation, DashboardValueAggregation, ForecastResponse } from "@/lib/api"
import { canPlanWeek, storeForecastGoal } from "@/features/budget-planner/forecast-goal"
import { amount } from "@/features/budget-planner/types"

type Props = { data: ForecastResponse; grouping: DashboardAggregation; aggregation: DashboardValueAggregation;
  userId: string; workspaceId?: string; useWeeklyTotals: () => void }

export function ForecastNextStep({ data, grouping, aggregation, userId, workspaceId, useWeeklyTotals }: Props) {
  const router = useRouter()
  const [goalText, setGoalText] = useState("")
  const [selected, setSelected] = useState("")
  const [storageError, setStorageError] = useState(false)
  const series = data.forecast
  const name = series.value_column.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
  if (/^(?:(?:opening|closing|ending|available|bank|cash) )*(?:cash|cash balance|bank balance)$/.test(name)) {
    return <section className="mt-5 border-t pt-4"><h3 className="font-semibold">Could cash run short?</h3>
      <p className="my-2 text-sm">Check when payments are due against the bills you need to pay.</p>
      <Link className="text-sm font-medium underline" href="/business-analysis/cash-flow">Open Cash flow planning</Link></section>
  }
  // A higher rate, cost per order or account balance is not a sales total.
  if (!/^(?:(?:total|net|gross|service|store|online|in store|retail|number of|paid) )*(?:sales|revenue|orders|order count|sales amount|sales revenue|orders count)$/.test(name)) return null
  const weekly = grouping === "weekly" && aggregation === "sum"
  const periods = (series.forecast_periods || []).map((date, i) => ({ date, value: series.forecast[i] }))
    .filter(point => Number.isFinite(point.value))
  const point = periods.find(item => item.date === selected) ?? periods.find(item => canPlanWeek(item.date)) ?? periods[0]
  if (!point) return null
  const goal = Number(goalText)
  const validGoal = Number.isFinite(goal) && goal > 0 && goal <= 1e12
  const eligible = canPlanWeek(point.date)
  const button = "inline-flex min-h-10 items-center gap-2 rounded-md border bg-white px-3 text-sm font-medium disabled:opacity-50"
  return <section className="mt-5 space-y-3 border-t pt-4">
    <h3 className="font-semibold">Could your spending split help you reach a goal?</h3>
    {!weekly ? <button type="button" className={button} onClick={useWeeklyTotals}>Use weekly totals to test a goal <ArrowRight size={16} /></button> : <>
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-sm">Week starting<select className="h-10 rounded-md border px-2" value={point.date}
          onChange={event => { setSelected(event.target.value); setGoalText(""); setStorageError(false) }}>
          {periods.map(item => <option key={item.date}>{item.date}</option>)}</select></label>
        <label className="grid gap-1 text-sm">Weekly goal for {name}<input className="h-10 rounded-md border px-2" type="number" min="0" max="1000000000000" step="any"
          value={goalText} onChange={event => setGoalText(event.target.value)} /></label>
      </div>
      <p aria-live="polite" className="text-sm">Forecast for this week: <strong>{amount(point.value)}</strong>{validGoal && (goal > point.value
        ? `. You need ${amount(goal - point.value)} more to reach your goal.` : ". The forecast already meets your goal.")}</p>
      {eligible ? <button type="button" className={button} disabled={!validGoal} onClick={() => {
        try {
          storeForecastGoal({ outcome: { dataset_id: data.dataset_id, metric_key: series.value_column, date_column: series.date_column,
            dimension_filter: data.dimension_filter ?? undefined, data_grain: "daily" }, outcome_goal: goal, start_date: point.date, weeks: 1 }, userId, workspaceId)
          router.push("/budget-planner?from=forecast")
        } catch { setStorageError(true) }
      }}>Test a spending split <ArrowRight size={16} /></button> : <p className="text-sm">Spending tests start on a Monday within the next four weeks. Choose an upcoming forecast week or update your dataset.</p>}
      {storageError && <p role="alert">Your browser could not carry the goal over. <Link className="underline" href="/budget-planner">Open Budget Allocation</Link> and enter it there.</p>}
    </>}
  </section>
}
