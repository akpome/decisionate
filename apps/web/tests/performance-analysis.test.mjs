import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import test from "node:test"
import vm from "node:vm"

const require = createRequire(import.meta.url), ts = require("typescript")
const read = path => readFileSync(new URL(path, import.meta.url), "utf8")
const loaded = { exports: {} }
vm.runInNewContext(ts.transpileModule(read("../features/performance/types.ts"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { module: loaded, exports: loaded.exports })
const { newPerformance, missingSetup, performancePath, sameDatasetLayout, toolLabels } = loaded.exports

test("historical comparisons remain within Business Analysis without more sidebar pages", () => {
  assert.equal(performancePath("return"), "/business-analysis/returns")
  assert.equal(performancePath("profit"), "/business-analysis/profitability")
  const nav = read("../features/reports/analysis-tools.tsx")
  assert.ok(nav.includes("Performance Insights"))
  assert.deepEqual(Object.values(toolLabels).sort(), ["Cash flow planning", "Customer retention", "Product sales", "Profitability", "Return on spend", "Sales conversion"])
  assert.match(nav, /Analysis tool<select/)
  assert.match(nav, /lg:hidden/)
  assert.match(read("../features/reports/report-workspace.tsx"), /!weekly && !impactPage && <AnalysisTools/)
  assert.doesNotMatch(read("../app/dashboard/dashboard-shell.tsx"), /label: "Return on spend"|label: "Profitability"/)
})

test("growth comparisons have their own routes and explicit input checks", () => {
  for (const kind of ["retention", "conversion", "cashflow"]) {
    assert.match(performancePath(kind), /^\/business-analysis\//)
    const value = newPerformance(kind)
    assert.notEqual(missingSetup(value), "")
    value.source = { dataset_id: 1, date_column: "date" }
    if (kind === "retention") {
      value.date_range = { start: "2025-01-01", end: "2025-04-30" }
      value.customer_column = "customer_id"; value.order_column = "order_id"
    } else if (kind === "conversion") {
      value.date_range = { start: "2025-01-01", end: "2025-01-31" }
      value.steps = [{ name: "Enquiries", metric_key: "leads" }, { name: "Buyers", metric_key: "customers" }]
    } else {
      value.start_date = "2027-01-01"; value.incoming_metric = "revenue"; value.outgoing_metric = "cost"
    }
    assert.match(missingSetup(value), /Confirm/)
    value.amounts_confirmed = true
    assert.equal(missingSetup(value), "")
  }
})

test("linked comparisons require a chosen sales measure or a purchase ID per source", () => {
  const sales = newPerformance("product_sales")
  Object.assign(sales, { source: { dataset_id: 3, date_column: "record_date" }, date_range: { start: "2025-01-01", end: "2025-04-30" }, amounts_confirmed: true })
  assert.equal(performancePath(sales.kind), "/business-analysis/product-sales")
  assert.match(missingSetup(sales), /combined sales measure/)
  sales.total_name = "Units sold"
  assert.equal(missingSetup(sales), "")
  const retention = { ...newPerformance("retention"), source: sales.source, date_range: sales.date_range, amounts_confirmed: true,
    linked_order_columns: { 1: "source_1__order_id", 2: "" } }
  assert.match(missingSetup(retention), /each linked source/)
  retention.linked_order_columns[2] = "source_2__purchase_id"
  assert.equal(missingSetup(retention), "")
})

test("retention IDs, sales steps and cash directions cannot reuse ambiguous columns", () => {
  const retention = newPerformance("retention")
  Object.assign(retention, { source: { dataset_id: 1, date_column: "date" }, date_range: { start: "2025-01-01", end: "2025-04-30" }, customer_column: "customer", order_column: "customer", amounts_confirmed: true })
  assert.match(missingSetup(retention), /different columns/)
  const conversion = newPerformance("conversion")
  Object.assign(conversion, { source: retention.source, date_range: retention.date_range, steps: [{ name: "One", metric_key: "count" }, { name: "Two", metric_key: "count" }], amounts_confirmed: true })
  assert.match(missingSetup(conversion), /different count/)
  const cash = newPerformance("cashflow")
  Object.assign(cash, { start_date: "2027-01-01", source: retention.source, incoming_metric: "amount", outgoing_metric: "amount", amounts_confirmed: true })
  assert.match(missingSetup(cash), /separate amounts/)
})

test("new tools share preview-before-save and keep optional cash assumptions collapsed", () => {
  const setup = read("../features/performance/growth-setup.tsx")
  assert.match(setup, /<details[^>]*>[\s\S]*?Cash buffer and what-if changes/)
  assert.doesNotMatch(setup, /<details[^>]*\bopen\b/)
  assert.match(setup, /Cancelled purchases/)
  assert.match(setup, /same group of people or opportunities/)
  const results = read("../features/performance/growth-results.tsx")
  assert.match(results, /Original schedule/)
  assert.match(results, /With adjustments/)
  assert.match(results, /row.issues.map/)
  assert.match(results, /More follow-up is needed/)
})

test("preview needs dates, amount choices, selected dimension values and confirmation", () => {
  const value = newPerformance("return")
  assert.match(missingSetup(value), /dates/)
  value.date_range = { start: "2025-01-01", end: "2025-01-03" }
  assert.match(missingSetup(value), /dataset/)
  value.items[0].revenue = { dataset_id: 1, metric_key: "revenue", date_column: "date", records: "daily" }
  value.items[0].costs = [{ ...value.items[0].revenue, metric_key: "spend" }]
  assert.match(missingSetup(value), /Confirm/)
  value.amounts_confirmed = true
  assert.equal(missingSetup(value), "")
  value.items[0].revenue.dimension_filter = { column: "channel", values: [] }
  assert.match(missingSetup(value), /filter/)
})

test("reopened comparisons retain separate-source and filtered layouts", () => {
  const value = newPerformance("profit")
  assert.equal(sameDatasetLayout(value), true)
  value.items[0].costs[0].dataset_id = 2
  assert.equal(sameDatasetLayout(value), false)
  value.items[0].costs[0].dataset_id = 0
  value.items[0].costs[0].dimension_filter = { column: "region", values: ["East"] }
  assert.equal(sameDatasetLayout(value), false)
})

test("cash planning accepts separate payment sources and validates both date columns and filters", () => {
  const cash = newPerformance("cashflow")
  Object.assign(cash, { start_date: "2027-01-01", source: { dataset_id: 1, date_column: "collection_date" },
    incoming_metric: "amount", outgoing_metric: "amount", outgoing_source: { dataset_id: 2, date_column: "due_date" }, amounts_confirmed: true })
  assert.equal(missingSetup(cash), "")
  assert.equal(sameDatasetLayout(cash), false)
  cash.outgoing_source.date_column = ""
  assert.match(missingSetup(cash), /outgoing payments dataset/)
  cash.outgoing_source.date_column = "due_date"
  cash.outgoing_source.dataset_id = 1
  assert.match(missingSetup(cash), /different datasets/)
  cash.outgoing_source.dataset_id = 2
  cash.outgoing_source.dimension_filter = { column: "region", values: [] }
  assert.match(missingSetup(cash), /outgoing payments filter/)
  cash.outgoing_source.dimension_filter.values = ["East"]
  assert.equal(missingSetup(cash), "")
  delete cash.outgoing_source
  cash.outgoing_metric = "cost"
  assert.equal(sameDatasetLayout(cash), true)
  assert.equal(missingSetup(cash), "")
})

test("combined comparisons accept multiple sources, check each source and keep platform-reported returns separate", () => {
  const value = newPerformance("return")
  value.date_range = { start: "2025-01-01", end: "2025-01-03" }
  value.amounts_confirmed = true
  const amount = (dataset_id, metric_key) => ({ dataset_id, metric_key, date_column: "date", records: "daily" })
  const item = value.items[0]
  item.revenue = amount(1, "revenue")
  item.additional_revenue = [amount(2, "revenue")]
  item.costs = [amount(3, "spend"), amount(4, "spend")]
  assert.equal(missingSetup(value), "")
  assert.equal(sameDatasetLayout(value), false)
  item.additional_revenue[0].date_column = ""
  assert.match(missingSetup(value), /date column/)
  item.additional_revenue = [amount(1, "revenue")]
  assert.match(missingSetup(value), /non-overlapping/)
  item.additional_revenue = [amount(2, "revenue")]
  value.revenue_basis = "platform_reported"
  assert.match(missingSetup(value), /must stay separate/)
})

test("return view needs one total or real channel selections", () => {
  const value = newPerformance("return")
  value.date_range = { start: "2025-01-01", end: "2025-01-03" }
  value.amounts_confirmed = true
  const amount = metric_key => ({ dataset_id: 1, metric_key, date_column: "date", records: "daily" })
  value.items[0].revenue = amount("revenue")
  value.items[0].costs = [amount("search_spend"), amount("social_spend")]
  assert.equal(missingSetup(value, "one"), "")
  assert.equal(sameDatasetLayout(value), true)
  assert.match(missingSetup({ ...value, group_column: "channel" }, "one"), /no channel grouping/)
  assert.match(missingSetup({ ...value, items: [...value.items, value.items[0]] }, "separate"), /one comparison/)
  value.return_view = "by_channel"
  assert.match(missingSetup(value, "separate"), /one spending source per channel/)
  assert.match(missingSetup(value, "one"), /column that identifies the channels/)
  value.group_column = "channel"
  assert.match(missingSetup(value, "one"), /one spending column/)
  value.items[0].costs.pop()
  assert.equal(missingSetup(value, "one"), "")
})

test("a multi-source cash plan validates the added payment sources, not only the first two", () => {
  const value = newPerformance("cashflow")
  Object.assign(value, {
    start_date: "2027-01-01", source: { dataset_id: 1, date_column: "date" },
    outgoing_source: { dataset_id: 2, date_column: "due_date" }, incoming_metric: "revenue", outgoing_metric: "cost",
    additional_incoming: [{ dataset_id: 3, date_column: "deposit_date", metric_key: "revenue", records: "transactions" }],
    additional_outgoing: [{ dataset_id: 4, date_column: "pay_date", metric_key: "cost", records: "transactions" }],
    amounts_confirmed: true,
  })
  assert.equal(missingSetup(value), "")
  value.additional_outgoing[0].metric_key = ""
  assert.match(missingSetup(value), /each additional payment source/)
  value.additional_outgoing[0] = { ...value.additional_incoming[0] }
  assert.match(missingSetup(value), /non-overlapping payment/)
})

test("saving a pending retention setup does not unlock decisions; edits invalidate the preview", () => {
  const source = read("../features/performance/performance-workspace.tsx")
  assert.match(source, /view === "results" && result/)
  assert.match(source, /const ready = result\?\.rows\.some\(row => row.ready\)/)
  assert.match(source, /const showSave = canSave && result && !result.analysis_id && \(ready \|\| kind === "retention"\)/)
  assert.match(source, /const canSavePreview = showSave && \(ready \|\| waitingForReturns\)/)
  assert.match(source, /canSave && canDecide && \(result.analysis_id \|\| jobId\) && ready && !decision/)
  assert.match(source, /function change[\s\S]*?amounts_confirmed: false[\s\S]*?setResult\(null\)/)
  assert.match(source, /startAnalysis<PerformanceResult>\(request, JSON.stringify\(definition\), requestKey.current/)
  assert.match(source, /active.current\?\.abort\(\)/)
})

test("creating from a preview saves its evidence once and reuses that snapshot on retry", async () => {
  const source = ts.createSourceFile("performance-workspace.tsx", read("../features/performance/performance-workspace.tsx"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const component = source.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === "PerformanceWorkspace")
  const save = component.body.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === "saveComparison")
  const waiting = source.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === "isWaitingForReturns")
  const saved = { analysis_id: "snapshot", rows: [{ ready: true }] }, calls = []
  const state = { canSave: true, mounted: { current: true }, jobId: "preview", kind: "profit", savedComparison: null,
    reportName: "Named comparison", result: { name: "Original", rows: [{ ready: false }] }, updateLocation() {}, loadHistory() {},
    request: async (path, { method, body }) => { assert.equal(JSON.parse(body).name, "Named comparison"); calls.push([method, path]); return saved },
    showSaved: value => { state.result = value },
  }
  const run = vm.runInNewContext(ts.transpileModule(waiting.getText(source) + "\n" + save.getText(source) + "\nsaveComparison", { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, state)
  await assert.rejects(run(), /complete result/)
  state.result = { definition: { kind: "retention" }, status: "needs_data", highlights: [], rows: [] }
  await assert.rejects(run(), /complete result/)
  state.result = { name: "Preview", rows: [{ ready: true }] }
  assert.equal(await run(), saved)
  assert.equal(await run(), saved)
  assert.deepEqual(calls, [["POST", "/jobs/preview/save"]])
  state.jobId = "edited-preview"
  state.result = { rows: [{ ready: true }] }
  state.savedComparison = { id: saved.analysis_id }
  assert.equal(await run(), saved)
  assert.deepEqual(calls.at(-1), ["PUT", "/jobs/edited-preview/save/snapshot"])
})

test("optional grouping edits keep a confirmed comparison ready but changing dates requires confirmation again", () => {
  const source = ts.createSourceFile("performance-workspace.tsx", read("../features/performance/performance-workspace.tsx"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const workspace = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "PerformanceWorkspace")
  const changeDeclaration = workspace.body.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "change")
  let definition, result = {}, jobId = "previous-job"
  const paths = []
  const change = vm.runInNewContext(ts.transpileModule(`${changeDeclaration.getText(source)}\nchange`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    active: { current: null }, requestKey: { current: "previous-key" }, kind: "return", savedComparison: { id: "saved-return" },
    detect: () => ({}), currency: {}, moneySources: loaded.exports.moneySources,
    setDefinition: value => { definition = value }, setResult: value => { result = value }, setJobId: value => { jobId = value },
    setDecision() {}, setError() {}, setReportName() {}, updateLocation: id => paths.push(id),
  })
  const ready = newPerformance("return")
  ready.date_range = { start: "2025-01-01", end: "2025-01-03" }
  ready.items[0].revenue = { dataset_id: 1, metric_key: "revenue", date_column: "date", records: "daily" }
  ready.items[0].costs = [{ ...ready.items[0].revenue, metric_key: "spend" }]
  ready.amounts_confirmed = true
  ready.return_view = "by_channel"
  ready.group_column = "campaign"
  for (const group_filter of [{ column: "campaign", values: ["Search"] }, undefined]) {
    change({ ...ready, group_filter }, { preserveConfirmation: true })
    assert.equal(definition.group_filter, group_filter)
    assert.equal(definition.amounts_confirmed, true)
    assert.equal(missingSetup(definition), "")
    assert.equal(result, null)
    assert.equal(jobId, null)
  }
  change({ ...ready, date_range: { ...ready.date_range, end: "2025-01-04" } })
  assert.equal(definition.amounts_confirmed, false)
  assert.match(missingSetup(definition), /Confirm/)
  assert.deepEqual(paths, Array(3).fill("saved-return"))
})

test("result labels distinguish selected costs from net profit and preserve negatives", () => {
  const source = read("../features/performance/performance-results.tsx")
  assert.match(source, /Money left after selected costs/)
  assert.match(source, /Revenue for each 1/)
  assert.match(source, /amount < 0/)
  assert.match(source, /<MetricBar value=\{value\(row\) \?\? 0\} min=\{negative \? -max : 0\} max=\{max\}/)
  assert.match(source, /row.issues.map/)
  assert.doesNotMatch(source, /correlation|coefficient|p.value/i)
})
