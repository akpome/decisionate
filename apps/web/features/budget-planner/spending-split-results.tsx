import { ArrowDown, ArrowUp } from "lucide-react"
import { amount, type BudgetResult } from "./types"

export function SpendingSplitResults({ result }: { result: BudgetResult }) {
  const { definition, estimate, allocations, outcome } = result
  if (result.status !== "ready" || !estimate) return null
  const money = (value: number) => amount(value, definition.currency)
  const value = (n: number) => amount(n, outcome?.currency)
  const label = outcome?.label || "result"
  const changes = allocations.map(row => ({ ...row, change: Math.round(row.suggested * 100) - Math.round(row.current * 100) }))
  const increases = changes.filter(row => row.change > 0)
  const decreases = changes.filter(row => row.change < 0)
  const singleTransfer = increases.length === 1 && decreases.length === 1 && increases[0].change === -decreases[0].change
  const breakdown = result.result_breakdown
  const contributions = breakdown?.status === "ready" && breakdown.suggested
    ? breakdown.suggested.expenses.flatMap(row => {
      const before = breakdown.usual.expenses.find(item => item.name === row.name)
      return before ? [{ name: row.name, difference: row.amount - before.amount }] : []
    }) : []
  const goal = definition.outcome_goal
  return <>
    <section aria-label="Recommended spending test" className="space-y-4 border-y border-gray-200 py-5">
      <div>
        <h3>Recommended spending test</h3>
        <p className="text-lg font-semibold">{singleTransfer
          ? `Move ${money(increases[0].change / 100)} from ${decreases[0].name} to ${increases[0].name}.`
          : "Test the spending amounts below."}</p>
        <p className="mt-1 text-sm">Keep total spending at <strong>{money(definition.budget ?? 0)}</strong> over {definition.weeks === 1 ? "one week" : `${definition.weeks} weeks`}.</p>
      </div>
      <div className="grid gap-4 border-t border-gray-200 pt-4 sm:grid-cols-3">
        {estimate.usual_result != null && <div><p className="text-sm text-gray-600">With your usual split</p><p className="mt-1 text-2xl font-semibold tabular-nums">{value(estimate.usual_result)}</p><p className="text-sm">{label}</p></div>}
        {estimate.suggested_result != null && <div><p className="text-sm text-gray-600">With the suggested split</p><p className="mt-1 text-2xl font-semibold tabular-nums">{value(estimate.suggested_result)}</p><p className="text-sm">{label}</p></div>}
        <div><p className="text-sm font-medium">Estimated additional {label}</p><p className="mt-1 text-2xl font-semibold text-emerald-700 tabular-nums">{value(estimate.additional_result)}</p>
          <p className="text-xs text-gray-600">Estimated range: {value(estimate.lower)} to {value(estimate.upper)}</p></div>
      </div>
      {goal != null && estimate.suggested_result != null && <p className="text-sm">Your goal: <strong>{value(goal)}</strong> {label}. {estimate.suggested_result < goal
        ? `The suggested split is still ${value(goal - estimate.suggested_result)} short of your goal.`
        : "The suggested split is estimated to reach your goal."}</p>}
      <p className="text-sm text-gray-600">These are estimates from earlier results, not guaranteed sales or orders.</p>
    </section>
    <section aria-label="Spending amounts to test" className="space-y-3">
      <h3>What to spend</h3>
      <div className="overflow-x-auto"><table className="w-full min-w-[460px] text-sm">
        <thead className="border-y border-gray-200 bg-gray-50 text-left"><tr><th scope="col" className="p-3">Expense</th><th scope="col" className="p-3 text-right">Usual split</th><th scope="col" className="p-3 text-right">Suggested spend</th><th scope="col" className="p-3">Change</th></tr></thead>
        <tbody className="divide-y divide-gray-200">{changes.map(row => <tr key={row.name}>
          <th scope="row" className="max-w-48 break-words p-3 text-left font-medium">{row.name}</th>
          <td className="whitespace-nowrap p-3 text-right tabular-nums">{money(row.current)}</td>
          <td className="whitespace-nowrap p-3 text-right font-semibold tabular-nums">{money(row.suggested)}</td>
          <td className="p-3"><span className={`inline-flex items-center gap-1 ${row.change > 0 ? "text-emerald-700" : "text-gray-700"}`}>
            {row.change > 0 ? <ArrowUp size={14} aria-hidden="true" /> : row.change < 0 ? <ArrowDown size={14} aria-hidden="true" /> : null}
            {row.change ? `${row.change > 0 ? "Increase" : "Reduce"} by ${money(Math.abs(row.change) / 100)}` : "Keep unchanged"}</span></td>
        </tr>)}</tbody>
        <tfoot className="border-y border-gray-200 font-semibold"><tr><th scope="row" className="p-3 text-left">Total</th><td className="whitespace-nowrap p-3 text-right">{money(allocations.reduce((sum, row) => sum + row.current, 0))}</td><td className="whitespace-nowrap p-3 text-right">{money(allocations.reduce((sum, row) => sum + row.suggested, 0))}</td><td /></tr></tfoot>
      </table></div>
    </section>
    {contributions.length > 0 && <section className="space-y-2 border-t border-gray-200 pt-4">
      <h3>Why this change could help</h3>
      <p className="text-sm">Estimated change in {label} from changing each expense, compared with your usual split:</p>
      <ul className="space-y-1 text-sm">{contributions.map(row => <li key={row.name}><strong>{row.name}:</strong> {Math.abs(row.difference) < .005 ? "No estimated change" : `${value(Math.abs(row.difference))} ${row.difference > 0 ? "more" : outcome?.currency ? "less" : "fewer"}`}</li>)}</ul>
      <p className="text-sm">Together, the changes could deliver <strong>{value(estimate.additional_result)} additional {label}</strong> without spending more.</p>
    </section>}
    {allocations.some(row => row.recent_spend != null) && <details className="border-t border-gray-200 pt-4 text-sm"><summary className="font-medium">Spending limits and recent spending</summary>
      <p className="py-3 text-gray-600">The suggested spend stays within 20% of the recent actual spending pace (based on the last eight weeks) and any tighter limits you set. The usual split applies your recent proportions to the new budget; it is not a record of past payments.</p>
      <div className="overflow-x-auto"><table className="w-full min-w-[440px] text-left">
        <thead className="border-b border-gray-200"><tr><th scope="col" className="p-2">Expense</th><th scope="col" className="p-2">Recent actual spend (for this plan length)</th><th scope="col" className="p-2">Allowed range</th></tr></thead>
        <tbody>{allocations.filter(row => row.recent_spend != null).map(row => <tr key={row.name} className="border-b border-gray-100"><th scope="row" className="break-words p-2 font-medium">{row.name}</th><td className="p-2">{money(row.recent_spend!)}</td><td className="p-2">{money(row.minimum)} to {money(row.maximum)}</td></tr>)}</tbody>
      </table></div>
    </details>}
  </>
}
