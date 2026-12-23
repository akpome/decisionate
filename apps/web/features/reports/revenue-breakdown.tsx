import { formatReportValue } from "./types"
import { contributionPercent as percent } from "./forecast-takeaways"

type Metric = { id: string; label: string; dataset_label?: string | null; currency?: string | null }
type RevenuePart = { amount: number; percent: number }
export type RevenueBreakdown = { status: "unavailable"; reason: string } | {
  status: "ready"; basis: "zero_spend" | "observed_low_spend"; matched_periods: number; expected_periods: number
  window: { start: string; end: string }; observed: number
  baseline: RevenuePart; unexplained: RevenuePart; unallocated: RevenuePart
  expenses: (RevenuePart & { metric_id: string; reference_spend: number; lag: number })[]
}

const amount = (value: number, metric: Metric) => formatReportValue(value, metric.currency)

export function RevenueBreakdownView({ breakdown, metrics, outcome, period }: {
  breakdown: RevenueBreakdown; metrics: Metric[]; outcome: Metric; period: string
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
            const metric = metrics.find(input => input.id === item.metric_id)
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
