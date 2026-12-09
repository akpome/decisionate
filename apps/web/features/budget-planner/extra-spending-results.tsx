import { amount, type BudgetResult } from "./types"

export function ExtraSpendingResults({ result }: { result: BudgetResult }) {
  const { currency, outcome_goal: goal } = result.definition
  const units = result.outcome?.currency
  const best = result.scenarios?.find(row => row.name === result.recommended_option)
  return <section className="space-y-4 border-y py-5">
    {best && <div><h3>Spending test to consider</h3>
      <p className="mt-2 text-lg font-semibold">Test an extra {amount(best.extra, currency)} on {best.name}.</p>
      <p>Keep other spending unchanged. This is the smallest increase estimated to reach your goal among the expenses tested, not a guaranteed return.</p>
    </div>}
    <p>Goal: <strong>{amount(goal!, units)}</strong> {result.outcome?.label}.
      {result.usual_result != null && <> At usual spending, the spending model estimates <strong>{amount(result.usual_result, units)}</strong>.</>}</p>
    {Boolean(result.scenarios?.length) && <div className="overflow-x-auto"><table className="w-full text-left text-sm">
      <caption className="pb-2 text-left font-medium">Each row is a separate test. Do not add the results together.</caption>
      <thead><tr>{["Expense", "Usual spend", "Extra spend", "Expected result", "Estimated gain (model range)", ...(result.definition.contribution_margin_pct != null ? ["Gain after extra cost"] : []), "Assessment"].map(title => <th key={title} className="border-b p-2">{title}</th>)}</tr></thead>
      <tbody>{result.scenarios!.map(row => <tr key={row.name}>
        <th className="border-b p-2">{row.name}</th>
        <td className="border-b p-2">{amount(row.current, currency)}</td><td className="border-b p-2">{amount(row.extra, currency)}</td>
        <td className="border-b p-2">{amount(row.suggested_result, units)}</td>
        <td className="border-b p-2">{amount(row.additional_result, units)} ({amount(row.lower, units)} to {amount(row.upper, units)})</td>
        {row.contribution_after_cost != null && <td className="border-b p-2">{amount(row.contribution_after_cost, currency)}</td>}
        <td className="border-b p-2">{row.reason || (row.name === best?.name ? "Suggested test" : "Also estimated to reach the goal")}</td>
      </tr>)}</tbody></table></div>}
  </section>
}
