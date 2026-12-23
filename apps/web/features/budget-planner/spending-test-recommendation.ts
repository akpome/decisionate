import { amount, isModeledScenario, recommendedScenario, scenarioProjection, type BudgetResult } from "./types"

export function spendingTestRecommendation(result: BudgetResult) {
  const { definition, estimate, outcome } = result
  const { currency, mode, outcome_goal: goal, start_date, weeks } = definition
  const extra = mode === "extra_spending"
  const spend = (value: number) => amount(value, currency)
  const outcomeValue = (value: number) => `${amount(value, outcome?.currency)} ${outcome?.label || "for the selected outcome"}`
  const period = `the ${weeks}-week test starting ${start_date}`
  const review = `Record actual spending and ${outcome?.label || "the outcome"} for ${period}, and compare with an unchanged group over the same dates.`
  const usual = extra ? result.usual_result : estimate?.usual_result
  const breakdown = result.result_breakdown
  function unallocated(resultProjection?: ReturnType<typeof scenarioProjection>) {
    if (breakdown?.status === "unavailable") return ` Modeled result breakdown unavailable: ${breakdown.reason}`
    if (breakdown?.status !== "ready") return ""
    const balance = breakdown.usual.unallocated
    const reference = breakdown.basis === "zero_spend" ? "observed zero spending" : "an observed low-spending reference"
    return ` Relative to ${reference}, the unallocated result at usual spending is ${outcomeValue(balance.amount)} (${balance.percent.toFixed(1)}%).${resultProjection ? ` Under the suggested test, the unallocated result is ${outcomeValue(resultProjection.unallocated.amount)} (${resultProjection.unallocated.percent.toFixed(1)}% of its expected total).` : ""} It is not proof of ${outcome?.currency ? "organic revenue" : "results independent of spending"}. These totals come from the spending model, not the separate forecast.`
  }
  const comparison = (projected: number, gain: number, lower: number, upper: number) => {
    const baseline = usual == null ? "" : `, versus ${outcomeValue(usual)} ${extra ? "at usual spending" : "with the recent mix at the same budget"}`
    const target = goal == null ? "" : projected < goal
      ? ` That is still ${outcomeValue(goal - projected)} below your goal of ${amount(goal, outcome?.currency)}.`
      : extra && usual != null && usual >= goal
      ? ` Usual spending already meets the goal of ${amount(goal, outcome?.currency)} in the model.`
      : ` That meets the goal of ${amount(goal, outcome?.currency)} in the model.`
    return `The spending model estimates ${outcomeValue(projected)} for ${period}${baseline}. Estimated gain: ${outcomeValue(gain)} (${amount(lower, outcome?.currency)} to ${amount(upper, outcome?.currency)}).${target}`
  }

  if (extra) {
    const rows = (result.scenarios ?? []).filter(isModeledScenario)
    const suggested = recommendedScenario(result)
    if (suggested) {
      const percent = suggested.increase_pct != null ? ` (${suggested.increase_pct}% more)` : ""
      return {
        title: `Test an extra ${spend(suggested.extra)} on ${suggested.name}`,
        decisionBrief: `Raise ${suggested.name} from ${spend(suggested.current)} to ${spend(suggested.suggested)}${percent} for ${period}. Keep other expenses unchanged.`,
        reason: `${comparison(suggested.suggested_result, suggested.additional_result, suggested.lower, suggested.upper)}${unallocated(scenarioProjection(result, suggested) ?? (breakdown?.status === "ready" ? breakdown.suggested : undefined))} ${review}`,
      }
    }
    if (definition.budget != null && usual != null && goal != null && usual >= goal) {
      return {
        title: "Keep spending at its usual level",
        decisionBrief: `The spending model estimates ${outcomeValue(usual)} at usual spending for ${period}. That already meets the goal of ${amount(goal, outcome?.currency)} in the model.`,
        reason: `You do not need extra spending to reach the goal in this estimate.${unallocated(undefined)} Check the actual result once the test period ends.`,
      }
    }
    const best = rows.reduce<(typeof rows)[number] | undefined>((highest, row) =>
      !highest || row.suggested_result > highest.suggested_result ? row : highest, undefined)
    const gap = best && goal != null && best.suggested_result < goal
      ? ` That is ${outcomeValue(goal - best.suggested_result)} short of the goal.` : ""
    return {
      title: "No spending increase supported",
      decisionBrief: best
        ? `The highest modeled result for ${period} was ${outcomeValue(best.suggested_result)}, testing ${spend(best.extra)} extra on ${best.name}.${gap}`
        : `Do not raise spending based on this test for ${period}.`,
      reason: `${best?.reason || result.checks[0] || "The test did not establish a supported increase."}${unallocated(undefined)}`,
    }
  }

  // Compare rounded cents so unchanged allocations aren't reported as moves.
  const moves = result.allocations.flatMap(row => {
    const cents = Math.round(row.suggested * 100) - Math.round(row.current * 100)
    return cents ? [`${cents > 0 ? "increase" : "decrease"} ${row.name} by ${spend(Math.abs(cents) / 100)}`] : []
  })
  if (result.status === "ready" && definition.budget != null && estimate?.suggested_result != null && moves.length) {
    return {
      title: "Test a different spending split",
      decisionBrief: `Keep the total at ${spend(definition.budget)} for ${period}: ${moves.join("; ")}.`,
      reason: `${comparison(estimate.suggested_result, estimate.additional_result, estimate.lower, estimate.upper)} ${review}`,
    }
  }
  return {
    title: "Keep the current spending mix",
    decisionBrief: `The test did not support moving money between expenses for ${period}.`,
    reason: result.checks[0] || "Do not change the split based on this estimate.",
  }
}
