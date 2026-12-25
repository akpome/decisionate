"use client"

import Link from "next/link"
import { useState } from "react"
import { Target, Wallet } from "lucide-react"
import type { DashboardAggregation, DashboardValueAggregation, ForecastResponse } from "@/lib/api"
import { BudgetPlanner } from "@/features/budget-planner/budget-planner"
import { ExtraSpendingResults } from "@/features/budget-planner/extra-spending-results"
import { SpendingBreakdown } from "@/features/budget-planner/result-breakdown"
import { canPlanWeek, type ForecastGoal } from "@/features/budget-planner/forecast-goal"
import { amount, type BudgetDefinition, type BudgetResult } from "@/features/budget-planner/types"
import { AnalysisActionForm } from "@/features/decisions/components/analysis-action-form"
import { createForecastDecision } from "@/features/decisions/lib/forecast-decision"
import { dimensionFilterLabel } from "@/features/datasets/components/dimension-filter"
import { sameDimensionFilter } from "../lib/use-dimension-data"

type Props = {
  data: ForecastResponse; grouping: DashboardAggregation; aggregation: DashboardValueAggregation
  userId: string; workspaceId?: string; canManage: boolean; canDecide: boolean; useWeeklyTotals: () => void
  defaultCurrency?: string
  onSpendingTestResult?: (result: BudgetResult | null, jobId?: string) => void
  completedSpendingTest?: BudgetResult | null
}
const command = "inline-flex min-h-10 items-center gap-2 rounded-md border px-3 py-2 text-sm font-medium disabled:opacity-50"
type SpendingTest = {
  launch: ForecastGoal
  draft: Pick<BudgetDefinition, "outcome" | "outcome_goal" | "start_date" | "weeks">
}

export function ForecastNextStep({ data, grouping, aggregation, userId, workspaceId, canManage, canDecide, useWeeklyTotals, onSpendingTestResult, completedSpendingTest, defaultCurrency }: Props) {
  const [goalText, setGoalText] = useState("")
  const [selected, setSelected] = useState("")
  const [spendingTest, setSpendingTest] = useState<SpendingTest>()
  const [decisionOpen, setDecisionOpen] = useState(false)
  const [decisionId, setDecisionId] = useState<number>()
  const series = data.forecast
  const name = series.value_column.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
  // Rates, costs per order and account balances aren't eligible sales totals.
  const supportsSpendingTest = /^(?:(?:total|net|gross|service|store|online|in store|retail|number of|paid) )*(?:sales|revenue|orders|order count|sales amount|sales revenue|orders count)$/.test(name)
  const weekly = grouping === "weekly" && aggregation === "sum"
  const periods = (series.forecast_periods ?? []).flatMap((date, i) => Number.isFinite(series.forecast[i]) ? [{ date, value: series.forecast[i] }] : [])
  const draft = spendingTest?.draft
  const matchesOutcome = (outcome: BudgetDefinition["outcome"]) => outcome.dataset_id === data.dataset_id
    && outcome.metric_key === series.value_column && outcome.date_column === series.date_column
    && sameDimensionFilter(outcome.dimension_filter, data.dimension_filter)
  // Only compare a spending goal with a forecast for the same week and outcome.
  const matchesForecast = !draft || (draft.weeks === 1 && matchesOutcome(draft.outcome))
  const point = !matchesForecast ? undefined : draft ? periods.find(item => item.date === draft.start_date)
    : periods.find(item => item.date === selected) ?? periods.find(item => canPlanWeek(item.date)) ?? periods[0]
  const goal = Number(draft ? draft.outcome_goal : goalText)
  const validGoal = Number.isFinite(goal) && goal > 0 && goal <= 1e12
  const canTest = supportsSpendingTest && weekly && point && canPlanWeek(point.date)
  const goalWeek = canTest && validGoal ? point.date : undefined
  const baseline = supportsSpendingTest && weekly && point ? point
    : periods.at(-1) ?? (series.summary && { date: series.summary.forecast_period, value: series.summary.forecast_value })
  const evidence = [
    `${data.file_name} / ${series.value_column}`,
    `${grouping} / ${aggregation === "avg" ? "average" : aggregation}`,
    baseline && Number.isFinite(baseline.value)
      ? `Projected result${baseline.date ? ` for period starting ${baseline.date}` : ""}: ${amount(baseline.value)}`
      : "Based on the forecast shown above",
    data.dimension_filter && dimensionFilterLabel(data.dimension_filter),
  ].filter(Boolean).join(" · ")
  const plannedReview = goalWeek ? new Date(Date.parse(goalWeek + "T00:00:00Z") + 7 * 86400000).toISOString().slice(0, 10) : undefined
  const canSave = canManage || canDecide

  if (!supportsSpendingTest && !canDecide && !decisionId) return null

  return <section aria-label="Plan your next move" className="min-w-0 space-y-5 border-t py-5">
    <h2 className="text-lg font-semibold">Plan your next move</h2>
    {supportsSpendingTest && <div className="space-y-3">
      <h3 className="font-semibold">What could extra spending change?</h3>
      {!weekly ? <button type="button" className={command} onClick={useWeeklyTotals}>Use weekly totals to test a goal</button> : point && <>
        {!spendingTest && <div className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1 text-sm">Week starting<select className="h-10 rounded-md border px-2" value={point.date}
            onChange={event => { setSelected(event.target.value); setGoalText(""); onSpendingTestResult?.(null) }}>
            {periods.map(item => <option key={item.date}>{item.date}</option>)}</select></label>
          <label className="grid min-w-0 gap-1 text-sm">Weekly goal for {name} (optional)<input className="h-10 min-w-0 rounded-md border px-2" type="number" min="0" max="1000000000000" step="any"
            value={goalText} onChange={event => { setGoalText(event.target.value); onSpendingTestResult?.(null) }} /></label>
        </div>}
        <p aria-live="polite" className="break-words text-sm">Forecast for the week starting {point.date}: <strong>{amount(point.value)}</strong>{validGoal && (goal > point.value
          ? `. You need ${amount(goal - point.value)} more to reach your goal of ${amount(goal)}.` : `. The forecast already meets your goal of ${amount(goal)}.`)}</p>
        {!spendingTest && (canTest ? <button type="button" className={command} disabled={goalText !== "" && !validGoal} onClick={() => {
          const launch: ForecastGoal = { outcome: { dataset_id: data.dataset_id, metric_key: series.value_column, date_column: series.date_column,
            dimension_filter: data.dimension_filter ?? undefined, data_grain: "daily" }, outcome_goal: validGoal ? goal : undefined, start_date: point.date, weeks: 1, mode: "extra_spending" }
          setSpendingTest({ launch, draft: launch })
          onSpendingTestResult?.(null)
        }}><Wallet size={16} />Test extra spending</button> : <p className="text-sm">Spending tests start on a Monday within the next four weeks. Choose an upcoming forecast week or update your dataset.</p>)}
      </>}
    </div>}

    {decisionId ? <p role="status" className="text-sm">Decision created. <Link className="underline" href={`/decisions/${decisionId}`}>Open decision</Link></p>
      : canDecide && !decisionOpen && <button type="button" className={command} onClick={() => setDecisionOpen(true)}><Target size={16} />Create a decision from this forecast</button>}
    {canDecide && decisionOpen && <AnalysisActionForm evidence={evidence}
      examples={["For example, add one Saturday shift.", "For example, reach 120 orders next week."]}
      initial={goalWeek ? { expected_outcome: `Reach ${amount(goal)} for ${name} in the week starting ${goalWeek}.`, planned_start_date: goalWeek, review_date: plannedReview } : undefined}
      onCancel={() => setDecisionOpen(false)} onSave={async draft => {
        const saved = await createForecastDecision(data, evidence, draft, userId, workspaceId)
        setDecisionId(saved.id); setDecisionOpen(false)
      }} />}

    {spendingTest && <section aria-label="Spending test" className="border-t pt-5">
      <BudgetPlanner forecastGoal={spendingTest.launch} userId={userId} workspaceId={workspaceId} canSave={canSave} canDecide={canDecide}
        defaultCurrency={defaultCurrency}
        onDefinitionChange={next => setSpendingTest(current => current && { ...current, draft: next })}
        onPreviewChange={(result, jobId) => onSpendingTestResult?.(result && matchesOutcome(result.definition.outcome) ? result : null, jobId)} />
      <button type="button" className={command} onClick={() => {
        if (point) {
          setSelected(point.date)
          setGoalText(validGoal ? String(goal) : "")
        }
        setSpendingTest(undefined)
      }}>Close spending test</button>
    </section>}
    {!spendingTest && completedSpendingTest && matchesOutcome(completedSpendingTest.definition.outcome) && <details className="border-t pt-4">
      <summary className="cursor-pointer text-sm font-medium">Review completed spending test</summary>
      <ExtraSpendingResults result={completedSpendingTest} />
      <SpendingBreakdown result={completedSpendingTest} />
    </details>}
  </section>
}
