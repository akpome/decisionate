"use client"

import { CartesianGrid, Line, LineChart, Tooltip, XAxis, YAxis } from "recharts"
import { formatReportValue } from "./types"
import { contributionPercent as percent, spendingShiftAdvice } from "./forecast-takeaways"

type Metric = { id: string; label: string; dataset_label: string | null; unit: string | null; currency: string | null }
type Point = { period: string; value: number }
type ShiftSide = { id: string; before: number; after: number; percent: number; lag: number }
type SpendingShift = { status: "unavailable"; reason: string } | {
  status: "ready"; currency: string; amount: number; decrease: ShiftSide; increase: ShiftSide; outcome_change: number
}
type Regression = { status: "insufficient"; reason: string } | {
  status: "ready"; observations: number; validation_periods: number; error_reduction_percent: number
  spending_shift?: SpendingShift
  inputs: { metric: Metric; lag: number; share: number; scenario?: { input_change: number; input_reference: number; outcome_change: number } }[]
}
export type ReportOutcomeForecast = { metric: Metric; grain: string } & ({ status: "unavailable"; reason: string } | {
  status: "ready"; history_end: string; observations: number; validation_periods: number
  history: Point[]; points: Point[]; recent_average: number; forecast_average: number; regression?: Regression
})

const compact = new Intl.NumberFormat("en", { maximumFractionDigits: 2, notation: "compact" })
const shortDate = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" })
const amount = (value: number, metric: Metric) => formatReportValue(value, metric.currency)

function InputContributions({ model, outcome, period }: { model: Regression; outcome: Metric; period: string }) {
  const shift = model.status === "ready" ? spendingShiftAdvice(model, outcome, period) : null
  return <section aria-label="Modeled input contributions" className="space-y-3 border-t border-gray-200 pt-4">
    <h4 className="text-base font-semibold">Modeled input contributions</h4>
    {model.status === "insufficient" ? <p className="text-sm text-amber-800">{model.reason} No contribution shares or spending suggestions were calculated.</p> : <>
      <p className="text-sm text-gray-700">Using the inputs together reduced average one-period prediction error by <strong>{percent(model.error_reduction_percent)}</strong> on {model.validation_periods} later periods, compared with using the outcome and its calendar patterns alone.</p>
      <p className="text-sm text-gray-600">Shares compare how much predictive value each input added after accounting for the others. They do not assign actual {outcome.label} to those inputs or prove that changing them will improve the result.</p>
      <ul className="divide-y divide-gray-200 border-y border-gray-200">
        {model.inputs.map(({ metric, lag, share, scenario }) => <li key={metric.id} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 py-3 text-sm">
          <div className="min-w-0 break-words"><p className="font-medium">{metric.label}</p><p className="text-xs text-gray-600">{metric.dataset_label} / Leads by {lag} {period}{lag === 1 ? "" : "s"}</p></div>
          <span className="self-start font-semibold tabular-nums" aria-label={`${percent(share)} of modeled input contribution`}>{percent(share)}</span>
          {model.spending_shift?.status !== "ready" && scenario && <p className="col-span-2 break-words text-gray-700">Candidate test: {scenario.input_change > 0 ? "increase" : "decrease"} {metric.label} by 5%, from {amount(scenario.input_reference, metric)} to {amount(scenario.input_reference + scenario.input_change, metric)} per {period}. With the other inputs held steady, the model associates this change with about {amount(scenario.outcome_change, outcome)} more {outcome.label} in the affected {period}.</p>}
        </li>)}
      </ul>
      {shift && <div className="space-y-1 text-sm"><h5 className="font-semibold">Same-budget spending test</h5><p>{shift}</p></div>}
      {model.spending_shift?.status !== "ready" && (model.inputs.some(item => item.scenario) ? <p className="text-sm text-gray-600">Each individual test changes only one input. Do not combine separate tests into a budget transfer. These estimates are not part of the baseline forecast and do not establish profit.</p> : <p className="text-sm text-gray-600">No small input change met the checks for a candidate test.</p>)}
      <details className="space-y-2 text-xs text-gray-600"><summary className="cursor-pointer font-medium">How the shares were calculated</summary><p>Multiple regression used {model.observations} matched periods, each input at a delay selected from earlier data, a time trend, calendar effects where supported, and the previous outcome. We measure how much prediction error rises when each input is left out, then divide the positive increases among the inputs to total 100%. Inputs that did not add unique predictive value receive zero.</p>
        {model.spending_shift && <p>For a spending test, the expense receiving money must have a higher predictive share and a consistently better estimated outcome per dollar. We compare one transfer at a time and show the strongest qualifying pair. We round the transfer down to whole currency units, stay within observed spending levels, and cap it at 5% of each expense's recent average. That cap limits the test size; it is not a prediction or an optimal budget split.</p>}
      </details>
    </>}
  </section>
}

export function OutcomeForecast({ forecast }: { forecast: ReportOutcomeForecast }) {
  const { metric } = forecast
  const title = `${metric.label} forecast`
  const period = forecast.grain === "daily" ? "day" : "week"
  const chart = forecast.status === "ready" ? [
    ...forecast.history.map(point => ({ period: point.period, actual: point.value })),
    ...forecast.points.map(point => ({ period: point.period, projected: point.value })),
  ] : []
  return <section id="report-outcome-forecast" tabIndex={-1} aria-label={title} className="min-w-0 space-y-4 border-t border-gray-200 pt-5">
    <div><h3 className="break-words text-lg font-semibold">{title}</h3>{metric.dataset_label && <p className="break-words text-xs text-gray-600">{metric.dataset_label}{(metric.currency || metric.unit) && ` / ${metric.currency || metric.unit}`}</p>}</div>
    {forecast.status === "unavailable" ? <p className="text-sm text-amber-800">{forecast.reason}</p> : <>
      <p className="text-sm text-gray-700">The baseline projects an average of <strong>{amount(forecast.forecast_average, metric)}</strong> per {period} over {forecast.points.length} {period}s, compared with {amount(forecast.recent_average, metric)} per {period} in the last {forecast.points.length} observed {period}s. It uses history through the {period} {period === "week" ? "starting " : "of "}{forecast.history_end}, without assuming any changes to your inputs.</p>
      <figure aria-label={`${title} chart`} className="min-w-0 space-y-2">
        <div className="h-64 min-w-0 sm:h-80">
          <LineChart responsive style={{ width: "100%", height: "100%" }} data={chart} margin={{ top: 8, right: 12, bottom: 2, left: 0 }} accessibilityLayer>
            <CartesianGrid stroke="var(--color-gray-200)" vertical={false} />
            <XAxis dataKey="period" minTickGap={28} tick={{ fontSize: 11 }} tickFormatter={value => shortDate.format(new Date(`${value}T00:00:00Z`))} />
            <YAxis width={55} domain={["auto", "auto"]} tick={{ fontSize: 11 }} tickFormatter={value => compact.format(Number(value))} />
            <Tooltip labelFormatter={value => period === "week" ? `Week starting ${value}` : String(value)} formatter={value => amount(Number(value), metric)} isAnimationActive={false} />
            <Line dataKey="actual" name="Observed" stroke="var(--decisionate-brand-primary)" strokeWidth={2} dot={false} isAnimationActive={false} />
            <Line dataKey="projected" name="Forecast" stroke="var(--color-teal-700)" strokeWidth={2} strokeDasharray="6 4" dot={{ r: 3 }} isAnimationActive={false} />
          </LineChart>
        </div>
        <figcaption className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-700">
          <span className="inline-flex items-center gap-2"><span className="w-5 border-t-2 border-[var(--decisionate-brand-primary)]" />Observed</span>
          <span className="inline-flex items-center gap-2"><span className="w-5 border-t-2 border-dashed border-teal-700" />Forecast</span>
        </figcaption>
      </figure>
      <details className="space-y-2 text-sm text-gray-700"><summary className="cursor-pointer font-medium">Forecast values</summary>
        <table className="w-full max-w-md text-sm"><thead><tr className="text-left"><th scope="col" className="pb-1">{period === "week" ? "Week starting" : "Date"}</th><th scope="col" className="pb-1 text-right">Projected value</th></tr></thead><tbody>{forecast.points.map(point => <tr key={point.period} className="border-t border-gray-200"><td className="py-1">{point.period}</td><td className="py-1 text-right tabular-nums">{amount(point.value, metric)}</td></tr>)}</tbody></table>
      </details>
      {forecast.regression && <InputContributions model={forecast.regression} outcome={metric} period={period} />}
    </>}
  </section>
}
