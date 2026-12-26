import { formatReportValue } from "./types"
import { contributionPercent as percent } from "./forecast-takeaways"

type Metric = { id: string; label: string; dataset_label?: string | null; currency?: string | null }
type RevenuePart = { amount: number; percent: number; lower?: number; upper?: number }
export type RevenueBreakdown = { status: "unavailable"; reason: string } | {
  status: "ready"; basis: "modeled_components" | "zero_spend" | "observed_low_spend"; matched_periods: number; expected_periods: number
  window: { start: string; end: string }; observed: number
  reference_date?: string; allocated?: RevenuePart
  baseline: RevenuePart; unexplained: RevenuePart; unallocated: RevenuePart
  expenses: (RevenuePart & { metric_id: string; reference_spend?: number; matched_spend?: number; lag: number; lag_start?: number; adjusted_correlation?: number })[]
}

const amount = (value: number, metric: Metric) => formatReportValue(value, metric.currency)

export function RevenueBreakdownView({ breakdown, metrics, outcome, period }: {
  breakdown: RevenueBreakdown; metrics: Metric[]; outcome: Metric; period: string
}) {
  const zero = breakdown.status === "ready" && breakdown.basis === "zero_spend"
  const full = breakdown.status === "ready" && breakdown.basis === "modeled_components"
  const range = (part: RevenuePart) => part.lower != null && part.upper != null && (
    <span className="block text-xs font-normal text-gray-600">95% model range: {amount(part.lower, outcome)} to {amount(part.upper, outcome)}
      {part.lower <= 0 && part.upper >= 0 && part.lower !== part.upper && " (includes zero)"}</span>
  )
  return <section aria-label="Modeled revenue breakdown" className="space-y-3 border-t border-gray-200 pt-4">
    <h4 className="text-base font-semibold">Modeled revenue breakdown</h4>
    {breakdown.status === "unavailable" ? <p className="text-sm text-amber-800">{breakdown.reason}</p> : <>
      <div className={`grid gap-3 ${breakdown.allocated ? "lg:grid-cols-3" : "sm:grid-cols-2"}`}>
        <div className="border-l-2 border-blue-500 pl-3"><p className="text-sm text-gray-600">Recorded {outcome.label} in matched periods</p>
          <p className="text-xl font-semibold tabular-nums">{amount(breakdown.observed, outcome)}</p></div>
        {breakdown.allocated && <div className="border-l-2 border-blue-500 pl-3"><p className="text-sm text-gray-600">{full ? "Modeled contribution of selected expenses" : "Modeled difference from expense changes"}</p>
          <p className="text-xl font-semibold tabular-nums">{amount(breakdown.allocated.amount, outcome)} <span className="text-sm font-medium">({percent(breakdown.allocated.percent)})</span></p>{range(breakdown.allocated)}</div>}
        <div className="border-l-2 border-teal-500 pl-3"><p className="text-sm text-gray-600">{full ? "Revenue not attributed to selected expenses" : "Revenue not allocated to modeled expense changes"}</p>
          <p className="text-xl font-semibold tabular-nums">{amount(breakdown.unallocated.amount, outcome)} <span className="text-sm font-medium">({percent(breakdown.unallocated.percent)})</span></p>{range(breakdown.unallocated)}</div>
      </div>
      <p className="text-sm text-gray-600">{breakdown.matched_periods}/{breakdown.expected_periods} complete {period}s matched, {breakdown.window.start} to {breakdown.window.end}. {full ? "The breakdown uses the full modeled contributions from the earlier spending that matches these results." : zero
        ? "Reference: historically observed zero spending on the selected expenses."
        : "Reference: a historically observed low-spending mix. A zero-spending baseline could not be established; revenue at the reference still includes some spending."}
        {breakdown.reference_date && ` Spending mix recorded for the ${period} starting ${breakdown.reference_date}.`}</p>
      {!full && <p className="text-sm text-amber-800">This saved result uses the older reference-spending method. Preview a new report for the full expense contributions.</p>}
      <div className="overflow-x-auto"><table className="w-full min-w-[480px] text-sm">
        <thead className="border-y border-gray-200 text-left text-xs text-gray-600"><tr>
          <th scope="col" className="px-2 py-2">Revenue component</th>
          {!full && <th scope="col" className="px-2 py-2 text-right">Reference spend / {period}</th>}
          <th scope="col" className="px-2 py-2 text-right">Amount</th>
          <th scope="col" className="px-2 py-2 text-right">% of recorded</th>
        </tr></thead>
        <tbody className="divide-y divide-gray-200">
          {breakdown.expenses.map(item => {
            const metric = metrics.find(input => input.id === item.metric_id)
            return <tr key={item.metric_id}><th scope="row" className="break-words px-2 py-2 text-left font-medium">{metric?.label || item.metric_id}
              <span className="block text-xs font-normal text-gray-600">{metric?.dataset_label} / {item.lag_start != null && item.lag_start !== item.lag
                ? `${item.lag_start} to ${item.lag} ${period}s after spending` : `${item.lag}-${period} delay`}</span>
              {item.adjusted_correlation != null && <span className="block text-xs font-normal text-gray-600">Adjusted correlation: {item.adjusted_correlation.toFixed(2)}</span>}</th>
              {!full && <td className="px-2 py-2 text-right tabular-nums">{item.reference_spend != null ? formatReportValue(item.reference_spend, metric?.currency) : "Unavailable"}</td>}
              <td className="px-2 py-2 text-right tabular-nums">{amount(item.amount, outcome)}{range(item)}</td>
              <td className="px-2 py-2 text-right tabular-nums">{percent(item.percent)}</td></tr>
          })}
          {full ? <tr><th scope="row" className="px-2 py-2 text-left font-medium">Not attributed to selected expenses</th>
            <td className="px-2 py-2 text-right tabular-nums">{amount(breakdown.unallocated.amount, outcome)}{range(breakdown.unallocated)}</td>
            <td className="px-2 py-2 text-right tabular-nums">{percent(breakdown.unallocated.percent)}</td></tr> :
          [{ label: "Modeled revenue at reference spend", ...breakdown.baseline }, { label: "Unexplained difference", ...breakdown.unexplained }].map(item =>
            <tr key={item.label}><th scope="row" className="px-2 py-2 text-left font-medium">{item.label}</th><td className="px-2 py-2 text-right">-</td>
              <td className="px-2 py-2 text-right tabular-nums">{amount(item.amount, outcome)}</td><td className="px-2 py-2 text-right tabular-nums">{percent(item.percent)}</td></tr>)}
        </tbody>
        <tfoot className="border-y border-gray-200 font-semibold"><tr><th scope="row" className="px-2 py-2 text-left">Recorded total</th>{!full && <td />}
          <td className="px-2 py-2 text-right tabular-nums">{amount(breakdown.observed, outcome)}</td><td className="px-2 py-2 text-right">100%</td></tr></tfoot>
      </table></div>
      {full ? <>
        <p className="text-sm text-gray-600">The amount not attributed to selected expenses includes {amount(breakdown.baseline.amount, outcome)} from other modeled factors (including earlier revenue) and an unexplained difference of {amount(breakdown.unexplained.amount, outcome)}. It is not verified organic revenue or a prediction of what would happen if spending stopped.</p>
        <details className="space-y-2 text-xs text-gray-600"><summary className="cursor-pointer font-medium">How these amounts were estimated</summary>
          {breakdown.expenses.some(item => item.adjusted_correlation != null) && <p>Adjusted correlation describes how spending and later sales moved together after accounting for other inputs and time patterns. It is not a percentage of sales. For a range of delays, the model averages spending across those periods before estimating its contribution.</p>}
          <p>The expense terms use their full fitted response to the matched earlier spending, not differences from a low-spending reference. Negative contributions or differences are retained. The ranges show uncertainty in fitted expense effects, conditional on the selected delays. A range including zero leaves the direction uncertain. The combined range accounts for how the estimates move together.</p>
          <ul className="list-disc pl-4">{breakdown.expenses.map(item => { const metric = metrics.find(peer => peer.id === item.metric_id); return item.matched_spend != null ? <li key={item.metric_id}>{metric?.label || item.metric_id}: {formatReportValue(item.matched_spend, metric?.currency)} in earlier spending matched to these result dates.</li> : null })}</ul>
        </details>
      </> : <>
        {breakdown.allocated && <p className="text-sm text-gray-600">Ranges show uncertainty in the fitted expense effects for the selected delays and reference. If a range includes zero, the direction is uncertain. The combined range accounts for how the estimates move together.</p>}
        <p className="text-sm text-gray-600">The expense amounts are modeled revenue differences from the reference, holding the other predictors, including earlier revenue, fixed. Reference revenue plus the unexplained difference forms the unallocated amount. Negative contributions or differences are retained. This is not organic revenue, a causal allocation of individual sales, or a prediction of what would happen if spending stopped.</p>
      </>}
    </>}
  </section>
}
