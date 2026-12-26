import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import vm from "node:vm"
import test from "node:test"

const require = createRequire(import.meta.url), ts = require("typescript"), React = require("react")
const { renderToStaticMarkup } = require("react-dom/server")
const read = path => readFileSync(new URL(path, import.meta.url), "utf8")
function load(path, imports = {}) {
  const loaded = { exports: {} }
  vm.runInNewContext(ts.transpileModule(read(path), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText,
    { module: loaded, exports: loaded.exports, require: key => imports[key] || require(key), Date, Set })
  return loaded.exports
}
const defaults = load("../features/relationships/defaults.ts")
const pairs = load("../features/reports/pair-directions.ts")
const workflow = load("../features/reports/report-workflow.ts", { "@/features/relationships/defaults": defaults, "./pair-directions": pairs })
const { reportSetupIssue, reportMetadataIssue, defaultReportQuestion, reportNextSteps } = workflow
const spend = { dataset_id: 1, metric_key: "spend" }, sales = { dataset_id: 2, metric_key: "sales" }
const definition = updates => ({ name: "Sales review", business_question: "", scope: "multi", include_relationships: true,
  metrics: [{ ...spend, date_column: "date" }, { ...sales, date_column: "date" }],
  relationship_roles: { outcome: sales, inputs: [spend] },
  date_range: { start: "2026-01-01", end: "2026-01-31" }, filters: { minimum_observations: 30 }, lag: { minimum: 0, maximum: 12 }, ...updates })

test("report readiness names the missing input and supports all three report modes", () => {
  assert.equal(reportSetupIssue(definition(), false, 1), "")
  assert.match(reportSetupIssue(definition({ metrics: [] }), false, 0), /Choose at least one metric/)
  const one = definition({ metrics: [definition().metrics[0]] })
  assert.equal(reportSetupIssue(one, false, 0), "")
  assert.equal(reportSetupIssue({ ...one, scope: "single" }, false, 0), "")
  const savedWithoutCorrelation = definition({ include_relationships: false, filters: {}, lag: {} })
  assert.match(reportSetupIssue(savedWithoutCorrelation, false, 0), /Minimum historical observations/)
  assert.match(reportSetupIssue(savedWithoutCorrelation, true, 0), /Minimum historical observations/)
  assert.equal(reportSetupIssue({ ...savedWithoutCorrelation, relationship_roles: undefined }, true, 0), "")
  assert.match(reportSetupIssue(definition({ metrics: [{ dataset_id: 1 }, { dataset_id: 2 }] }), false, 0), /date column/)
  assert.match(reportSetupIssue(definition({ metrics: Array.from({ length: 26 }, (_, dataset_id) => ({ dataset_id, date_column: "date" })) }), false, 0), /25 metrics/)
})

test("role-based reports ignore correlation settings until both roles are assigned, and legacy weekly timing still works", () => {
  const noRoles = definition({ relationship_roles: undefined })
  assert.equal(reportSetupIssue(noRoles, false, 0), "")
  assert.match(defaultReportQuestion(noRoles, false), /What changed/)
  assert.equal(reportSetupIssue(noRoles, true, 1), "")
  assert.equal(reportSetupIssue(definition({ relationship_roles: { outcome: sales, inputs: [sales] }, lag: { maximum: 0 } }), false, 0), "")
  assert.match(reportSetupIssue(definition({ lag: { minimum: 0, maximum: 0 } }), false, 0), /Maximum delay/)
  assert.equal(reportSetupIssue(definition({ lag: { minimum: 0, maximum: 0 }, relationship_roles: undefined }), true, 1), "")
})

test("manual windows are validated but weekly dates remain automatic", () => {
  for (const date_range of [{ start: "", end: "" }, { start: "2026-02-30", end: "2026-03-05" }, { start: "bad", end: "2026-01-31" }]) {
    assert.match(reportSetupIssue(definition({ date_range }), false, 1), /valid start and end/)
    assert.equal(reportSetupIssue(definition({ date_range }), true, 1), "")
  }
  assert.match(reportSetupIssue(definition({ date_range: { start: "2026-02-01", end: "2026-01-01" } }), false, 1), /end date/)
  assert.equal(reportSetupIssue(definition({ date_range: { start: "2026-01-01", end: "2026-01-01" } }), false, 1), "")
})

test("dimension and relationship limits have actionable messages", () => {
  assert.match(reportSetupIssue(definition({ dimension_filters: [{ dataset_id: 1, values: [] }] }), false, 1), /Choose a value/)
  assert.equal(reportSetupIssue(definition({ dimension_filters: [{ dataset_id: 9, values: [] }] }), false, 1), "")
  for (const minimum_observations of [0, 23, 30.5, NaN, 3654]) assert.match(reportSetupIssue(definition({ filters: { minimum_observations } }), false, 1), /Minimum historical observations/)
  for (const maximum of [-1, 0.5, 13, NaN]) assert.match(reportSetupIssue(definition({ lag: { minimum: 0, maximum } }), false, 1), /Maximum delay/)
  assert.match(reportSetupIssue(definition(), false, 1001), /Remove some relationship pairs/)
})

test("a checked Performance Insights section needs its own saved report, even with other saved analyses", () => {
  const draft = definition({ metrics: [], weekly_tools: [{ kind: "profit", setup_id: "saved-profit" }] })
  assert.equal(reportSetupIssue({ ...draft, compareMetrics: false }, true, 0), "")
  assert.equal(reportSetupIssue({ ...draft, compareMetrics: true }, true, 0), "Choose a saved Performance Insights report.")
})

test("an optional question receives a valid purpose without changing user wording or the original draft", () => {
  const value = definition(), before = JSON.stringify(value)
  assert.equal(reportMetadataIssue(value), "")
  assert.match(defaultReportQuestion(value, false), /move before the outcome/)
  assert.match(defaultReportQuestion({ ...value, scope: "single", relationship_roles: undefined }, false), /What changed/)
  assert.match(defaultReportQuestion(definition({ relationship_roles: { outcome: sales, inputs: [] } }), false), /selected outcome/)
  assert.match(defaultReportQuestion(value, true), /last week/)
  assert.match(reportMetadataIssue({ ...value, business_question: "Why?" }), /more detail/)
  assert.match(reportMetadataIssue({ ...value, name: " " }), /report name/)
  assert.equal(JSON.stringify(value), before)
  const source = read("../features/reports/report-workspace.tsx")
  assert.match(source, /business_question: selected.business_question.trim\(\) \|\| defaultReportQuestion\(settings, weekly\)/)
  assert.match(source, /if \(analysisSubmission.current \|\| previewDisabled\) return/)
  assert.match(source, /aria-describedby=\{!definition.impact && previewIssue \? "report-preview-issue"/)
  assert.match(source, /\{!weekly && reportDetails\}[\s\S]*?metricSetup/)
  assert.match(source, /\{weekly && <details [^\n]+>Report details<\/summary>\{reportDetails\}<\/details>\}/)
  assert.match(source, /Business question \(optional\)/)
  assert.doesNotMatch(source, /Business question[^\n]+required/)
})

const reportTypes = load("../features/reports/types.ts", { "@/features/relationships/defaults": defaults, "./pair-directions": pairs })
const forecastCopy = load("../features/reports/forecast-takeaways.ts", { "./types": reportTypes })
const { ReportTakeaways } = load("../features/reports/report-takeaways.tsx", {
  "./forecast-takeaways": forecastCopy,
  "./report-anomalies": load("../features/reports/report-anomalies.tsx", { "./types": reportTypes }),
  "./report-workflow": workflow, "@/features/ai/lib/analysis-copy": { getAIAnalysisProvenance: () => "Rules fallback" },
})
test("report takeaways distinguish four shared anomaly dates from eight metric flags", () => {
  const periods = ["2026-03-16", "2026-03-23", "2026-07-20", "2026-07-27"]
  const anomalies = periods.map((period, index) => ({ period, direction: index === 2 ? "high" : "low" }))
  const report = { grain: "weekly", recommendations: [], observations: [], ai_analysis: { summary: "Sales changed.", risks: [] },
    anomaly_analysis: { metrics: [{ anomalies }, { anomalies }] } }
  const html = renderToStaticMarkup(React.createElement(ReportTakeaways, { report }))
  assert.match(html, /4 unusual weeks, with 8 metric flags across 2 metrics \(6 below expected, 2 above\)/)
  assert.match(html, /Period starts: 2026-03-16, 2026-03-23, 2026-07-20, 2026-07-27/)
  for (const date of periods) assert.equal(html.split(date).length, 2)
})

test("forecast summary separates revenue outlook, predictive shares and a qualified spending test", () => {
  const metric = { label: "Net sales", currency: "CAD" }
  const forecast = { metric, status: "ready", grain: "weekly", recent_average: 850, forecast_average: 800,
    points: Array.from({ length: 4 }, () => ({ period: "2026-12-14" })) }
  const inputs = [{ metric: { label: "Spend", dataset_label: "Search", currency: "CAD" }, share: 68, lag: 1 },
    { metric: { label: "Spend", dataset_label: "Display", currency: "CAD" }, share: 32, lag: 2,
      scenario: { input_change: -5, input_reference: 100, outcome_change: 12 } }]
  const result = forecastCopy.forecastTakeaways({ ...forecast, regression: { status: "ready", inputs } }, 2)
  assert.match(result.outlook, /CA\$800.00 per week for the 4 weeks starting 2026-12-14, down from the previous average of CA\$850.00/)
  assert.match(result.contributions, /Spend \(Search\): 68.0%; Spend \(Display\): 32.0%/)
  assert.match(result.contributions, /not shares of actual revenue/)
  assert.match(result.nextStep, /decrease Spend \(Display\) from CA\$100.00 to CA\$95.00/)
  assert.match(result.nextStep, /Net sales could be CA\$12.00 higher 2 weeks later/)
  assert.match(forecastCopy.forecastTakeaways(forecast, 1).contributions, /no contribution percentages/)
  assert.equal(forecastCopy.forecastTakeaways(forecast, 0).contributions, null)
  assert.match(forecastCopy.forecastTakeaways({ ...forecast, regression: { status: "insufficient", reason: "Not enough shared history." } }, 2).contributions, /No reliable input shares: Not enough shared history/)
  assert.match(forecastCopy.forecastTakeaways({ ...forecast, regression: { status: "ready", inputs: [inputs[0]] } }, 2).nextStep, /No input change qualified/)
  const unavailable = forecastCopy.forecastTakeaways({ metric, status: "unavailable", reason: "Choose daily or weekly grouping." }, 2)
  assert.match(unavailable.outlook, /Choose daily or weekly grouping/)
  assert.equal(unavailable.nextStep, null)
})
test("revenue breakdown displays recorded totals and the unallocated balance separately from predictive percentages", () => {
  const { OutcomeForecast } = load("../features/reports/report-outcome-forecast.tsx", {
    "./types": reportTypes, "./forecast-takeaways": forecastCopy,
    "./revenue-breakdown": load("../features/reports/revenue-breakdown.tsx", { "./types": reportTypes, "./forecast-takeaways": forecastCopy }),
    "@/features/dashboard/components/dashboard-chart": { FullscreenChartArea: ({ children }) => children },
    "@/features/dashboard/components/forecast-chart": { ForecastChart: () => null },
  })
  const metric = { id: "1:sales", label: "Net sales", currency: "CAD", dataset_label: "Store" }
  const input = { metric: { id: "2:spend", label: "Ad spend", currency: "CAD", dataset_label: "Ads" }, lag: 1, share: 100 }
  const regression = { status: "ready", observations: 150, validation_periods: 30, error_reduction_percent: 25, inputs: [input],
    revenue_breakdown: { status: "ready", basis: "observed_low_spend", matched_periods: 4, expected_periods: 5,
      window: { start: "2026-11-02", end: "2026-11-29" }, observed: 10000,
      baseline: { amount: 5000, percent: 50 }, unexplained: { amount: -500, percent: -5 },
      allocated: { amount: 5500, percent: 55, lower: 5000, upper: 6000 }, reference_date: "2026-09-07",
      unallocated: { amount: 4500, percent: 45, lower: 4000, upper: 5000 },
      expenses: [{ metric_id: "2:spend", reference_spend: 100, lag: 1, amount: 5500, percent: 55 }] } }
  const forecast = { metric, status: "ready", grain: "weekly", history_end: "2026-11-23", history: [],
    points: [{ period: "2026-11-30", value: 2500 }], forecast_average: 2500, recent_average: 2400, regression }
  const html = renderToStaticMarkup(React.createElement(OutcomeForecast, { forecast }))
  assert.match(html, /Modeled revenue breakdown/)
  assert.match(html, /Revenue not allocated to modeled expense changes/)
  assert.match(html, /95% model range: CA\$4,000\.00 to CA\$5,000\.00/)
  assert.match(html, /Spending mix recorded for the week starting 2026-09-07/)
  assert.match(html, /1-week delay/)
  assert.match(html, /CA\$4,500\.00.*45\.0%/)
  assert.match(html, /4\/5 complete weeks matched/)
  assert.match(html, /A zero-spending baseline could not be established/)
  assert.match(html, /Unexplained difference/)
  assert.doesNotMatch(html, /100\.0% of modeled input contribution/)
  const summary = forecastCopy.forecastTakeaways(forecast, 1)
  assert.match(summary.contributions, /CA\$4,500\.00 \(45\.0%\).*not allocated.*low-spend reference/)
  assert.doesNotMatch(summary.contributions, /100\.0%/)
  const fullForecast = { ...forecast, regression: { ...regression,
    inputs: [{ ...input, lag_start: 2, lag: 4 }],
    revenue_breakdown: { ...regression.revenue_breakdown, basis: "modeled_components",
      reference_date: undefined, baseline: { amount: 3000, percent: 30 },
      allocated: { amount: 7500, percent: 75 }, unallocated: { amount: 2500, percent: 25 },
      expenses: [{ metric_id: "2:spend", matched_spend: 400, lag_start: 2, lag: 4, adjusted_correlation: 0.813,
        amount: 7500, percent: 75 }] } } }
  const fullHtml = renderToStaticMarkup(React.createElement(OutcomeForecast, { forecast: fullForecast }))
  assert.match(fullHtml, /2 to 4 weeks after spending/)
  assert.match(fullHtml, /Adjusted correlation: 0.81/)
  assert.doesNotMatch(html, /Adjusted correlation/)
  assert.match(fullHtml, /Revenue not attributed to selected expenses/)
  assert.match(fullHtml, /CA\$7,500\.00/)
  assert.match(fullHtml, /Not attributed to selected expenses/)
  assert.match(fullHtml, /CA\$2,500\.00.*25\.0%/)
  assert.match(fullHtml, /unexplained difference of/)
  assert.doesNotMatch(fullHtml, /Reference spend|older reference-spending method/)
  const fullSummary = forecastCopy.forecastTakeaways(fullForecast, 1)
  assert.match(fullSummary.contributions, /full modeled expense contributions.*Ad spend \(Ads\): CA\$7,500\.00 \(75\.0%\)/)
  assert.match(fullSummary.contributions, /Revenue not attributed to selected expenses: CA\$2,500\.00 \(25\.0%\)/)
  assert.doesNotMatch(fullSummary.contributions, /low-spend reference/)
})
test("return results reconcile recorded channel revenue against independent sales total", () => {
  const { PerformanceResults } = load("../features/performance/performance-results.tsx", {
    "@/features/reports/revenue-breakdown": load("../features/reports/revenue-breakdown.tsx", { "./types": reportTypes, "./forecast-takeaways": forecastCopy }),
    "@/features/reports/forecast-takeaways": forecastCopy,
    "@/components/charts/metric-bar": { MetricBar: () => null },
  })
  const result = { definition: { kind: "return", return_view: "by_channel", currency: "CAD", items: [{ costs: [{}] }], date_range: { start: "2026-11-01", end: "2026-11-30" } },
    rows: [{ name: "Search", ready: true, revenue: 800, costs: 200, return_per_dollar: 4, issues: [] }],
    headline: "Recorded return", basis: "Credited sales", next_action: "", limitations: [], generated_at: "2026-12-01",
    revenue_breakdown: { status: "ready", kind: "recorded", observed: 1000, channels: [{ name: "Search", amount: 800, percent: 80 }],
      unallocated: { amount: 200, percent: 20 } } }
  const html = renderToStaticMarkup(React.createElement(PerformanceResults, { result }))
  assert.match(html, /Recorded revenue breakdown/)
  assert.match(html, /CA\$200\.00 \(20\.0%\)/)
  assert.match(html, /Business-wide total/)
  assert.match(html, /not proof of organic revenue/)
})
test("a screened plan cannot be overridden by a model-generated action or a legacy forecast scenario", () => {
  const report = { action_plan: {}, recommendations: ["Verify the incomplete import."], ai_analysis: { recommendations: ["Double spending."] } }
  assert.deepEqual(reportNextSteps(report, "Cut by 5%."), report.recommendations)
})
test("next steps are deduplicated without inventing an impact amount or losing cautions", () => {
  const report = { recommendations: ["Check sales.", "Review costs.", "", "Ask the team.", "Check the source."], observations: ["Sales rose by 5%."],
    ai_analysis: { summary: "Sales changed.", recommendations: ["Check sales.", " check   sales. "], risks: ["This is not proof of causation."], confidence: "low" } }
  const before = JSON.stringify(report), actions = reportNextSteps(report)
  assert.equal(actions.length, 4)
  const html = renderToStaticMarkup(React.createElement(ReportTakeaways, { report }))
  assert.equal(html.split("Check sales.").length - 1, 1)
  assert.match(html, /More next steps \(1\)/)
  assert.match(html, /This is not proof of causation/)
  assert.match(html, /low confidence/)
  assert.match(html, /Rules fallback/)
  assert.doesNotMatch(html, /estimated impact|profit increased|CA\$/i)
  assert.equal(JSON.stringify(report), before)
})

test("reports without AI or a supported action still show available evidence honestly", () => {
  const html = renderToStaticMarkup(React.createElement(ReportTakeaways, { report: { recommendations: [], observations: ["No earlier comparison is available."] } }))
  assert.match(html, /No earlier comparison/)
  assert.match(html, /No supported next step/)
  assert.doesNotMatch(html, /confidence|AI-selected/)
})
