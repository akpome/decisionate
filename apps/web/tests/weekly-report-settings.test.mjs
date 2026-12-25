import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import vm from "node:vm"
import test from "node:test"

const require = createRequire(import.meta.url), ts = require("typescript")
const React = require("react")
const { renderToStaticMarkup } = require("react-dom/server")
const read = path => readFileSync(new URL(path, import.meta.url), "utf8")
function load(path, imports = {}) {
  const loadedModule = { exports: {} }
  vm.runInNewContext(ts.transpileModule(read(path), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText,
    { module: loadedModule, exports: loadedModule.exports, require: key => imports[key] || require(key) })
  return loadedModule.exports
}
const defaults = load("../features/relationships/defaults.ts")
const pairs = load("../features/reports/pair-directions.ts")
const types = load("../features/reports/types.ts", { "./pair-directions": pairs, "@/features/relationships/defaults": defaults })
const names = load("../features/reports/default-report-name.ts")
const { weeklyDefinition, weeklyPreviewDefinition, importWeeklyPerformanceReport } = load("../features/reports/weekly-settings.ts", { "./types": types, "./default-report-name": names, "./pair-directions": pairs })
const metrics = [{ dataset_id: 1, metric_key: "spend", date_column: "date", aggregation: "sum" }, { dataset_id: 2, metric_key: "orders", date_column: "created", aggregation: "sum" }]
const direction = { metric_a: metrics[0], metric_b: metrics[1], direction: "a_leads_b" }

test("new weekly reports start empty while saved metrics remain selected", () => {
  for (const draft of [{}, { metrics: [] }, { weekly_tools: [{ kind: "forecast", setup_id: "orders" }] }]) {
    assert.equal(weeklyDefinition(draft).compareMetrics, false)
  }
  assert.notEqual(weeklyDefinition({ metrics }).compareMetrics, false)
  assert.equal(weeklyDefinition({ metrics, compareMetrics: false }).compareMetrics, false)
})

test("importing Performance Insights copies the metric setup but retains independent weekly settings", () => {
  const target = { dataset_id: 2, metric_key: "orders", value: 100, direction: "at_least" }
  const history = { start: "2023-12-01", end: "2026-11-29" }
  const current = weeklyDefinition({ name: "Our weekly review", business_question: "What changed?",
    metrics, weekly_targets: [{ ...target, value: 20 }], reporting_timezone: "America/Halifax",
    weekly_tools: [{ kind: "profit", setup_id: "profit-report" }] }, history)
  const source = { report_id: "performance-report", definition: { name: "November performance", metrics,
    grain: "daily", scope: "multi", date_range: { start: "2026-11-01", end: "2026-11-30" },
    include_relationships: true, seasonal_business: true, relationship_roles: { outcome: metrics[1], inputs: [metrics[0]] },
    lag: { enabled: true, minimum: 1, maximum: 3, direction: "a_leads_b" },
    weekly_targets: [target], metric_targets: [{ ...target, value: 800 }], dimension_filters: [{ dataset_id: 1, column: "shop", values: ["A"] }],
  } }
  const imported = JSON.parse(JSON.stringify(importWeeklyPerformanceReport(current, source, history)))
  assert.equal(imported.name, current.name)
  assert.equal(imported.business_question, current.business_question)
  assert.deepEqual(imported.metrics, metrics)
  assert.deepEqual(imported.date_range, history)
  assert.equal(imported.grain, "weekly")
  assert.equal(imported.reporting_timezone, "America/Halifax")
  assert.deepEqual(imported.weekly_tools, [{ kind: "profit", setup_id: "profit-report" }])
  assert.deepEqual(imported.weekly_targets, [target])
  assert.equal(imported.metric_targets, undefined)
  const cleared = importWeeklyPerformanceReport(current, { ...source, definition: { ...source.definition, weekly_targets: undefined } }, history)
  assert.equal(cleared.weekly_targets?.length ?? 0, 0)
  assert.equal(imported.lag.maximum, 12)
  assert.equal(imported.seasonal_business, true)
  assert.deepEqual(imported.dimension_filters, source.definition.dimension_filters)
  assert.equal(weeklyPreviewDefinition(imported).weekly_performance_report_id, "performance-report")
  assert.equal(weeklyDefinition(weeklyPreviewDefinition(imported)).weekly_performance_report_id, "performance-report")
  assert.equal(weeklyPreviewDefinition({ ...imported, compareMetrics: false }).weekly_performance_report_id, undefined)
  assert.throws(() => importWeeklyPerformanceReport(current, { ...source, weekly_report: true }), /Choose a saved Performance Insights report/)
})

test("turning off Performance Insights hides its sources and roles from preview but retains the draft", () => {
  const tools = [{ kind: "profit", setup_id: "saved" }]
  const draft = weeklyDefinition({ metrics, compareMetrics: false, weekly_tools: [{ ...tools[0], source_ids: [42], revision: "old" }],
    dimension_filters: [{ dataset_id: 1, column: "shop", values: ["A"] }],
    weekly_targets: [{ dataset_id: 1, metric_key: "spend", value: 50, direction: "at_most" }],
    relationship_roles: { outcome: metrics[1], inputs: [metrics[0]] }, include_relationships: true })
  const preview = JSON.parse(JSON.stringify(weeklyPreviewDefinition(draft)))
  assert.deepEqual(preview.weekly_tools, tools)
  for (const key of ["metrics", "dimension_filters", "weekly_targets", "pair_directions"]) assert.deepEqual(preview[key], [])
  for (const key of ["compareMetrics", "relationship_roles", "forecast_outcome"]) assert.equal(preview[key], undefined)
  assert.equal(preview.include_relationships, false)
  assert.equal(preview.include_anomalies, false)
  assert.equal(weeklyDefinition(preview).compareMetrics, false)
  const restored = weeklyPreviewDefinition({ ...draft, compareMetrics: true })
  assert.equal(restored.metrics.length, 2)
  assert.equal(restored.weekly_targets.length, 1)
  assert.equal(restored.relationship_roles.inputs.length, 1)
})

test("weekly targets stay with their selected dataset and metric when reopening settings", () => {
  const spend = { dataset_id: 1, metric_key: "spend", value: 0, direction: "at_most" }
  const outside = { ...spend, dataset_id: 9 }
  assert.deepEqual(Array.from(weeklyDefinition({ metrics, weekly_targets: [spend, outside] }).weekly_targets), [spend])
  assert.deepEqual(Array.from(types.restoreReportDraft({ metrics, metric_targets: [spend, outside] }).metric_targets), [spend])
  assert.equal(types.editableDefinition({ metrics }).weekly_targets, undefined)
  assert.equal(weeklyDefinition({ metrics, metric_targets: [spend] }).metric_targets, undefined)
})

test("retired weekly selections do not reappear or get submitted from old setups", () => {
  const tools = ["spending", "profit", "impact"].map(kind => ({ kind, setup_id: kind }))
  const draft = weeklyDefinition({ metrics: [], weekly_tools: tools })
  assert.deepEqual(JSON.parse(JSON.stringify(draft.weekly_tools)), [tools[1]])
  assert.deepEqual(JSON.parse(JSON.stringify(weeklyPreviewDefinition(draft).weekly_tools)), [tools[1]])
  const empty = weeklyDefinition({ metrics: [], weekly_tools: [tools[0], tools[2]] })
  assert.equal(empty.weekly_tools, undefined)
  assert.deepEqual(Array.from(empty.metrics), [])
})

test("a single-dataset weekly preview omits hidden relationship settings", () => {
  const draft = weeklyDefinition({ metrics })
  draft.lag.maximum = -1
  const value = weeklyPreviewDefinition({ ...draft, metrics: metrics.slice(0, 1) })
  assert.equal(value.scope, "single")
  assert.equal(value.include_relationships, false)
  assert.equal(value.lag.maximum, 0)
  assert.equal(weeklyPreviewDefinition(draft).scope, "multi")
})

test("the weekly report renders met, missed and incomplete results without scoring partial totals", () => {
  const { ReportTargetResults } = load("../features/reports/report-target-results.tsx", {
    "./types": types, "@/app/use-decisionate-language": { useDecisionateText: () => ({ t: value => value }) },
  })
  const result = { label: "Orders", dataset_label: "Store", direction: "at_least", value: 100, actual: 100, gap: 0, currency: null }
  const html = renderToStaticMarkup(React.createElement(ReportTargetResults, { weekly: true, targets: [
    { ...result, metric_id: "1:orders", status: "met" },
    { ...result, metric_id: "2:orders", status: "missed", actual: 92, gap: -8 },
    { ...result, metric_id: "3:orders", status: "not_assessed", actual: null, observed_days: 6, reason: "incomplete_week" },
  ] }))
  for (const text of ["Weekly targets", "Target met", "Target missed", "8 below target", "Not enough data to assess", "6/7 days with usable results"]) {
    assert.ok(html.includes(text), text)
  }
  assert.equal((html.match(/Actual:/g) || []).length, 2)
  assert.equal(renderToStaticMarkup(React.createElement(ReportTargetResults)), "")
  const compare = renderToStaticMarkup(React.createElement(ReportTargetResults, { targets: [
    { ...result, metric_id: "1:orders", status: "not_assessed", actual: null, observed_periods: 2, expected_periods: 3, reason: "incomplete_period" },
  ] }))
  assert.match(compare, /Metric targets/)
  assert.match(compare, /2\/3 periods with usable results/)
  assert.doesNotMatch(compare, /Actual:|Weekly targets/)
})

test("new weekly settings use weekly units without turning on unassigned correlations", () => {
  const value = weeklyDefinition({ metrics })
  assert.equal(value.name, "Weekly Business Report")
  assert.equal(value.grain, "weekly")
  assert.equal(value.filters.minimum_observations, 30)
  assert.equal(value.lag.maximum, 12)
  assert.equal(value.include_relationships, false)
  assert.equal(value.pair_directions.length, 0)
  assert.equal(types.editableDefinition({}).grain, "daily")
})

test("weekly copies preserve anomaly detection opt-outs without changing seasonal preferences", () => {
  const source = { metrics, grain: "daily", include_anomalies: false, seasonal_business: true }
  const value = weeklyDefinition(source)
  assert.equal(value.include_anomalies, false)
  assert.equal(value.seasonal_business, true)
  assert.equal(weeklyDefinition(value).include_anomalies, false)
  assert.equal(weeklyDefinition({ metrics }).include_anomalies, true)
})

test("copying a combined report to weekly monitoring does not turn correlation back on", () => {
  const value = weeklyDefinition({ include_relationships: false, metrics, grain: "daily", pair_directions: [direction],
    seasonal_business: true, dimension_filters: [{ dataset_id: 1, column: "region", values: ["East"] }] })
  assert.equal(value.include_relationships, false)
  assert.equal(value.grain, "weekly")
  assert.equal(value.lag.enabled, false)
  assert.equal(value.pair_directions.length, 0)
  assert.equal(value.metrics.length, 2)
  assert.equal(value.dimension_filters[0].column, "region")
  assert.equal(value.seasonal_business, true)
  assert.equal(weeklyDefinition(value).include_relationships, false)
})

test("weekly copies and reopened settings replace only generated names without changing the source", () => {
  const generated = "Report (034a3449-983d-4130-8cb4-c6d870713c06)"
  for (const name of [generated, `Weekly ${generated}`, "Regional sales report"]) {
    const source = { name, metrics, grain: "weekly" }
    const value = weeklyDefinition(source)
    assert.equal(value.name, name === "Regional sales report" ? name : "Weekly Business Report")
    assert.equal(source.name, name)
  }
})

test("copying nonweekly analysis preserves selected evidence but resets timing", () => {
  for (const grain of ["daily", "monthly", "quarterly"]) {
    const original = { grain, metrics, include_relationships: true, date_range: { start: "2000-01-01", end: "2000-02-01" },
      dimension_filters: [{ dataset_id: 1, column: "region", values: ["East"] }], pair_directions: [direction],
      excluded_pairs: [direction], seasonal_business: true, lag: { enabled: true, minimum: 2, maximum: 3, direction: "a_leads_b" } }
    const before = JSON.stringify(original), history = { start: "2023-10-27", end: "2026-10-25" }
    const value = weeklyDefinition(original, history)
    assert.equal(JSON.stringify(original), before)
    assert.equal(value.grain, "weekly")
    assert.equal(value.lag.minimum, 0)
    assert.equal(value.lag.maximum, 12)
    assert.equal(value.pair_directions[0].direction, "auto")
    assert.deepEqual(value.date_range, history)
    assert.equal(value.metrics, metrics)
    assert.equal(value.dimension_filters, original.dimension_filters)
    assert.equal(value.excluded_pairs.length, 1)
    assert.equal(value.seasonal_business, true)
  }
})

test("deliberate weekly timing is retained", () => {
  const value = weeklyDefinition({ grain: "weekly", metrics, include_relationships: true, pair_directions: [direction], lag: { enabled: true, minimum: 0, maximum: 3, direction: "a_leads_b" } })
  assert.equal(value.lag.maximum, 3)
  assert.equal(value.pair_directions[0].direction, "a_leads_b")
})

test("weekly input analysis preserves the outcome and selected inputs without converting a daily lag to weeks", () => {
  const outcome = { dataset_id: 2, metric_key: "orders" }
  const input = { dataset_id: 1, metric_key: "spend" }
  const source = { grain: "daily", metrics, include_relationships: true, lag: { enabled: true, minimum: 1, maximum: 3, direction: "a_leads_b" },
    relationship_roles: { outcome, inputs: [input] }, pair_directions: [direction] }
  const value = weeklyPreviewDefinition(weeklyDefinition(source))
  assert.equal(value.include_relationships, true)
  assert.equal(value.grain, "weekly")
  assert.equal(value.lag.maximum, 12)
  assert.equal(value.lag.minimum, 1)
  assert.deepEqual(JSON.parse(JSON.stringify(value.relationship_roles)), source.relationship_roles)
  assert.equal(value.pair_directions.length, 0)
  const saved = weeklyDefinition({ ...value, lag: { ...value.lag, maximum: 4 } })
  assert.equal(weeklyPreviewDefinition(saved).lag.maximum, 4)
  const outcomeOnly = weeklyPreviewDefinition({ ...saved, metrics: metrics.slice(1) })
  assert.equal(outcomeOnly.scope, "single")
  assert.equal(outcomeOnly.include_relationships, false)
  assert.equal(outcomeOnly.relationship_roles, undefined)
  assert.equal(outcomeOnly.forecast_outcome, undefined)
  assert.equal(value.forecast_outcome, undefined)
  const standalone = weeklyPreviewDefinition({ ...saved, compareMetrics: false, weekly_tools: [{ kind: "forecast", setup_id: "orders" }] })
  assert.equal(standalone.metrics.length, 0)
  assert.deepEqual(JSON.parse(JSON.stringify(standalone.weekly_tools)), [{ kind: "forecast", setup_id: "orders" }])
})

test("legacy decision deep links go to Business Impact before loading weekly settings or starting an assessment", () => {
  const source = read("../features/reports/report-workspace.tsx")
  const ast = ts.createSourceFile("workspace.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let redirect
  function visit(node) {
    if (ts.isIfStatement(node) && node.expression.getText(ast) === '!impactPage && params.has("decision")') redirect = node.getText(ast)
    ts.forEachChild(node, visit)
  }
  visit(ast)
  assert.ok(redirect)
  assert.ok(source.indexOf(redirect) < source.indexOf('"/business-reports/weekly-settings"'))
  for (const [impactPage, query, expected] of [[false, "decision=7&weekly=1", "/business-analysis/impact?decision=7"], [false, "decision=bad%26weekly%3D1", "/business-analysis/impact?decision=bad%26weekly%3D1"], [true, "decision=7", undefined], [false, "", undefined]]) {
    let path
    vm.runInNewContext(ts.transpileModule(`(() => { ${redirect} })()`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText,
      { impactPage, params: new URLSearchParams(query), router: { replace: value => { path = value } }, encodeURIComponent })
    assert.equal(path, expected)
  }
})

test("copying an assessment to weekly monitoring omits the study without changing its evidence", () => {
  const source = read("../features/reports/report-workspace.tsx")
  const ast = ts.createSourceFile("workspace.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let expression
  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(ast) === "copied" && node.initializer.getText(ast).includes("source.definition.impact")) expression = node.initializer.getText(ast)
    ts.forEachChild(node, visit)
  }
  visit(ast)
  const original = { name: "Assess staffing", definition: { metrics, grain: "daily", impact: { decision_id: 7 }, dimension_filters: [{ dataset_id: 1, column: "region", values: ["East"] }] } }
  const before = structuredClone(original)
  const value = vm.runInNewContext(`(${expression})`, { source: original, currentWeekly: weeklyDefinition({}), weeklyDefinition, weeklyContext: { history_window: { start: "2023-01-01", end: "2025-12-31" } } })
  assert.equal(value.impact, null)
  assert.equal(value.metrics, original.definition.metrics)
  assert.equal(value.dimension_filters, original.definition.dimension_filters)
  assert.deepEqual(original, before)
  assert.equal(weeklyDefinition(original.definition).impact, original.definition.impact, "Existing saved setups must retain their study")
})

test("weekly route and saved histories stay separate from instant analysis", () => {
  assert.match(read("../app/dashboard/reports/weekly/page.tsx"), /<ReportPage weekly/)
  const workspace = read("../features/reports/report-workspace.tsx")
  assert.match(workspace, /reportHistoryQuery\(weekly, impactPage\)/)
  assert.doesNotMatch(workspace, /Recent analyses|"\/business-reports\/jobs"/)
  assert.match(workspace, /weekly \? canManage \? "\/weekly-preview-jobs" : "\/weekly-jobs\?include_ai_analysis=true" : "\/jobs"/)
  assert.match(workspace, /weekly && <div[^>]*>\s*<WeeklyTimezone/)
  assert.match(workspace, /const metricSetup = !weekly && [\s\S]*?type="date"/)
  assert.doesNotMatch(workspace, /Maximum delay \(\{weekly/)
  assert.match(workspace, /const metricSetup = !weekly &&/)
  assert.match(workspace, /Minimum historical observations/)
  assert.match(workspace, /if \(!weekly && params.has\("weekly"\)\)/)
  assert.doesNotMatch(workspace, /saveWeeklyTemplate|\/weekly-template/)
})

test("weekly preview calculates draft edits without persisting settings or snapshots", async () => {
  const source = read("../features/reports/report-workspace.tsx"), ast = ts.createSourceFile("workspace.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let declaration
  function visit(node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === "calculate") declaration = node.getText(ast)
    ts.forEachChild(node, visit)
  }
  visit(ast)
  const calls = [], definition = weeklyDefinition({ name: "Draft report", metrics })
  const calculate = vm.runInNewContext(ts.transpileModule(`${declaration}\ncalculate`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, {
    weekly: true, canManage: true, weeklyDirty: true, busy: false, previewDisabled: false, definition, weeklySettings: null, weeklyPreviewDefinition,
    retainRelationshipRoles: pairs.retainRelationshipRoles,
    defaultReportQuestion: () => "What changed last week, and what needs attention next?",
    selectedReportDimensionFilters: types.selectedReportDimensionFilters, reportPairDirections: pairs.reportPairDirections, analysisSubmission: { current: false }, analysisJob: null, routeController: { current: null },
    execute: async action => action(), crypto: { randomUUID: () => "unique" },
    request: async (path, init) => { calls.push(path); const payload = JSON.parse(init.body); assert.equal(payload.name, "Draft report"); assert.equal(payload.grain, "weekly"); assert.equal(payload.metrics.length, 2); return { job_id: "weekly-job" } },
    setAnalysisJob() {}, encodeURIComponent,
    window: { location: { pathname: "/weekly-reports", search: "", hash: "" }, history: { replaceState() {} } },
    waitForAnalysis: async () => ({ weekly_report: true }), setReport() {}, setView() {},
    setDefinition: () => { throw new Error("A weekly snapshot must not replace editable weekly settings") },
  })
  await calculate()
  assert.deepEqual(calls, ["/weekly-preview-jobs"])
})

function saveHarness(overrides = {}) {
  const source = read("../features/reports/report-workspace.tsx"), ast = ts.createSourceFile("workspace.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let declaration
  function visit(node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === "saveWeeklyReport") declaration = node.getText(ast)
    ts.forEachChild(node, visit)
  }
  visit(ast)
  const calls = [], state = { dirty: true }, definition = weeklyDefinition({ metrics }), managementAction = { current: false }
  const handler = vm.runInNewContext(ts.transpileModule(`${declaration}\nsaveWeeklyReport`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, {
    weeklyPreviewReady: true, report: { analysis_job_id: "preview-id", name: "Weekly report" }, canManage: true, canSave: true, busy: false,
    analysisJob: { weekly_settings_saved: false }, managementAction, weeklySendRequest: { current: "old-send" },
    weeklyDefinition, routeController: { current: null }, encodeURIComponent, pagePath: "/weekly-reports",
    execute: async action => action(),
    window: { history: { replaceState: (...args) => { state.url = args[2] } } },
    request: async (path, init) => { calls.push([path, init]); return { report: { weekly_current: true, analysis_job_id: "preview-id", name: "Weekly report" }, settings: { definition } } },
    setWeeklySettings: value => { state.settings = value }, setWeeklyDirty: value => { state.dirty = value },
    setReport: value => { state.report = value }, setDefinition: value => { state.definition = value },
    setAnalysisJob: update => { state.job = update({ job_id: "preview-id" }) }, setSaved: update => { state.saved = update([]) },
    setMessage: value => { state.message = value }, ...overrides,
  })
  return { handler, calls, state, managementAction }
}

test("one post-preview save stores the report and weekly setup together, once", async () => {
  const { handler, calls, state, managementAction } = saveHarness()
  await Promise.all([handler(), handler(), handler()])
  assert.equal(calls.length, 1)
  assert.equal(calls[0][0], "/jobs/preview-id/save-weekly")
  assert.equal(calls[0][1].method, "POST")
  assert.deepEqual(JSON.parse(calls[0][1].body), { name: "Weekly report" }, "Save uses the server's preview, with only an optional edited title")
  assert.equal(state.dirty, false)
  assert.equal(state.job.weekly_settings_saved, true)
  assert.equal(state.saved, undefined, "Updating the current report must not add a historical snapshot")
  assert.equal(state.report.weekly_current, true)
  assert.equal(state.url, "/weekly-reports")
  assert.match(state.message, /Automatic delivery remains paused/)
  assert.equal(managementAction.current, false)
})

test("saving a new weekly report confirms automatic owner delivery", async () => {
  const { handler, state } = saveHarness({ request: async () => ({
    report: { weekly_current: true, analysis_job_id: "preview-id" },
    settings: { definition: {}, enabled: true },
  }) })
  await handler()
  assert.match(state.message, /The workspace owner will receive weekly emails when the report has sufficient data/)
  assert.doesNotMatch(state.message, /Delivery settings are unchanged|paused/)
})

test("missing, failed, edited or already-saved previews cannot save; roles and busy state are checked", async () => {
  for (const overrides of [{ weeklyPreviewReady: false }, { report: null }, { report: {} }, { canManage: false },
    { canSave: false }, { busy: true }, { analysisJob: { weekly_settings_saved: true } }]) {
    const { handler, calls } = saveHarness(overrides)
    await handler()
    assert.equal(calls.length, 0)
  }
})

test("a failed save preserves the preview and unsaved state for retry", async () => {
  for (const fail of [false, true]) {
    const { handler, state, managementAction } = saveHarness(fail ? { request: async () => { throw new Error("Unavailable") } } : {})
    if (fail) { await assert.rejects(handler, /Unavailable/); assert.equal(state.dirty, true); assert.equal(state.report, undefined); assert.equal(state.url, undefined) }
    else { await handler(); assert.equal(state.dirty, false) }
    assert.equal(managementAction.current, false)
  }
})

test("weekly saving appears only after preview, with no competing save controls", () => {
  const source = read("../features/reports/report-workspace.tsx")
  assert.doesNotMatch(source, /Save and preview|Save weekly settings|persistWeeklySettings/)
  assert.match(source, /report && view === "report" && <>/)
  assert.match(source, /!weekly \|\| weeklyPreviewReady && canManage && !report.weekly_current && !analysisJob\?\.weekly_settings_saved/)
  assert.doesNotMatch(source, /Current report saved|Changes saved/)
  assert.match(source, /onClick=\{\(\) => void saveWeeklyReport\(\)\}><Save size=\{16\} \/>\{weeklySettings\?\.definition \? "Save changes" : "Save report"\}/)
  assert.match(source, /weekly \? "Weekly history" : impactPage \? "Saved assessments" : "Saved reports"/)
  assert.match(source, /weekly \? "Current weekly report" : impactPage \? "Unsaved assessment" : "Unsaved analysis"/)
  assert.match(source, /setReport\(weeklyContext.current_report \|\| null\)/)
  assert.match(source, /!weekly && <button[^\n]+Save report/)
  assert.match(source, /setWeeklyDirty\(!job.weekly_settings_saved\)/)
  assert.match(source, /editable \? "\/weekly-preview-jobs" : "\/weekly-jobs\?include_ai_analysis=true"/)
  assert.match(source, /setReport\(null\);[\s\S]*?setAnalysisJob\(null\)/)
})

test("Business impact analysis receives only the preview action, never a weekly settings save", () => {
  const source = read("../features/reports/report-workspace.tsx")
  const ast = ts.createSourceFile("workspace.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const actions = []
  function visit(node) {
    if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(ast) === "ImpactBuilder") {
      const attribute = node.attributes.properties.find(item => ts.isJsxAttribute(item) && item.name.getText(ast) === "actions")
      actions.push(attribute?.initializer?.getText(ast))
    }
    ts.forEachChild(node, visit)
  }
  visit(ast)
  assert.deepEqual(actions, ["{previewButton}"])
  assert.doesNotMatch(source, /weeklySaveButton|saveWeeklySettings/)
})
