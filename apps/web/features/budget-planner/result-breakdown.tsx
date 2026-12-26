import { useState } from "react"
import { amount, recommendedScenario, type BudgetResult, type SpendingPart } from "./types"

export function SpendingBreakdown({ result }: { result: BudgetResult }) {
  const [selected, setSelected] = useState("")
  const breakdown = result.result_breakdown
  if (!breakdown) return result.status === "ready" ? <details className="border-t border-gray-200 pt-4 text-sm"><summary className="cursor-pointer font-medium">Detailed expense breakdown</summary><p className="pt-3 text-gray-600">This saved test does not include a detailed breakdown. Run a new test to calculate one.</p></details> : null
  const value = (n: number) => amount(n, result.outcome?.currency)
  const part = (row: SpendingPart) => <><span>{value(row.amount)} ({row.percent.toFixed(1)}%)</span>
    {row.lower != null && row.upper != null && <span className="block text-xs font-normal text-gray-600">
      90% model range: {value(row.lower)} to {value(row.upper)}</span>}</>
  const label = result.outcome?.label || "result"
  const fullContributions = breakdown.status === "ready" && breakdown.basis === "modeled_components"
  const scenarios = breakdown.status === "ready" ? breakdown.scenario_projections ?? [] : []
  const key = (row: { name: string; increase_pct?: number | null }) => JSON.stringify([row.name, row.increase_pct ?? null])
  const recommended = recommendedScenario(result)
  const active = scenarios.find(row => key(row) === selected)
    ?? (recommended && scenarios.find(row => key(row) === key(recommended))) ?? scenarios[0]
  const comparison = active?.projection ?? (breakdown.status === "ready" ? breakdown.suggested : undefined)
  const comparisonName = active ? `${active.name}${active.increase_pct != null ? ` +${active.increase_pct}%` : " increase"}` : "Suggested test"
  const rejected = active && result.scenarios?.find(row => key(row) === key(active))?.reason
  return <details className="border-t border-gray-200 pt-4">
    <summary className="cursor-pointer text-sm font-medium">Detailed expense breakdown</summary>
    <section aria-label="Modeled spending result breakdown" className="space-y-4 py-4">
    <h3 className="text-base font-semibold">Modeled {label} breakdown</h3>
    {breakdown.status === "unavailable" ? <p className="text-sm text-gray-600">{breakdown.reason}</p> : <>
      {fullContributions ? <p className="text-sm">How the model divides the full expected {label} between your selected expenses and other business factors. Each column adds up to its estimated total.</p> : <>
      <p className="text-sm text-amber-800">This saved result uses the previous method, showing only differences from reference spending. Run a new test to see the full expense contributions.</p>
      <p className="text-sm"><strong>Estimated {label} at the reference spending level:</strong> {value(breakdown.usual.unallocated.amount)}.</p>
      <p className="text-sm text-gray-600">{breakdown.basis === "zero_spend"
        ? "The comparison uses a period with observed zero spending."
        : "The comparison uses a lower level of spending observed in your history, because there was not enough evidence for zero spending."} The reference is for the whole {breakdown.weeks}-week plan. It can still include the effects of earlier spending and other business influences.</p>
      </>}
      {scenarios.length > 0 && <label className="block max-w-sm text-sm font-medium">Compare expense breakdown for
        <select className="mt-1 min-h-10 w-full rounded-md border border-gray-300 bg-white px-3 text-sm" value={active ? key(active) : ""} onChange={event => setSelected(event.target.value)}>
          {scenarios.map(row => <option key={key(row)} value={key(row)}>{row.name}{row.increase_pct == null ? " increase" : ` +${row.increase_pct}%`}{recommended && key(recommended) === key(row) ? " (suggested test)" : ""}</option>)}
        </select>
      </label>}
      {result.definition.mode === "extra_spending" && breakdown.scenario_projections === undefined && Boolean(result.scenarios?.length) && <p className="text-sm text-gray-600">Run a new spending test to compare the breakdown for every estimated scenario. The saved estimates below are unchanged.</p>}
      {rejected && <p className="text-sm text-amber-800">{rejected}</p>}
      <div className="overflow-x-auto"><table className="w-full min-w-[480px] text-sm">
        <thead className="border-y border-gray-200 text-left text-xs text-gray-600"><tr><th scope="col" className="p-2">{fullContributions ? "Expected result by expense" : "Result component"}</th>{!fullContributions && <th scope="col" className="p-2 text-right">Reference spend</th>}
          <th scope="col" className="p-2 text-right">{result.definition.mode === "extra_spending" ? "Usual spending" : "Usual split"}</th>
          {comparison && <th scope="col" className="p-2 text-right">{comparisonName}</th>}</tr></thead>
        <tbody className="divide-y divide-gray-200">
          {!fullContributions && <tr><th scope="row" className="p-2 text-left font-medium">Result at reference spending</th><td className="p-2 text-right">-</td>
            <td className="p-2 text-right tabular-nums">{part(breakdown.usual.unallocated)}</td>{comparison && <td className="p-2 text-right tabular-nums">{part(comparison.unallocated)}</td>}</tr>}
          {breakdown.usual.expenses.map(row => {
            const proposed = comparison?.expenses.find(item => item.name === row.name)
            const timing = breakdown.timing?.find(item => item.name === row.name)
            return <tr key={row.name}><th scope="row" className="break-words p-2 text-left font-medium">{row.name}
              {timing && <span className="block text-xs font-normal text-gray-600">
                {timing.lag === 0 ? "Same week" : `Starts ${timing.lag} week${timing.lag === 1 ? "" : "s"} later`}{timing.decay > 0 && ", then fades over time"}
                <span className="block">Adjusted correlation: {timing.adjusted_correlation.toFixed(2)}</span>
              </span>}</th>
              {!fullContributions && <td className="p-2 text-right tabular-nums">{row.reference_spend != null ? amount(row.reference_spend, result.definition.currency) : "Unavailable"}</td>}<td className="p-2 text-right tabular-nums">{part(row)}</td>
              {comparison && <td className="p-2 text-right tabular-nums">{proposed ? part(proposed) : "Unavailable"}</td>}</tr>
          })}
          {fullContributions && <tr><th scope="row" className="p-2 text-left font-medium">Not attributed to selected expenses</th>
            <td className="p-2 text-right tabular-nums">{part(breakdown.usual.unallocated)}</td>{comparison && <td className="p-2 text-right tabular-nums">{part(comparison.unallocated)}</td>}</tr>}
        </tbody>
        <tfoot className="border-y border-gray-200 font-semibold">
          {!fullContributions && breakdown.usual.allocated && breakdown.usual.expenses.length > 1 && <tr><th scope="row" className="p-2 text-left">Expense subtotal vs. reference</th><td />
            <td className="p-2 text-right tabular-nums">{part(breakdown.usual.allocated)}</td>
            {comparison && <td className="p-2 text-right tabular-nums">{comparison.allocated && part(comparison.allocated)}</td>}</tr>}
          <tr><th scope="row" className="p-2 text-left">Estimated total</th>{!fullContributions && <td />}
          <td className="p-2 text-right">{value(breakdown.usual.total)} (100%)</td>
          {comparison && <td className="p-2 text-right">{value(comparison.total)} (100%)</td>}</tr></tfoot>
      </table></div>
      {breakdown.usual.allocated && <p className="text-sm text-gray-600">The ranges show uncertainty based on past results. They do not cover all future risks. {fullContributions ? "A negative contribution reduces the modeled total." : "A range that includes zero does not establish a gain."}</p>}
      {breakdown.timing && <p className="text-sm text-gray-600">Adjusted correlation measures how spending and results moved together after accounting for other expenses and time patterns. It is not a share of the result. Only changes within the plan dates count toward the estimated gain.</p>}
      {comparison && <p className="text-sm"><strong>Estimated {active ? "difference" : "additional " + label} from {active ? comparisonName : "the suggested test"}:</strong> {value(comparison.total - breakdown.usual.total)}.</p>}
      <p className="text-sm text-gray-600">{fullContributions
        ? `Expense contributions include the model's estimated effects of earlier spending. The remainder includes trends, seasonal patterns and other factors in the model. It is not proof of ${result.outcome?.currency ? "organic revenue" : "results independent of spending"}, or a prediction of what would happen if spending stopped.`
        : `The expense rows show estimated differences from the reference, not sales credited to each expense. The reference result is not proof of ${result.outcome?.currency ? "organic revenue" : "results independent of spending"} or a recommendation to stop spending.`} {result.definition.mode === "extra_spending" && "Each extra-spending test is compared separately with usual spending. "}Rounded amounts may differ slightly from totals.</p>
    </>}
  </section>
  </details>
}
