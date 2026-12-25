import type { ReportInputAnalysis, ReportOutcomeForecast } from "./report-outcome-forecast"
import { formatReportValue } from "./types"

export const contributionPercent = (value: number) => `${value > 0 && value < .05 ? "<0.1" : value.toFixed(1)}%`

type Metric = ReportOutcomeForecast["metric"]
type ReadyModel = Extract<Extract<ReportOutcomeForecast, { status: "ready" }>["regression"], { status: "ready" }>
const inputName = (m: Metric) => m.dataset_label ? `${m.label} (${m.dataset_label})` : m.label

export function spendingShiftAdvice(model: ReadyModel, outcome: Metric, period: string) {
  const shift = model.spending_shift
  if (!shift) return null
  if (shift.status === "unavailable") return shift.reason
  const { decrease, increase } = shift
  const donor = model.inputs.find(i => i.metric.id === decrease.id)
  const receiver = model.inputs.find(i => i.metric.id === increase.id)
  if (!donor || !receiver) return null
  const money = (n: number) => formatReportValue(n, shift.currency)
  const delay = Math.max(decrease.lag, increase.lag)
  return `If your goal is higher ${outcome.label}, only try this test if both expenses can directly affect the outcome and do not overlap. Test moving ${money(shift.amount)} per ${period}: reduce ${inputName(donor.metric)} by ${contributionPercent(decrease.percent)} (from ${money(decrease.before)} to ${money(decrease.after)}) and increase ${inputName(receiver.metric)} by ${contributionPercent(increase.percent)} (from ${money(increase.before)} to ${money(increase.after)}). Total spending stays the same. If you maintain this split and other factors stay steady, the modeled difference is about +${formatReportValue(shift.outcome_change, outcome.currency)} in ${outcome.label} per ${period} once both delays have passed (${delay} ${period}${delay === 1 ? "" : "s"}). Measure the actual result; this result is not guaranteed.`
}

// Use the saved model results, not a new prediction: shared and reopened reports
// should tell the same story even if the underlying datasets have since changed.
export function forecastTakeaways(forecast: ReportOutcomeForecast | ReportInputAnalysis, inputCount: number) {
  const { metric } = forecast
  if (forecast.status === "unavailable") return {
    outlook: forecast.reason,
    contributions: null, nextStep: null,
  }
  const period = forecast.grain === "weekly" ? "week" : "day"
  const value = (n: number) => formatReportValue(n, metric.currency)
  let outlook = ""
  let monitor = ""
  if ("points" in forecast) {
    const horizon = forecast.points.length
    const next = value(forecast.forecast_average), recent = value(forecast.recent_average)
    const comparison = next === recent ? "about the same as" : forecast.forecast_average > forecast.recent_average ? "up from" : "down from"
    outlook = `The baseline forecast for ${metric.label} is ${next} per ${period} for the ${horizon} ${period}s starting ${forecast.points[0].period}, ${comparison} the previous average of ${recent} per ${period}. It assumes no changes to your inputs.`
    monitor = `Compare actual ${metric.label} with the forecast as each ${period} closes.`
  }
  const model = forecast.regression
  if (!model) return { outlook, contributions: inputCount === 1 ? "One input can be compared with the outcome, but no contribution percentages were calculated." : null, nextStep: monitor }
  if (model.status === "insufficient") return { outlook, contributions: `No reliable input shares: ${model.reason}${model.revenue_breakdown ? " No reliable revenue breakdown was calculated." : ""}`, nextStep: monitor }

  const shares = model.inputs.map(({ metric: input, share }) => `${inputName(input)}: ${contributionPercent(share)}`).join("; ")
  let contributions = model.inputs.length > 1
    ? `Share of the inputs' predictive value for ${metric.label}: ${shares}. These percentages are not shares of actual revenue or proof of cause.`
    : `The selected input improved predictions of ${metric.label} over the outcome-only benchmark.`
  const breakdown = model.revenue_breakdown
  if (breakdown?.status === "ready") {
    if (breakdown.basis === "modeled_components") {
      const expenses = breakdown.expenses.map(row => {
        const input = model.inputs.find(item => item.metric.id === row.metric_id)?.metric
        return `${input ? inputName(input) : row.metric_id}: ${value(row.amount)} (${contributionPercent(row.percent)})`
      }).join("; ")
      contributions = `Of ${value(breakdown.observed)} recorded in ${breakdown.matched_periods} of ${breakdown.expected_periods} periods, the full modeled expense contributions are: ${expenses}. Revenue not attributed to selected expenses: ${value(breakdown.unallocated.amount)} (${contributionPercent(breakdown.unallocated.percent)}). This includes other modeled factors and unexplained differences, not proven organic revenue.`
    } else {
      contributions += ` Revenue breakdown: ${value(breakdown.unallocated.amount)} (${contributionPercent(breakdown.unallocated.percent)}) of the ${value(breakdown.observed)} recorded in ${breakdown.matched_periods} of ${breakdown.expected_periods} periods is not allocated to modeled expense changes versus ${breakdown.basis === "zero_spend" ? "the observed zero-spend reference" : "a low-spend reference"}. This saved report uses the older reference method, not full expense contributions.`
    }
  } else if (breakdown?.status === "unavailable") {
    contributions += ` Revenue breakdown unavailable: ${breakdown.reason}`
  }
  const shift = spendingShiftAdvice(model, metric, period)
  if (shift) return { outlook, contributions, nextStep: model.spending_shift?.status === "ready" ? shift : `${shift} ${monitor}` }
  // Inputs are ranked by validated predictive contribution. A high share on its
  // own is not evidence that increasing (or decreasing) that input would help.
  const candidate = model.inputs.find(input => input.scenario)
  if (!candidate?.scenario) return { outlook, contributions, nextStep: `No input change qualified for a test. ${monitor}` }
  const { input_change, input_reference, outcome_change } = candidate.scenario
  const lag = `${candidate.lag} ${period}${candidate.lag === 1 ? "" : "s"} later`
  const nextStep = `Test one change: ${input_change > 0 ? "increase" : "decrease"} ${inputName(candidate.metric)} from ${formatReportValue(input_reference, candidate.metric.currency)} to ${formatReportValue(input_reference + input_change, candidate.metric.currency)} per ${period}, holding the other inputs steady. The model estimates ${metric.label} could be ${value(outcome_change)} higher ${lag}. Check the actual result; this estimate is not guaranteed.`
  return { outlook, contributions, nextStep }
}
