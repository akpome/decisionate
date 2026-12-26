"use client"

import { FullscreenChartArea } from "@/features/dashboard/components/dashboard-chart"
import { ForecastChart } from "@/features/dashboard/components/forecast-chart"
import { formatReportValue } from "./types"
import { contributionPercent as percent, spendingShiftAdvice } from "./forecast-takeaways"
import { RevenueBreakdownView, type RevenueBreakdown } from "./revenue-breakdown"

type Metric = { id: string; label: string; dataset_label: string | null; unit: string | null; currency: string | null }
type Point = { period: string; value: number }
type ShiftSide = { id: string; before: number; after: number; percent: number; lag: number }
type SpendingShift = { status: "unavailable"; reason: string } | {
  status: "ready"; currency: string; amount: number; decrease: ShiftSide; increase: ShiftSide; outcome_change: number
}
type Regression = ({ status: "insufficient"; reason: string } | {
  status: "ready"; observations: number; validation_periods: number; error_reduction_percent: number
  spending_shift?: SpendingShift
  inputs: { metric: Metric; lag: number; lag_start?: number; share: number; scenario?: { input_change: number; input_reference: number; outcome_change: number } }[]
}) & { revenue_breakdown?: RevenueBreakdown }
export type ReportInputAnalysis = { metric: Metric; grain: string } & ({ status: "unavailable"; reason: string } | {
  status: "ready"; history_end: string; observations: number; regression?: Regression
})
// Historical snapshots may still include embedded projections.
export type ReportOutcomeForecast = { metric: Metric; grain: string } & ({ status: "unavailable"; reason: string } | {
  status: "ready"; history_end: string; observations: number; validation_periods: number
  history: Point[]; points: Point[]; recent_average: number; forecast_average: number; regression?: Regression
})

const amount = (value: number, metric: Metric) => formatReportValue(value, metric.currency)


function InputContributions({ model, outcome, period, includeActions }: { model: Regression; outcome: Metric; period: string; includeActions: boolean }) {
  const shift = includeActions && model.status === "ready" ? spendingShiftAdvice(model, outcome, period) : null
  const full = model.revenue_breakdown?.status === "ready" && model.revenue_breakdown.basis === "modeled_components"
  const evidence = model.status === "ready" && <>
    <p className="text-sm text-gray-700">Using {model.inputs.length > 1 ? "the inputs together" : "the selected input"} reduced average one-period prediction error by <strong>{percent(model.error_reduction_percent)}</strong> on {model.validation_periods} later periods, compared with using the outcome and its calendar patterns alone.</p>
    {model.inputs.length > 1 && <p className="text-sm text-gray-600"><strong>Predictive shares:</strong> These compare how useful the inputs were for improving predictions, not their contributions to revenue.</p>}
    <ul className="divide-y divide-gray-200 border-y border-gray-200">
      {model.inputs.map(({ metric, lag, lag_start, share }) => <li key={metric.id} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 py-3 text-sm">
        <div className="min-w-0 break-words"><p className="font-medium">{metric.label}</p><p className="text-xs text-gray-600">{metric.dataset_label} / Leads by {lag_start != null && lag_start !== lag ? `${lag_start} to ` : ""}{lag} {period}{lag === 1 ? "" : "s"}</p></div>
        {model.inputs.length > 1 && <span className="self-start font-semibold tabular-nums" aria-label={`${percent(share)} of modeled input contribution`}>{percent(share)}</span>}
      </li>)}
    </ul>
  </>
  return <section aria-label="Modeled input contributions" className="space-y-3 border-t border-gray-200 pt-4">
    <h4 className="text-base font-semibold">{full ? "Revenue and spending evidence" : "Modeled input contributions"}</h4>
    {model.status === "insufficient" ? <p className="text-sm text-amber-800">{model.reason} No contribution shares or spending suggestions were calculated.{model.revenue_breakdown && " No reliable revenue breakdown is available."}</p> : <>
      {model.revenue_breakdown && <RevenueBreakdownView breakdown={model.revenue_breakdown} metrics={model.inputs.map(item => item.metric)} outcome={outcome} period={period} />}
      {full ? <details className="space-y-3 text-sm"><summary className="cursor-pointer font-medium">Predictive strength and timing</summary>{evidence}</details> : evidence}
      {includeActions && model.spending_shift?.status !== "ready" && model.inputs.map(({ metric, scenario }) => scenario &&
        <p key={metric.id} className="break-words text-sm text-gray-700">Candidate test: {scenario.input_change > 0 ? "increase" : "decrease"} {metric.label} by 5%, from {amount(scenario.input_reference, metric)} to {amount(scenario.input_reference + scenario.input_change, metric)} per {period}. With the other inputs held steady, the model associates this change with about {amount(scenario.outcome_change, outcome)} more {outcome.label} in the affected {period}.</p>)}
      {shift && <div className="space-y-1 text-sm"><h5 className="font-semibold">Same-budget spending test</h5><p>{shift}</p></div>}
      {includeActions && model.spending_shift?.status !== "ready" && (model.inputs.some(item => item.scenario) ? <p className="text-sm text-gray-600">Each individual test changes only one input. Do not combine separate tests into a budget transfer. These estimates do not establish profit.</p> : <p className="text-sm text-gray-600">No small input change met the checks for a candidate test.</p>)}
      <details className="space-y-2 text-xs text-gray-600"><summary className="cursor-pointer font-medium">{model.inputs.length > 1 ? "How the shares were calculated" : "How the model was calculated"}</summary><p>Regression used {model.observations} matched periods, each input at a delay selected from earlier data, a time trend, calendar effects where supported, and the previous outcome. {model.inputs.length > 1 && "We measure how much prediction error rises when each input is left out, then divide the qualifying increases among the inputs to total 100%. Inputs that did not add independent predictive value receive zero."}</p>
        {includeActions && model.spending_shift && <p>For a spending test, the expense receiving money must have a higher predictive share and a consistently better estimated outcome per dollar. We compare one transfer at a time and show the strongest qualifying pair. We round the transfer down to whole currency units, stay within observed spending levels, and cap it at 5% of the recent average for each expense. That cap limits the test size; it is not a prediction or an optimal budget split.</p>}
      </details>
    </>}
  </section>
}

export function OutcomeForecast({ forecast, includeActions = true }: { forecast: ReportOutcomeForecast | ReportInputAnalysis; includeActions?: boolean }) {
  const { metric } = forecast
  const archived = "points" in forecast
  const title = archived ? `${metric.label} forecast` : `${metric.label}: input analysis`
  const period = forecast.grain === "daily" ? "day" : "week"
  const chart = archived ? [
    ...forecast.history.map(({ period, value }) => ({ period, historicalValue: value, forecastValue: null })),
    ...forecast.points.map(({ period, value }) => ({ period, historicalValue: null, forecastValue: value })),
  ] : []
  return <section id="report-outcome-forecast" tabIndex={-1} aria-label={title} className="min-w-0 space-y-4 border-t border-gray-200 pt-5">
    <div><h3 className="break-words text-lg font-semibold">{title}</h3>{metric.dataset_label && <p className="break-words text-xs text-gray-600">{metric.dataset_label}{(metric.currency || metric.unit) && ` / ${metric.currency || metric.unit}`}</p>}</div>
    {forecast.status === "unavailable" ? <p className="text-sm text-amber-800">{forecast.reason}</p> : <>
      {archived && <><p className="text-sm text-gray-700">The baseline projects an average of <strong>{amount(forecast.forecast_average, metric)}</strong> per {period} over {forecast.points.length} {period}s, compared with {amount(forecast.recent_average, metric)} per {period} in the last {forecast.points.length} observed {period}s. It uses history through the {period} {period === "week" ? "starting " : "of "}{forecast.history_end}, without assuming any changes to your inputs.</p>
      <figure aria-label={`${title} chart`} className="min-w-0">
        <FullscreenChartArea title={title} ariaLabel={`${title}: observed and projected values`} className="h-80 min-w-0 sm:h-96">
          <ForecastChart data={chart} weekly={forecast.grain === "weekly"} fillHeight formatValue={value => amount(value, metric)} />
        </FullscreenChartArea>
      </figure>
      <details className="space-y-2 text-sm text-gray-700"><summary className="cursor-pointer font-medium">Forecast values</summary>
        <table className="w-full max-w-md text-sm"><thead><tr className="text-left"><th scope="col" className="pb-1">{period === "week" ? "Week starting" : "Date"}</th><th scope="col" className="pb-1 text-right">Projected value</th></tr></thead><tbody>{forecast.points.map(point => <tr key={point.period} className="border-t border-gray-200"><td className="py-1">{point.period}</td><td className="py-1 text-right tabular-nums">{amount(point.value, metric)}</td></tr>)}</tbody></table>
      </details></>}
      {forecast.regression && <InputContributions model={forecast.regression} outcome={metric} period={period} includeActions={includeActions} />}
    </>}
  </section>
}
