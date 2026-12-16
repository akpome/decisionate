import type { ReportOutcomeForecast } from "./report-outcome-forecast"
import { formatReportValue } from "./types"

export const contributionPercent = (value: number) => `${value > 0 && value < .05 ? "<0.1" : value.toFixed(1)}%`

// Use the saved model results, not a new prediction: shared and reopened reports
// should tell the same story even if the underlying datasets have since changed.
export function forecastTakeaways(forecast: ReportOutcomeForecast, inputCount: number) {
  const { metric } = forecast
  if (forecast.status === "unavailable") return {
    outlook: `No forecast for ${metric.label}: ${forecast.reason}`,
    contributions: null, nextStep: null,
  }
  const period = forecast.grain === "weekly" ? "week" : "day"
  const horizon = forecast.points.length
  const value = (n: number) => formatReportValue(n, metric.currency)
  const next = value(forecast.forecast_average), recent = value(forecast.recent_average)
  const comparison = next === recent ? "about the same as" : forecast.forecast_average > forecast.recent_average ? "up from" : "down from"
  const outlook = `The baseline forecast for ${metric.label} is ${next} per ${period} for the ${horizon} ${period}s starting ${forecast.points[0].period}, ${comparison} the previous average of ${recent} per ${period}. It assumes no changes to your inputs.`
  const monitor = `Compare actual ${metric.label} with the forecast as each ${period} closes.`
  const model = forecast.regression
  if (!model) return { outlook, contributions: inputCount === 1 ? "One input can be compared with the outcome, but no contribution percentages were calculated." : null, nextStep: monitor }
  if (model.status === "insufficient") return { outlook, contributions: `No reliable input shares: ${model.reason}`, nextStep: monitor }

  const inputName = (m: typeof metric) => m.dataset_label ? `${m.label} (${m.dataset_label})` : m.label
  const shares = model.inputs.map(({ metric: input, share }) => `${inputName(input)}: ${contributionPercent(share)}`).join("; ")
  const contributions = `Share of the inputs' predictive value for ${metric.label}: ${shares}. These percentages are not shares of actual revenue or proof of cause.`
  // Inputs are ranked by validated predictive contribution. A high share on its
  // own is not evidence that increasing (or decreasing) that input would help.
  const candidate = model.inputs.find(input => input.scenario)
  if (!candidate?.scenario) return { outlook, contributions, nextStep: `No input change qualified for a test. ${monitor}` }
  const { input_change, input_reference, outcome_change } = candidate.scenario
  const lag = `${candidate.lag} ${period}${candidate.lag === 1 ? "" : "s"} later`
  const nextStep = `Test one change: ${input_change > 0 ? "increase" : "decrease"} ${inputName(candidate.metric)} from ${formatReportValue(input_reference, candidate.metric.currency)} to ${formatReportValue(input_reference + input_change, candidate.metric.currency)} per ${period}, holding the other inputs steady. The model estimates ${metric.label} could be ${value(outcome_change)} higher ${lag}. Check the actual result; this estimate is not included in the baseline forecast.`
  return { outlook, contributions, nextStep }
}
