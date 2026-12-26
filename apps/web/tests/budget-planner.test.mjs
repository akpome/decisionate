import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import vm from "node:vm"
import test from "node:test"

const require = createRequire(import.meta.url), ts = require("typescript"), React = require("react")
const { renderToStaticMarkup } = require("react-dom/server")
const root = new URL("../features/budget-planner/", import.meta.url)
function module(name, imports = {}, globals = {}) {
  const loaded = { exports: {} }
  const code = ts.transpileModule(readFileSync(new URL(name, root), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText
  vm.runInNewContext(code, { module: loaded, exports: loaded.exports, Date, Intl, URLSearchParams, ...globals, require: name => name in imports ? imports[name] : require(name) })
  return loaded.exports
}
const helpers = module("types.ts")
const handoff = module("forecast-goal.ts")
const { spendingTestRecommendation } = module("spending-test-recommendation.ts", { "./types": helpers })
test("forecast spending tests start on a Monday within the planning window", () => {
  for (const start of ["2027-01-03", "2026-12-07", "2027-01-11"]) assert.equal(handoff.canPlanWeek(start, new Date(2026,11,9)), false)
  assert.equal(handoff.canPlanWeek("2026-12-14", new Date(2026,11,9)), true)
})
test("budget setup follows the reporting calendar instead of the browser date", () => {
  const window = { first_monday: "2026-12-21", last_monday: "2027-01-11", timezone: "UTC" }
  assert.equal(helpers.newBudgetDefinition().start_date, "")
  assert.equal(helpers.newBudgetDefinition(window.first_monday).start_date, "2026-12-21")
  for (const start_date of ["2026-12-14", "2027-01-18"]) {
    assert.match(helpers.budgetSetupIssue({ ...completeDefinition(), start_date }, window), /2026-12-21 through 2027-01-11 \(UTC\)/)
  }
  assert.equal(helpers.budgetSetupIssue({ ...completeDefinition(), start_date: "2027-01-11" }, window), "")
})
const selection = { dataset_id: 1, metric_key: "revenue", date_column: "date", data_grain: "daily" }
function completeDefinition() {
  return { ...helpers.newBudgetDefinition("", "CAD"), budget: 1000, start_date: "2026-11-16", outcome: { ...selection }, options: [2, 3].map(id => ({ ...selection, dataset_id: id, metric_key: "spend", name: `Channel ${id}` })), comparable_spend_confirmed: true, business_context_confirmed: true }
}
test("fixed-budget and extra-spending previews both require the two confirmations", () => {
  for (const mode of ["fixed_split", "extra_spending"]) {
    const complete = { ...completeDefinition(), mode, outcome_goal: 120 }
    assert.match(helpers.budgetSetupIssue({ ...complete, comparable_spend_confirmed: false, business_context_confirmed: false }), /both confirmations/)
    assert.match(helpers.budgetSetupIssue({ ...complete, comparable_spend_confirmed: false }), /do not overlap/)
    assert.match(helpers.budgetSetupIssue({ ...complete, business_context_confirmed: false }), /other business influences/)
    assert.equal(helpers.budgetSetupIssue(complete), "")
  }
})
test("incomplete metrics and dimension values explain what is needed before preview", () => {
  const definition = completeDefinition()
  assert.equal(helpers.budgetSetupIssue(definition), "")
  assert.match(helpers.budgetSetupIssue({ ...definition, outcome: helpers.blankSelection() }), /dataset for the result/)
  assert.match(helpers.budgetSetupIssue({ ...definition, outcome: { ...selection, dimension_filter: { column: "channel", values: [] } } }), /dimension value/)
  assert.match(helpers.budgetSetupIssue({ ...definition, controls: [helpers.blankSelection()] }), /business influence 1/)
})
test("budget readiness rejects invalid numbers, dates, bounds and duplicate sources", () => {
  const definition = completeDefinition()
  for (const patch of [{ budget: 0 }, { budget: NaN }, { budget: Infinity }, { budget: 1e13 }, { budget: 1.005 }, { weeks: 0 }, { weeks: 1.5 }, { weeks: 14 }, { start_date: "2026-11-17" }, { start_date: "2026-02-30" }, { start_date: "" }, { currency: "invalid" }]) {
    assert.ok(helpers.budgetSetupIssue({ ...definition, ...patch }), JSON.stringify(patch))
  }
  const invalidOptions = [
    [definition.options[0], { ...definition.options[1], name: " channel 2 " }],
    [{ ...definition.options[0], minimum: 50, maximum: 10 }, definition.options[1]],
    [{ ...definition.options[0], minimum: NaN }, definition.options[1]],
    [definition.options[0], { ...definition.options[0], name: "Duplicate source" }],
    [{ ...definition.outcome, name: "Outcome as spend" }, definition.options[1]],
  ]
  for (const options of invalidOptions) assert.ok(helpers.budgetSetupIssue({ ...definition, options }))
  assert.equal(helpers.budgetSetupIssue({ ...definition, options: definition.options.map(option => ({ ...option, minimum: null, maximum: null })) }), "")
  assert.match(helpers.budgetSetupIssue({ ...definition, controls: [definition.outcome] }), /different/)
  definition.options = ["Meta", "Google"].map(value => ({ ...selection, dataset_id: 2, metric_key: "spend", name: value, dimension_filter: { column: "channel", values: [value] } }))
  assert.equal(helpers.budgetSetupIssue(definition), "")
  definition.options[1].dimension_filter.values.push("Meta")
  assert.match(helpers.budgetSetupIssue(definition), /without overlap/)
})
test("new plans have independent empty setup and unconfirmed business assumptions", () => {
  const first = helpers.newBudgetDefinition(), second = helpers.newBudgetDefinition()
  first.options[0].name = "Old channel"; first.outcome.dataset_id = 3
  assert.equal(second.options[0].name, "Option 1")
  assert.equal(second.outcome.dataset_id, 0)
  assert.equal(second.budget, 0)
  assert.equal(second.comparable_spend_confirmed, false)
  assert.equal(second.business_context_confirmed, false)
})

test("one record grain updates the outcome, expenses and business influences without changing their selections", () => {
  const initial = { ...completeDefinition(), controls: [{ ...selection, dataset_id: 4, metric_key: "promotions" }] }
  initial.options[0].data_grain = "weekly"
  assert.equal(helpers.sharedBudgetRecordGrain(initial), null)
  assert.match(helpers.budgetSetupIssue(initial), /choose one record format for all sources/i)
  const weekly = helpers.withBudgetRecordGrain(initial, "weekly")
  assert.equal(helpers.sharedBudgetRecordGrain(weekly), "weekly")
  assert.equal(helpers.budgetSetupIssue(weekly), "")
  assert.equal(weekly.controls[0].data_grain, "weekly")
  assert.equal(weekly.controls[0].metric_key, "promotions")
  assert.equal(weekly.options[0].name, initial.options[0].name)
  assert.equal(initial.outcome.data_grain, "daily")
})

function render(result, step = 0, canSave = true, canDecide = true, forecastGoal) {
  let index = 0
  const hooks = { ...React, useState(initial) { const at = index++; const state = at === 1 ? result : at === 2 ? step : typeof initial === "function" ? initial() : initial; return [state, () => {}] } }
  const { BudgetPlanner } = module("budget-planner.tsx", {
    "@/lib/currency": { workspaceCurrency: () => "CAD" },
    "@/components/analysis-currency": { AnalysisCurrency: () => null, useAnalysisCurrency: () => ({ detect: () => ({}) }) },
    react: hooks, "next/link": { default: ({ children, ...props }) => React.createElement("a", props, children) },
    "./types": helpers, "./forecast-goal": handoff, "./source-picker": { SourcePicker: () => React.createElement("div", null, "Source picker") },
    "./extra-spending-results": module("extra-spending-results.tsx", { "./types": helpers }),
    "./spending-split-results": module("spending-split-results.tsx", { "./types": helpers }),
    "./result-breakdown": module("result-breakdown.tsx", { "./types": helpers }),
    "./planner.module.css": { default: {} }, "@/lib/api": { correlationRequest: async () => ({ plans: [] }) },
    "@/components/charts/metric-bar": { MetricBar: ({ value, max }) => React.createElement("span", { "data-budget-bar": value, "data-budget-max": max }) },
    "@/components/searchable-select": { SearchableSelect: () => null },
    "@/features/reports/analysis-jobs": { waitForAnalysis: async () => {}, analysisPhaseLabel: value => value },
    "@/features/reports/edit-result-name": module("../reports/edit-result-name.tsx"),
  })
  return renderToStaticMarkup(React.createElement(BudgetPlanner, { userId: "owner", canSave, canDecide, forecastGoal }))
}
const ready = { status: "ready", checks: ["Passed"], limitations: ["Not proof of causation"], definition: { name: "Budget test", weeks: 4, start_date: "2026-11-02", budget: 10000, currency: "CAD" }, outcome: { label: "orders" }, allocations: [{ name: "Channel A", current: 5000, suggested: 6000 }], estimate: { additional_result: 100, lower: 10, upper: 190 } }
const extraResult = {
  ...ready, definition: { ...ready.definition, mode: "extra_spending", outcome_goal: 1150, weeks: 1, start_date: "2026-12-21", budget: 500 },
  outcome: { label: "service orders" }, usual_result: 1104.7, recommended_option: "Workshops",
  scenarios: [{ name: "Workshops", current: 984.91, extra: 142.03, suggested: 1126.94, suggested_result: 1150, additional_result: 45.3, lower: 45.1, upper: 45.6, reason: null }],
}
test("percentage tests need neither a budget nor a goal and select the exact recommended increase", () => {
  assert.equal(helpers.budgetSetupIssue({ ...completeDefinition(), mode: "extra_spending", budget: undefined }), "")
  const row = extraResult.scenarios[0]
  const result = { ...extraResult, definition: { ...extraResult.definition, budget: null, outcome_goal: undefined }, recommended_increase_pct: 10,
    scenarios: [{ ...row, increase_pct: 5, extra: 49.25 }, { ...row, increase_pct: 10, extra: 98.49, suggested: 1083.4 }] }
  assert.equal(helpers.recommendedScenario(result).extra, 98.49)
  const recommendation = spendingTestRecommendation(result)
  assert.match(recommendation.title, /98\.49/)
  assert.match(recommendation.decisionBrief, /10% more/)
  assert.doesNotMatch(recommendation.reason, /goal/)
})
test("the results and forecast action show the goal percentage between standard rows", () => {
  const option = extraResult.scenarios[0]
  const plan = { ...extraResult, goal_status: "reached", recommended_increase_pct: 17.51,
    definition: { ...extraResult.definition, budget: null, outcome_goal: 108 },
    usual_result: 99.59, scenarios: [
      { ...option, increase_pct: 5, extra: 20.06, suggested_result: 102.07, meets_goal: false },
      { ...option, increase_pct: 17.51, current: 401.25, extra: 70.26, suggested: 471.51, suggested_result: 108,
        additional_result: 8.41, lower: 8.29, upper: 8.53, first_goal_hit: true, meets_goal: true },
      { ...option, increase_pct: 20, extra: 80.25, suggested_result: 109.14, meets_goal: true },
    ] }
  const preview = result => render(result, 1, true, true, result.definition)
  const html = preview(plan)
  assert.match(html, /To reach 108 service orders, test a 17\.51% increase in Workshops spending/)
  assert.match(html, /17\.51%[\s\S]*First estimate to meet goal[\s\S]*Suggested test/)
  assert.match(html, /5\.9 short/)
  const action = spendingTestRecommendation(plan)
  assert.match(action.title, /17\.51%/)
  assert.match(action.decisionBrief, /401\.25.*471\.51.*17\.51% more/)
  assert.match(action.reason, /70\.26 extra.*108 service orders/)
  const short = { ...plan, status: "needs_evidence", goal_status: "not_reached", checks: ["No single expense reaches the goal."],
    definition: { ...plan.definition, outcome_goal: 111 }, recommended_option: undefined }
  assert.match(spendingTestRecommendation(short).title, /No tested increase reaches your goal/)
  assert.match(spendingTestRecommendation(short).decisionBrief, /20%/)
  assert.doesNotMatch(preview(short), /Suggested test|Create Decision/)
  const sufficient = { ...short, goal_status: "already_met", scenarios: [], usual_result: 112 }
  assert.equal(spendingTestRecommendation(sufficient).title, "Keep spending at its usual level")
})
test("forecast recommendation incorporates the tested action, its own baseline and how to review the result", () => {
  const action = spendingTestRecommendation(extraResult)
  assert.equal(action.title, `Test an extra ${helpers.amount(142.03, "CAD")} on Workshops`)
  assert.ok(action.decisionBrief.includes(helpers.amount(1126.94, "CAD")))
  assert.match(action.decisionBrief, /2026-12-21.*Keep other expenses unchanged/)
  assert.match(action.reason, /1,150 service orders.*1,104\.7 service orders.*45\.3 service orders \(45\.1 to 45\.6\)/)
  assert.match(action.reason, /compare with an unchanged group/)
})
test("forecast recommendation doesn't propose a rejected increase or ask for extra spend when usual spend meets the goal", () => {
  const rejected = spendingTestRecommendation({ ...extraResult, status: "needs_evidence",
    scenarios: [{ ...extraResult.scenarios[0], reason: "The estimated gain does not reliably cover the extra cost at your margin." }],
  })
  assert.equal(rejected.title, "No spending increase supported")
  assert.match(rejected.reason, /does not reliably cover the extra cost/)
  const unreachable = spendingTestRecommendation({ ...extraResult, status: "needs_evidence",
    definition: { ...extraResult.definition, outcome_goal: 1200 },
    scenarios: [{ ...extraResult.scenarios[0], suggested_result: 1167, reason: "The goal is out of reach within the tested spending limit." }],
  })
  assert.match(unreachable.decisionBrief, /1,167 service orders.*33 service orders short of the goal/)
  const sufficient = spendingTestRecommendation({ ...extraResult, status: "needs_evidence", usual_result: 1200, scenarios: [] })
  assert.equal(sufficient.title, "Keep spending at its usual level")
  assert.match(sufficient.decisionBrief, /1,200 service orders.*already meets the goal of 1,150/)
  const missing = spendingTestRecommendation({ ...extraResult, status: "needs_evidence", usual_result: undefined,
    scenarios: [], checks: ["There are no complete matching weeks."] })
  assert.equal(missing.reason, "There are no complete matching weeks.")
})
test("a supported fixed split shows the movements and doesn't claim to reach an unmet goal", () => {
  const action = spendingTestRecommendation({ ...ready, definition: { ...ready.definition, outcome_goal: 1230 },
    allocations: [...ready.allocations, { name: "Channel B", current: 5000, suggested: 4000 }],
    estimate: { ...ready.estimate, usual_result: 1100, suggested_result: 1200 } })
  assert.equal(action.title, "Test a different spending split")
  assert.match(action.decisionBrief, /increase Channel A by .*1,000\.00; decrease Channel B by .*1,000\.00/)
  assert.match(action.reason, /30 orders below your goal of 1,230/)
})
test("setup has one preview command and no early save or decision command", () => {
  const html = render(null)
  assert.match(html, /Preview budget/)
  assert.doesNotMatch(html, /Save plan|Create Decision/)
})
test("optional spending limits are clearly labeled for each expense", () => {
  const html = render(null)
  for (const name of ["Option 1", "Option 2"]) {
    assert.match(html, new RegExp(`Spending limits for ${name} \\(optional\\)`))
    assert.match(html, new RegExp(`Minimum spending for ${name}`))
    assert.match(html, new RegExp(`Maximum spending for ${name}`))
  }
  assert.match(html, /for this expense over the full planning period, not per week/)
  assert.doesNotMatch(html, /for the entire plan/)
  assert.doesNotMatch(render(null, 0, true, true, { mode: "extra_spending" }), /Minimum spending for/)
})
test("old saved reference breakdowns remain readable without relabeling them as full contributions", () => {
  const projection = (total, contributed) => ({ total, unallocated: { amount: 600, percent: 600 / total * 100, lower: 590, upper: 610 },
    allocated: { amount: contributed, percent: contributed / total * 100 },
    expenses: [{ name: "Channel A", reference_spend: 100, spend: 200, amount: contributed, percent: contributed / total * 100 }] })
  const html = render({ ...ready, result_breakdown: { status: "ready", basis: "observed_low_spend", weeks: 4,
    usual: projection(1000, 400), suggested: projection(1100, 500), additional_result: 100 } }, 1)
  assert.match(html, /Modeled spending result breakdown/)
  assert.match(html, /90% model range: 590 to 610/)
  assert.doesNotMatch(html, /Expense subtotal/)
  assert.match(html, /600 \(60\.0%\)/)
  assert.match(html, /600 \(54\.5%\)/)
  assert.match(html, /Estimated additional orders from the suggested test/)
  assert.match(html, /not proof of results independent of spending/)
  assert.match(html, /previous method/)
  assert.doesNotMatch(html, /Not attributed to selected expenses/)
})
test("new spending breakdown shows full expense shares and the non-expense portion", () => {
  const projection = (total, attributed) => ({ total,
    unallocated: { amount: 1111.6, percent: 1111.6 / total * 100 },
    expenses: [{ name: "Workshops", spend: 3848.07, amount: attributed[0], percent: attributed[0] / total * 100 },
      { name: "Partnerships", spend: 4151.93, amount: attributed[1], percent: attributed[1] / total * 100 }] })
  const html = render({ ...ready, result_breakdown: { status: "ready", basis: "modeled_components", weeks: 4,
    timing: [{ name: "Workshops", lag: 0, decay: 0, adjusted_correlation: 0.84 },
      { name: "Partnerships", lag: 2, decay: 0.3, adjusted_correlation: 0.61 }],
    usual: projection(4329.2, [2554.9, 662.7]), suggested: projection(4557.2, [2861.9, 583.7]) } }, 1)
  assert.match(html, /Same week/)
  assert.match(html, /Starts 2 weeks later, then fades over time/)
  assert.match(html, /Adjusted correlation: 0.61/)
  assert.match(html, /2,554\.9 \(59\.0%\)/)
  assert.match(html, /662\.7 \(15\.3%\)/)
  assert.match(html, /Not attributed to selected expenses/)
  assert.match(html, /1,111\.6 \(25\.7%\)/)
  assert.match(html, /2,861\.9 \(62\.8%\)/)
  assert.match(html, /4,329\.2 \(100%\)/)
  assert.doesNotMatch(html, /Reference spend|Result at reference spending|Expense subtotal vs\. reference/)
  assert.match(html, /not proof of results independent of spending/)
})
test("both spending modes explain which expenses qualify before the user picks a source", () => {
  for (const forecastGoal of [undefined, { mode: "extra_spending" }]) {
    const html = render(null, 0, true, true, forecastGoal)
    assert.match(html, /<section aria-label="Spending options" aria-describedby="budget-spending-warning"/)
    assert.match(html, /id="budget-spending-warning"[^>]*>.*?directly affect the selected outcome.*?office rent usually does not.*?cannot prove.*?Option 1 name.*?Preview budget/s)
  }
})
test("unsupported evidence withholds allocations and decision creation", () => {
  const html = render({ ...ready, status: "needs_evidence" }, 1)
  assert.match(html, /More evidence needed/)
  assert.doesNotMatch(html, /Save plan|Create Decision|Estimated additional/)
})
test("supported preview leads with the recommended change and can save before creating a decision", () => {
  const html = render(ready, 1)
  assert.match(html, /Estimated additional orders/)
  assert.match(html, /What to spend/)
  assert.match(html, /5,000\.00/)
  assert.match(html, /6,000\.00/)
  assert.match(html, /Increase by .*1,000\.00/)
  assert.match(html, /Save plan/)
  assert.match(html, /Not proof of causation/)
  assert.doesNotMatch(html, /Create Decision/)
})
test("goal comparisons use the two allocation estimates, and withhold both without evidence", () => {
  const plan = { ...ready, definition: { ...ready.definition, outcome_goal: 120 },
    estimate: { additional_result: 9, lower: 6, upper: 12, usual_result: 100, suggested_result: 109 } }
  assert.match(render(plan, 1), /With the suggested split<\/p><p[^>]*>109<\/p>/)
  assert.match(render(plan, 1), /11 short of your goal/)
  assert.match(render({ ...plan, definition: { ...plan.definition, outcome_goal: 109 } }, 1), /estimated to reach your goal/)
  assert.doesNotMatch(render({ ...plan, status: "needs_evidence", estimate: null }, 1), /With the suggested split|estimated to reach/)
})
test("results show the 20% spending reference and allowed range separately from the budget-scaled mix", () => {
  const html = render({ ...ready, allocations: [{ name: "Channel A", current: 5000, suggested: 6000, recent_spend: 5200, minimum: 4160, maximum: 6240 }] }, 1)
  assert.match(html, /<details[^>]*><summary[^>]*>Spending limits and recent spending<\/summary>/)
  assert.match(html, /Recent actual spend \(for this plan length\)/)
  assert.match(html, /5,200\.00/)
  assert.match(html, /Allowed range/)
  assert.match(html, /4,160\.00[^<]* to [^<]*6,240\.00/)
  assert.match(html, /within 20% of the recent actual spending pace/)
  assert.doesNotMatch(render(ready, 1), /Allowed range|NaN/)
})
test("fixed splits explain each estimated change without making reference percentages part of the recommendation", () => {
  const part = (amount, total) => ({ amount, percent: amount / total * 100 })
  const projection = (total, a, b) => ({ total, unallocated: part(800, total),
    expenses: [{ name: "Workshops", reference_spend: 100, spend: 500, ...part(a, total) },
      { name: "Partnerships", reference_spend: 100, spend: 500, ...part(b, total) }] })
  const html = render({ ...ready, definition: { ...ready.definition, budget: 1000 },
    allocations: [{ name: "Workshops", current: 500, suggested: 600 }, { name: "Partnerships", current: 500, suggested: 400 }],
    estimate: { usual_result: 1000, suggested_result: 1100, additional_result: 100, lower: 60, upper: 130 },
    result_breakdown: { status: "ready", basis: "observed_low_spend", weeks: 4,
      usual: projection(1000, 100, 100), suggested: projection(1100, 230, 70) } }, 1)
  assert.match(html, /Move .*100\.00 from Partnerships to Workshops/)
  assert.match(html, /Workshops:<\/strong> 130 more/)
  assert.match(html, /Partnerships:<\/strong> 30 fewer/)
  assert.match(html, /<details[^>]*><summary[^>]*>Detailed expense breakdown<\/summary>/)
  const beforeDetails = html.split("Detailed expense breakdown")[0]
  assert.doesNotMatch(beforeDetails, /Reference spend|80\.0%|model range:/)
})
test("saved plan has one decision action and an existing decision replaces that action", () => {
  assert.match(render({ ...ready, plan_id: "plan" }, 1), /Create Decision/)
  const linked = render({ ...ready, plan_id: "plan", decision_id: 8 }, 1)
  assert.match(linked, /\/decisions\/8/)
  assert.doesNotMatch(linked, /Create Decision/)
  assert.doesNotMatch(render({ ...ready, plan_id: "plan" }, 1, false, false), /Create Decision|Save plan|Delete saved plan/)
})
