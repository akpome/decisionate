import { amount, recommendedScenario, type BudgetResult } from "./types"

export function ExtraSpendingResults({ result }: { result: BudgetResult }) {
  const { currency, outcome_goal: goal } = result.definition
  const units = result.outcome?.currency
  const best = recommendedScenario(result)
  const rows = result.scenarios ?? []
  const percentages = result.definition.budget == null
  const compareGoal = percentages && goal != null
  const showContribution = result.definition.contribution_margin_pct != null
  return <section className="space-y-4 border-y py-5">
    {best && <div><h3>Spending test to consider</h3>
      <p className="mt-2 text-lg font-semibold">{result.goal_status === "reached" && goal != null
        ? `To reach ${amount(goal, units)} ${result.outcome?.label || "in the selected outcome"}, test a ${best.increase_pct}% increase in ${best.name} spending (${amount(best.extra, currency)} extra).`
        : `Test an extra ${amount(best.extra, currency)} on ${best.name}.`}</p>
      <p>{result.goal_status === "reached" ? "This is the lowest-cost supported test estimated to reach your goal."
        : best.increase_pct != null ? `That's ${best.increase_pct}% above usual spending. This is the lowest-cost increase supported by the model.`
        : "This is the smallest increase estimated to reach your goal among the expenses tested."} Keep other spending unchanged. The result is not guaranteed.</p>
      <p className="mt-2 text-sm">Raise {best.name} spending to <strong>{amount(best.suggested, currency)}</strong>. Estimated result: <strong>{amount(best.suggested_result, units)} {result.outcome?.label}</strong>, about <strong>{amount(best.additional_result, units)}</strong> more than at usual spending.</p>
    </div>}
    {result.usual_result != null && <p>At usual spending, the spending model estimates <strong>{amount(result.usual_result, units)}</strong> {result.outcome?.label}.</p>}
    {goal != null && <p>Goal: <strong>{amount(goal, units)}</strong> {result.outcome?.label}.
      {(result.goal_status === "already_met" || (!result.goal_status && percentages && result.usual_result != null && result.usual_result >= goal)) && " The model already meets it at usual spending."}</p>}
    {rows.length > 0 && <div className="overflow-x-auto"><table className="w-full min-w-[680px] text-left text-sm [overflow-wrap:normal]">
      <caption className="pb-2 text-left font-medium">Each row is a separate test. Do not add the results together.</caption>
      <thead><tr>{["Expense", ...(percentages ? ["Increase"] : []), "Usual spend", "Extra spend", "Expected result",
        "Estimated gain (range)",
        ...(showContribution ? ["Gain after extra cost"] : []), ...(compareGoal ? ["Compared with goal"] : []), "Assessment"].map(title => <th key={title} scope="col" className={`border-b p-2${title === "Expense" ? " min-w-24" : ""}`}>{title}</th>)}</tr></thead>
      <tbody>{rows.map(row => <tr key={`${row.name}:${row.increase_pct ?? "goal"}`} className={row === best ? "bg-emerald-50" : undefined}>
        <th scope="row" className="min-w-24 max-w-52 break-words border-b p-2">{row.name}</th>
        {percentages && <td className="border-b p-2">{row.increase_pct}%</td>}
        <td className="border-b p-2">{amount(row.current, currency)}</td><td className="border-b p-2">{amount(row.extra, currency)}</td>
        <td className="border-b p-2">{row.suggested_result != null ? amount(row.suggested_result, units) : "Not estimated"}</td>
        <td className="border-b p-2">{row.additional_result != null && row.lower != null && row.upper != null
          ? `${amount(row.additional_result, units)} (${amount(row.lower, units)} to ${amount(row.upper, units)})` : "Not estimated"}</td>
        {showContribution && <td className="border-b p-2">{row.contribution_after_cost != null ? amount(row.contribution_after_cost, currency) : "Not estimated"}</td>}
        {compareGoal && <td className="border-b p-2">{row.suggested_result == null ? "Not estimated"
          : row.first_goal_hit ? <strong>First estimate to meet goal</strong>
          : (row.meets_goal ?? row.suggested_result >= goal) ? "Meets goal in model"
          : row.suggested_result >= goal ? "Just below goal before rounding" : `${amount(goal - row.suggested_result, units)} short`}</td>}
        <td className="border-b p-2">{row.reason || (row === best ? "Suggested test" : percentages ? "Supported increase" : "Also estimated to reach the goal")}</td>
      </tr>)}</tbody></table></div>}
  </section>
}
