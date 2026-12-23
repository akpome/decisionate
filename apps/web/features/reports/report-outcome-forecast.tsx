"use client"

import { FullscreenChartArea } from "@/features/dashboard/components/dashboard-chart"
import { ForecastChart } from "@/features/dashboard/components/forecast-chart"
import { formatReportValue } from "./types"
import { contributionPercent as percent, spendingShiftAdvice } from "./forecast-takeaways"

type Metric = { id: string; label: string; dataset_label: string | null; unit: string | null; currency: string | null }
type Point = { period: string; value: number }
type ShiftSide = { id: string; before: number; after: number; percent: number; lag: number }
type SpendingShift = { status: "unavailable"; reason: string } | {
  status: "ready"; currency: string; amount: number; decrease: ShiftSide; increase: ShiftSide; outcome_change: number
}
type RevenuePart = { amount: number; percent: number }
export type RevenueBreakdown = { status: "unavailable"; reason: string } | {
  status: "ready"; basis: "zero_spend" | "observed_low_spend"; matched_periods: number; expected_periods: number
  window: { start: string; end: string }; observed: number
  baseline: RevenuePart; unexplained: RevenuePart; unallocated: RevenuePart
  expenses: (RevenuePart & { metric_id: string; reference_spend: number; lag: number })[]
}
type Regression = ({ status: "insufficient"; reason: string } | {
  status: "ready"; observations: number; validation_periods: number; error_reduction_percent: number
  spending_shift?: SpendingShift
  inputs: { metric: Metric; lag: number; share: number; scenario?: { input_change: number; input_reference: number; outcome_change: number } }[]
}) & { revenue_breakdown?: RevenueBreakdown }
export type ReportOutcomeForecast = { metric: Metric; grain: string } & ({ status: "unavailable"; reason: string } | {
  status: "ready"; history_end: string; observations: number; validation_periods: number
  history: Point[]; points: Point[]; recent_average: number; forecast_average: number; regression?: Regression
})

const amount = (value: number, metric: Metric) => formatReportValue(value, metric.currency)

function RevenueBreakdownView({ breakdown, model, outcome, period }: {
  breakdown: RevenueBreakdown; model: Extract<Regression, { status: "ready" }>; outcome: Metric; period: string
}) {
  const zero = breakdown.status === "ready" && breakdown.basis === "zero_spend"
  return <section aria-label="Modeled revenue breakdown" className="space-y-3 border-t border-gray-200 pt-4">
    <h4 className="text-base font-semibold">Modeled revenue breakdown</h4>
    {breakdown.status === "unavailable" ? <p className="text-sm text-amber-800">{breakdown.reason}</p> : <>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="border-l-2 border-blue-500 pl-3"><p className="text-sm text-gray-600">Recorded {outcome.label} in matched periods</p>
          <p className="text-xl font-semibold tabular-nums">{amount(breakdown.observed, outcome)}</p></div>
        <div className="border-l-2 border-teal-500 pl-3"><p className="text-sm text-gray-600">Revenue not allocated to modeled expense changes</p>
          <p className="text-xl font-semibold tabular-nums">{amount(breakdown.unallocated.amount, outcome)} <span className="text-sm font-medium">({percent(breakdown.unallocated.percent)})</span></p></div>
      </div>
      <p className="text-sm text-gray-600">{breakdown.matched_periods}/{breakdown.expected_periods} complete {period}s matched, {breakdown.window.start} to {breakdown.window.end}. {zero
        ? "Reference: historically observed zero spending on the selected expenses."
        : "Reference: a historically observed low-spending mix. A zero-spending baseline could not be established; revenue at the reference still includes some spending."}</p>
      <div className="overflow-x-auto"><table className="w-full min-w-[480px] text-sm">
        <thead className="border-y border-gray-200 text-left text-xs text-gray-600"><tr>
          <th scope="col" className="px-2 py-2">Revenue component</th>
          <th scope="col" className="px-2 py-2 text-right">Reference spend / {period}</th>
          <th scope="col" className="px-2 py-2 text-right">Amount</th>
          <th scope="col" className="px-2 py-2 text-right">% of recorded</th>
        </tr></thead>
        <tbody className="divide-y divide-gray-200">
          {breakdown.expenses.map(item => {
            const metric = model.inputs.find(input => input.metric.id === item.metric_id)?.metric
            return <tr key={item.metric_id}><th scope="row" className="break-words px-2 py-2 text-left font-medium">{metric?.label || item.metric_id}
              <span className="block text-xs font-normal text-gray-600">{metric?.dataset_label}</span></th>
              <td className="px-2 py-2 text-right tabular-nums">{formatReportValue(item.reference_spend, metric?.currency)}</td>
              <td className="px-2 py-2 text-right tabular-nums">{amount(item.amount, outcome)}</td>
              <td className="px-2 py-2 text-right tabular-nums">{percent(item.percent)}</td></tr>
          })}
          {[{ label: "Modeled revenue at reference spend", ...breakdown.baseline }, { label: "Unexplained difference", ...breakdown.unexplained }].map(item =>
            <tr key={item.label}><th scope="row" className="px-2 py-2 text-left font-medium">{item.label}</th><td className="px-2 py-2 text-right">-</td>
              <td className="px-2 py-2 text-right tabular-nums">{amount(item.amount, outcome)}</td><td className="px-2 py-2 text-right tabular-nums">{percent(item.percent)}</td></tr>)}
        </tbody>
        <tfoot className="border-y border-gray-200 font-semibold"><tr><th scope="row" className="px-2 py-2 text-left">Recorded total</th><td />
          <td className="px-2 py-2 text-right tabular-nums">{amount(breakdown.observed, outcome)}</td><td className="px-2 py-2 text-right">100%</td></tr></tfoot>
      </table></div>
      <p className="text-sm text-gray-600">The expense amounts are modeled revenue differences from the reference, holding the other predictors, including earlier revenue, fixed. Reference revenue plus the unexplained difference forms the unallocated amount. Negative contributions or differences are retained. This is not organic revenue, a causal allocation of individual sales, or a prediction of what would happen if spending stopped.</p>
    </>}
  </section>
}

function InputContributions({ model, outcome, period, includeActions }: { model: Regression; outcome: Metric; period: string; includeActions: boolean }) {
  const shift = includeActions && model.status === "ready" ? spendingShiftAdvice(model, outcome, period) : null
  return <section aria-label="Modeled input contributions" className="space-y-3 border-t border-gray-200 pt-4">
    <h4 className="text-base font-semibold">Modeled input contributions</h4>
    {model.status === "insufficient" ? <p className="text-sm text-amber-800">{model.reason} No contribution shares or spending suggestions were calculated.{model.revenue_breakdown && " No reliable revenue breakdown is available."}</p> : <>
      <p className="text-sm text-gray-700">Using {model.inputs.length > 1 ? "the inputs together" : "the selected input"} reduced average one-period prediction error by <strong>{percent(model.error_reduction_percent)}</strong> on {model.validation_periods} later periods, compared with using the outcome and its calendar patterns alone.</p>
      {model.inputs.length > 1 && <p className="text-sm text-gray-600">Shares compare how much predictive value each input added after accounting for the others. They do not assign actual {outcome.label} to those inputs or prove that changing them will improve the result.</p>}
      <ul className="divide-y divide-gray-200 border-y border-gray-200">
        {model.inputs.map(({ metric, lag, share, scenario }) => <li key={metric.id} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 py-3 text-sm">
          <div className="min-w-0 break-words"><p className="font-medium">{metric.label}</p><p className="text-xs text-gray-600">{metric.dataset_label} / Leads by {lag} {period}{lag === 1 ? "" : "s"}</p></div>
          {model.inputs.length > 1 && <span className="self-start font-semibold tabular-nums" aria-label={`${percent(share)} of modeled input contribution`}>{percent(share)}</span>}
          {includeActions && model.spending_shift?.status !== "ready" && scenario && <p className="col-span-2 break-words text-gray-700">Candidate test: {scenario.input_change > 0 ? "increase" : "decrease"} {metric.label} by 5%, from {amount(scenario.input_reference, metric)} to {amount(scenario.input_reference + scenario.input_change, metric)} per {period}. With the other inputs held steady, the model associates this change with about {amount(scenario.outcome_change, outcome)} more {outcome.label} in the affected {period}.</p>}
        </li>)}
      </ul>
      {model.revenue_breakdown && <RevenueBreakdownView breakdown={model.revenue_breakdown} model={model} outcome={outcome} period={period} />}
      {shift && <div className="space-y-1 text-sm"><h5 className="font-semibold">Same-budget spending test</h5><p>{shift}</p></div>}
      {includeActions && model.spending_shift?.status !== "ready" && (model.inputs.some(item => item.scenario) ? <p className="text-sm text-gray-600">Each individual test changes only one input. Do not combine separate tests into a budget transfer. These estimates are not part of the baseline forecast and do not establish profit.</p> : <p className="text-sm text-gray-600">No small input change met the checks for a candidate test.</p>)}
      <details className="space-y-2 text-xs text-gray-600"><summary className="cursor-pointer font-medium">{model.inputs.length > 1 ? "How the shares were calculated" : "How the model was calculated"}</summary><p>Regression used {model.observations} matched periods, each input at a delay selected from earlier data, a time trend, calendar effects where supported, and the previous outcome. {model.inputs.length > 1 && "We measure how much prediction error rises when each input is left out, then divide the positive increases among the inputs to total 100%. Inputs that did not add unique predictive value receive zero."}</p>
        {includeActions && model.spending_shift && <p>For a spending test, the expense receiving money must have a higher predictive share and a consistently better estimated outcome per dollar. We compare one transfer at a time and show the strongest qualifying pair. We round the transfer down to whole currency units, stay within observed spending levels, and cap it at 5% of the recent average for each expense. That cap limits the test size; it is not a prediction or an optimal budget split.</p>}
      </details>
    </>}
  </section>
}

export function OutcomeForecast({ forecast, includeActions = true }: { forecast: ReportOutcomeForecast; includeActions?: boolean }) {
  const { metric } = forecast
  const title = `${metric.label} forecast`
  const period = forecast.grain === "daily" ? "day" : "week"
  const chart = forecast.status === "ready" ? [
    ...forecast.history.map(({ period, value }) => ({ period, historicalValue: value, forecastValue: null })),
    ...forecast.points.map(({ period, value }) => ({ period, historicalValue: null, forecastValue: value })),
  ] : []
  return <section id="report-outcome-forecast" tabIndex={-1} aria-label={title} className="min-w-0 space-y-4 border-t border-gray-200 pt-5">
    <div><h3 className="break-words text-lg font-semibold">{title}</h3>{metric.dataset_label && <p className="break-words text-xs text-gray-600">{metric.dataset_label}{(metric.currency || metric.unit) && ` / ${metric.currency || metric.unit}`}</p>}</div>
    {forecast.status === "unavailable" ? <p className="text-sm text-amber-800">{forecast.reason}</p> : <>
      <p className="text-sm text-gray-700">The baseline projects an average of <strong>{amount(forecast.forecast_average, metric)}</strong> per {period} over {forecast.points.length} {period}s, compared with {amount(forecast.recent_average, metric)} per {period} in the last {forecast.points.length} observed {period}s. It uses history through the {period} {period === "week" ? "starting " : "of "}{forecast.history_end}, without assuming any changes to your inputs.</p>
      <figure aria-label={`${title} chart`} className="min-w-0">
        <FullscreenChartArea title={title} ariaLabel={`${title}: observed and projected values`} className="h-80 min-w-0 sm:h-96">
          <ForecastChart data={chart} weekly={forecast.grain === "weekly"} fillHeight formatValue={value => amount(value, metric)} />
        </FullscreenChartArea>
      </figure>
      <details className="space-y-2 text-sm text-gray-700"><summary className="cursor-pointer font-medium">Forecast values</summary>
        <table className="w-full max-w-md text-sm"><thead><tr className="text-left"><th scope="col" className="pb-1">{period === "week" ? "Week starting" : "Date"}</th><th scope="col" className="pb-1 text-right">Projected value</th></tr></thead><tbody>{forecast.points.map(point => <tr key={point.period} className="border-t border-gray-200"><td className="py-1">{point.period}</td><td className="py-1 text-right tabular-nums">{amount(point.value, metric)}</td></tr>)}</tbody></table>
      </details>
      {forecast.regression && <InputContributions model={forecast.regression} outcome={metric} period={period} includeActions={includeActions} />}
    </>}
  </section>
}
