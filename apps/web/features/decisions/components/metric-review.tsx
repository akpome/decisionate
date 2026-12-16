import { formatReportValue } from "@/features/reports/types"

export const roles = ["input", "output"] as const
export type Role = typeof roles[number]
type Period = {start: string; end: string}
export type MetricReview = {
  status: "scheduled" | "waiting" | "ready"; summary: string
  plan: {start: string; review: string; timezone: string; report_id: string | null; lag_days: number; suggested_review?: string} & Record<Role, {
    label: string; dataset_label: string; direction: "increase" | "decrease"; change: number; unit: "percent" | "amount"
    currency: string | null; before: Period; after: Period; date_column: string; filter: {column: string; values: (string | null)[]} | null
  }>
  checks: Partial<Record<Role, {baseline: number | null; target: number | null; actual: number | null; status: string}>>
}
export function readMetricReview(record: object) {
  return (record as {metric_review?: MetricReview | null}).metric_review
}

export function reviewNextStep(review: MetricReview) {
  const { input, output } = review.checks
  if (review.status === "scheduled") return `Record the change and review ${review.plan.output.label} on ${review.plan.review}.`
  if (review.status !== "ready" || !input || !output || ![input, output].every(check => ["met", "missed"].includes(check.status))) {
    return "Verify both date ranges and update missing records. Use an amount target if the starting value was zero."
  }
  if (input.status === "missed") return `Check why ${review.plan.input.label} missed its planned change. Verify the start date and actual amount before judging the result.`
  if (output.status === "missed") return `Do not expand yet. Check the delay and other changes affecting ${review.plan.output.label}. Compare with an unchanged group before repeating the test.`
  return "Both targets were met. Check whether the benefit covered the cost, then repeat with an unchanged comparison group before expanding."
}

export function MetricReviewSummary({review}: {review: MetricReview}) {
  return <section className="space-y-4" aria-label="Decision target checks">
    {review.status === "scheduled" && <p className="text-sm font-medium">{review.summary}</p>}
    <div className="grid gap-4 sm:grid-cols-2">{roles.map(role => {
      const target = review.plan[role], check = review.checks[role]
      const format = (n?: number | null) => n == null ? "Not available" : formatReportValue(n, target.currency)
      const fromZero = check?.baseline === 0 && target.unit === "percent"
      const status = check?.status === "met" ? "Target met" : check?.status === "missed" ? "Target not met" : fromZero ? "Cannot check" : "Waiting for data"
      return <div key={role} className="min-w-0 space-y-2 border-t py-3">
        <h3 className="font-semibold">{role === "input" ? "Did you make the planned change?" : "Did the result reach your target?"}</h3>
        <p className="break-words text-sm">{target.direction === "increase" ? "Increase" : "Decrease"} {target.label} by at least {target.unit === "percent" ? target.change + "%" : format(target.change)}</p>
        <dl className="space-y-1 text-sm">
          <div><dt className="inline">Target: </dt><dd className="inline font-medium">{format(check?.target)}</dd></div>
          {review.status !== "scheduled" && <div><dt className="inline">Actual: </dt><dd className="inline font-medium">{format(check?.actual)} · {status}</dd></div>}
        </dl>
        {check?.baseline == null && <p className="text-xs text-amber-800">There are not enough records to calculate the starting value.</p>}
        {fromZero && <p className="text-xs text-amber-800">A percentage change cannot be measured from zero.</p>}
        <details className="text-sm text-gray-600">
          <summary className="cursor-pointer">Show the evidence</summary>
          <dl className="mt-2 space-y-1">
            <div><dt className="inline">Starting value: </dt><dd className="inline">{format(check?.baseline)}</dd></div>
            <div><dt className="inline">{role === "input" ? "Action metric" : "Outcome metric"}: </dt><dd className="inline">{target.dataset_label} / {target.label}</dd></div>
            <div><dt className="inline">Date column: </dt><dd className="inline">{target.date_column}</dd></div>
            {target.filter && <div><dt className="inline">{target.filter.column}: </dt><dd className="inline">{target.filter.values.map(v => v ?? "Missing").join(", ")}</dd></div>}
            <div><dt className="inline">Starting period: </dt><dd className="inline">{target.before.start} to {target.before.end}</dd></div>
            <div><dt className="inline">Review period: </dt><dd className="inline">{target.after.start} to {target.after.end}</dd></div>
          </dl>
        </details>
      </div>
    })}</div>
    {review.plan.lag_days > 0 && <details className="text-sm text-gray-600">
      <summary className="cursor-pointer">Timing from the source report</summary>
      <p className="mt-2">The source report suggests a {review.plan.lag_days}-day delay. The result window starts after that delay.{review.plan.suggested_review && ` Suggested review: ${review.plan.suggested_review}.`}</p>
    </details>}
    <p className="break-words text-sm"><strong>Next step: </strong>{reviewNextStep(review)}</p>
    {review.status === "ready" && <p className="text-sm text-gray-600">These checks show whether the numbers reached your targets, not whether the action caused the result.</p>}
  </section>
}
