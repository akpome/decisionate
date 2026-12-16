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
  return { ...helpers.newBudgetDefinition(), budget: 1000, start_date: "2026-11-16", outcome: { ...selection }, options: [2, 3].map(id => ({ ...selection, dataset_id: id, metric_key: "spend", name: `Channel ${id}` })), comparable_spend_confirmed: true, business_context_confirmed: true }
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
  const weekly = helpers.withBudgetRecordGrain(initial, "weekly")
  assert.equal(helpers.sharedBudgetRecordGrain(weekly), "weekly")
  assert.equal(weekly.controls[0].data_grain, "weekly")
  assert.equal(weekly.controls[0].metric_key, "promotions")
  assert.equal(weekly.options[0].name, initial.options[0].name)
  assert.equal(initial.outcome.data_grain, "daily")
})

function render(result, step = 0, canSave = true, canDecide = true, forecastGoal) {
  let index = 0
  const hooks = { ...React, useState(initial) { const at = index++; const state = at === 1 ? result : at === 2 ? step : typeof initial === "function" ? initial() : initial; return [state, () => {}] } }
  const { BudgetPlanner } = module("budget-planner.tsx", {
    react: hooks, "next/link": { default: ({ children, ...props }) => React.createElement("a", props, children) },
    "./types": helpers, "./forecast-goal": handoff, "./source-picker": { SourcePicker: () => React.createElement("div", null, "Source picker") },
    "./extra-spending-results": module("extra-spending-results.tsx", { "./types": helpers }),
    "./planner.module.css": { default: {} }, "@/lib/api": { correlationRequest: async () => ({ plans: [] }) },
    "@/components/charts/metric-bar": { MetricBar: ({ value, max }) => React.createElement("span", { "data-budget-bar": value, "data-budget-max": max }) },
    "@/components/searchable-select": { SearchableSelect: () => null },
    "@/features/reports/analysis-jobs": { waitForAnalysis: async () => {}, analysisPhaseLabel: value => value },
  })
  return renderToStaticMarkup(React.createElement(BudgetPlanner, { userId: "owner", canSave, canDecide, forecastGoal }))
}
const ready = { status: "ready", checks: ["Passed"], limitations: ["Not proof of causation"], definition: { name: "Budget test", weeks: 4, start_date: "2026-11-02", budget: 10000, currency: "CAD" }, outcome: { label: "orders" }, allocations: [{ name: "Channel A", current: 5000, suggested: 6000 }], estimate: { additional_result: 100, lower: 10, upper: 190 } }
test("setup has one preview command and no early save or decision command", () => {
  const html = render(null)
  assert.match(html, /Preview budget/)
  assert.doesNotMatch(html, /Save plan|Create Decision/)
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
test("supported preview can save but cannot create a decision before saving", () => {
  const html = render(ready, 1)
  assert.match(html, /Estimated additional orders/)
  assert.match(html, /data-budget-bar="5000" data-budget-max="10000"/)
  assert.match(html, /data-budget-bar="6000" data-budget-max="10000"/)
  assert.doesNotMatch(html, /Compare allocations|Check evidence/)
  assert.match(html, /Save plan/)
  assert.match(html, /Not proof of causation/)
  assert.doesNotMatch(html, /Create Decision/)
})
test("goal comparisons use the two allocation estimates, and withhold both without evidence", () => {
  const plan = { ...ready, definition: { ...ready.definition, outcome_goal: 120 },
    estimate: { additional_result: 9, lower: 6, upper: 12, usual_result: 100, suggested_result: 109 } }
  assert.match(render(plan, 1), /Test the suggested split<\/dt><dd>109<\/dd>/)
  assert.match(render(plan, 1), /11 short of your goal/)
  assert.match(render({ ...plan, definition: { ...plan.definition, outcome_goal: 109 } }, 1), /estimated to reach your goal/)
  assert.doesNotMatch(render({ ...plan, status: "needs_evidence", estimate: null }, 1), /Keep the recent split|estimated to reach/)
})
test("results show the 20% spending reference and allowed range separately from the budget-scaled mix", () => {
  const html = render({ ...ready, allocations: [{ name: "Channel A", current: 5000, suggested: 6000, recent_spend: 5200, minimum: 4160, maximum: 6240 }] }, 1)
  assert.match(html, /Actual spend \(8-week average scaled to this plan\)/)
  assert.match(html, /5,200\.00/)
  assert.match(html, /Allowed range \(up to 20% above or below actual\)/)
  assert.match(html, /4,160\.00[^<]* to [^<]*6,240\.00/)
  assert.match(html, /vs\. the recent mix at this budget/)
  assert.doesNotMatch(render(ready, 1), /Allowed range|NaN/)
})
test("saved plan has one decision action and an existing decision replaces that action", () => {
  assert.match(render({ ...ready, plan_id: "plan" }, 1), /Create Decision/)
  const linked = render({ ...ready, plan_id: "plan", decision_id: 8 }, 1)
  assert.match(linked, /\/decisions\/8/)
  assert.doesNotMatch(linked, /Create Decision/)
  assert.doesNotMatch(render({ ...ready, plan_id: "plan" }, 1, false, false), /Create Decision|Save plan|Delete saved plan/)
})
