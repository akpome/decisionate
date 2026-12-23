import { amount, type BudgetResult } from "./types"

export function SpendingBreakdown({ result }: { result: BudgetResult }) {
  const breakdown = result.result_breakdown
  if (!breakdown) return null
  const value = (n: number) => amount(n, result.outcome?.currency)
  const part = (row: { amount: number; percent: number }) => `${value(row.amount)} (${row.percent.toFixed(1)}%)`
  const label = result.outcome?.label || "result"
  return <section aria-label="Modeled spending result breakdown" className="space-y-4 border-y border-gray-200 py-5">
    <h3 className="text-base font-semibold">Modeled {label} breakdown</h3>
    {breakdown.status === "unavailable" ? <p className="text-sm text-gray-600">{breakdown.reason}</p> : <>
      <p className="text-sm"><strong>Expected {label} not allocated to expense changes {result.definition.mode === "extra_spending" ? "at usual spending" : "at the recent mix for this budget"}:</strong> {part(breakdown.usual.unallocated)}.</p>
      <p className="text-sm text-gray-600">{breakdown.basis === "zero_spend"
        ? "Reference: repeatedly observed zero spending over a supported planning duration."
        : "Reference: historically observed low spending. A zero-spending baseline was not supported."} Reference spend is shown for the whole {breakdown.weeks}-week plan. Earlier spending effects, seasonality and other supplied influences stay in the model.</p>
      <div className="overflow-x-auto"><table className="w-full min-w-[480px] text-sm">
        <thead className="border-y border-gray-200 text-left text-xs text-gray-600"><tr><th scope="col" className="p-2">Result component</th><th scope="col" className="p-2 text-right">Reference spend</th>
          <th scope="col" className="p-2 text-right">{result.definition.mode === "extra_spending" ? "Usual spending" : "Recent mix at this budget"}</th>
          {breakdown.suggested && <th scope="col" className="p-2 text-right">Suggested test</th>}</tr></thead>
        <tbody className="divide-y divide-gray-200">
          <tr><th scope="row" className="p-2 text-left font-medium">Result at reference spending</th><td className="p-2 text-right">-</td>
            <td className="p-2 text-right tabular-nums">{part(breakdown.usual.unallocated)}</td>{breakdown.suggested && <td className="p-2 text-right tabular-nums">{part(breakdown.suggested.unallocated)}</td>}</tr>
          {breakdown.usual.expenses.map(row => {
            const proposed = breakdown.suggested?.expenses.find(item => item.name === row.name)
            return <tr key={row.name}><th scope="row" className="break-words p-2 text-left font-medium">{row.name}</th>
              <td className="p-2 text-right tabular-nums">{amount(row.reference_spend, result.definition.currency)}</td><td className="p-2 text-right tabular-nums">{part(row)}</td>
              {breakdown.suggested && <td className="p-2 text-right tabular-nums">{proposed ? part(proposed) : "Unavailable"}</td>}</tr>
          })}
        </tbody>
        <tfoot className="border-y border-gray-200 font-semibold"><tr><th scope="row" className="p-2 text-left">Estimated total</th><td />
          <td className="p-2 text-right">{value(breakdown.usual.total)} (100%)</td>
          {breakdown.suggested && <td className="p-2 text-right">{value(breakdown.suggested.total)} (100%)</td>}</tr></tfoot>
      </table></div>
      {breakdown.additional_result != null && <p className="text-sm"><strong>Estimated additional {label} from the suggested test:</strong> {value(breakdown.additional_result)}.</p>}
      <p className="text-sm text-gray-600">The amounts are projected differences relative to reference spending, not credited sales. The reference result is not proof of {result.outcome?.currency ? "organic revenue" : "results independent of spending"} or a recommendation to stop spending. {result.definition.mode === "extra_spending" && "Each extra-spending test is compared separately with usual spending. "}Rounded amounts may differ slightly from totals.</p>
    </>}
  </section>
}
