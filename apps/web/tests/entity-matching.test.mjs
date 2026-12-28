import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import test from "node:test"
import vm from "node:vm"

const require = createRequire(import.meta.url), React = require("react"), ts = require("typescript")
const source = readFileSync(new URL("../app/dashboard/datasets/entity-matching/page.tsx", import.meta.url), "utf8")
const ast = ts.createSourceFile("page.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
const stateNames = []
function walk(node) {
  if (ts.isVariableDeclaration(node) && node.initializer && ts.isCallExpression(node.initializer)
    && node.initializer.expression.getText(ast) === "useState") stateNames.push(node.name.elements[0].name.getText(ast))
  ts.forEachChild(node, walk)
}
walk(ast)
const datasets = [1, 2].map(id => ({ id, file_name: `source-${id}.csv`, source_type: "csv", row_count: 3 }))
const metadata = datasets.map(item => ({ dataset_id: item.id, columns: ["email", "date", "revenue"],
  metric_columns: ["revenue"], default_metric_columns: ["revenue"], default_key_columns: ["email"], date_columns: ["date"], default_date_column: "date" }))
const review = { review_required: true,
  review_group_count: 1, review_groups: [{ canonical_key: "weak", review_key: "weak", display_name: "Sam", confidence: .75, match_count: 2,
    sources: [{ dataset_id: 1, file_name: "a", row: 1, keys: ["name:sam"] }, { dataset_id: 2, file_name: "b", row: 1, keys: ["name:sam"] }] }] }

function harness(updates = {}, canManage = true) {
  const states = { datasets, selectedIds: [1, 2], columnMetadata: metadata, selectedKeyColumns: { 1: "email", 2: "email" },
    dateColumns: { 1: "date", 2: "date" }, loading: false, ...updates }
  let cursor = 0, refCursor = 0
  const refs = []
  const writes = [], navigations = [], loaded = { exports: {} }
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText, {
    module: loaded, exports: loaded.exports, require: name => {
      if (name === "react") return { ...React, useEffect() {}, useRef: initial => refs[refCursor++] ||= { current: initial }, useMemo: fn => fn(), useState: initial => {
        const key = stateNames[cursor++]; if (!(key in states)) states[key] = initial
        return [states[key], value => { states[key] = typeof value === "function" ? value(states[key]) : value }]
      } }
      if (name === "@clerk/nextjs") return { useUser: () => ({ user: { id: "owner" } }) }
      if (name === "@/lib/use-active-workspace") return { useActiveWorkspace: () => ({ activeWorkspaceId: "owner", workspaceVersion: 0 }) }
      if (name === "@/lib/use-workspace-access") return { useWorkspaceAccess: () => ({ canManageWorkspaceData: canManage, loadingWorkspaceAccess: false }) }
      if (name === "@/app/use-decisionate-language") return { useDecisionateText: () => ({ t: value => value }) }
      if (name === "@/components/searchable-select") return { SearchableSelect: "dataset-search" }
      if (name === "@/lib/api") return {
        runEntityMatching: async payload => {
          writes.push(payload)
          if (updates.apiReview && writes.length === 1) return updates.apiReview
          return updates.apiResult ?? { unified_dataset_id: 5, unified_dataset_name: "linked.parquet" }
        },
      }
      if (name === "next/link") return { __esModule: true, default: "a" }
      if (name === "next/navigation") return { useSearchParams: () => new URLSearchParams(), useRouter: () => ({ replace: path => navigations.push(path), push: path => navigations.push(path) }) }
      if (name.endsWith("/history-range")) return { HistoryRange: "history-range" }
      if (name.includes("entity-matching-definition")) return { savedEntityMatchingDefinition: () => undefined }
      if (name.includes("dashboard-page-header")) return { DashboardPageHeader: () => null }
      if (name.includes("workspace-access-notice")) return { WorkspaceAccessNotice: () => null }
      if (name.includes("linked-entity-totals")) return { LinkedEntityTotals: () => null }
      if (name.includes("entity-summary-by-source")) return { EntitySummaryBySource: () => null }
      return require(name)
    },
  })
  function tree() {
    cursor = 0; refCursor = 0
    const route = loaded.exports.default().props.children
    const workspace = route.type(route.props)
    return workspace.type(workspace.props)
  }
  function nodes(predicate) {
    const found = []
    function visit(element) {
      if (Array.isArray(element)) return element.forEach(visit)
      if (!element?.props) return
      if (predicate(element)) found.push(element)
      visit(element.props.children)
    }
    visit(tree()); return found
  }
  const text = value => typeof value === "string" ? value : Array.isArray(value) ? value.map(text).join("") : value?.props ? text(value.props.children) : ""
  const button = label => nodes(element => element.type === "button" && text(element) === label)[0]
  return { states, writes, navigations, nodes, button }
}

test("exact matches save in one request and open the returned dataset", async () => {
  const h = harness()
  assert.equal(h.button("Preview matches"), undefined)
  await h.button("Create matched dataset").props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(h.writes.length, 1)
  assert.deepEqual(h.navigations, ["/datasets/5"])
  assert.deepEqual(JSON.parse(JSON.stringify(h.writes[0].date_columns)), { 1: "date", 2: "date" })
  assert.deepEqual(Array.from(h.writes[0].approved_match_keys), [])
})

test("date changes invalidate a pending review", () => {
  const h = harness({ review })
  h.nodes(element => element.props["aria-label"] === "source-1.csv record date column")[0].props.onChange({ target: { value: "date" } })
  assert.equal(h.states.review, null)
  assert.equal(h.states.savedId, null)
  assert.ok(h.button("Create matched dataset"))
})

test("matching dates scope the payload and invalidate review, and all dates restores full history", async () => {
  const h = harness({ review, approvedMatches: ["weak"], columnMetadata: metadata.map((item, i) => ({
    ...item, date_ranges: { date: { start: i ? "2025-01-02" : "2025-01-01", end: i ? "2025-02-02" : "2025-02-01" } },
  })) })
  const picker = () => h.nodes(node => node.type === "history-range")[0].props
  assert.equal(picker().value, null)
  picker().onChange(picker().shared)
  assert.equal(h.states.review, null)
  assert.equal(h.states.approvedMatches.length, 0)
  assert.equal(h.states.dateRange.start, "2025-01-02")
  assert.equal(h.states.dateRange.end, "2025-02-01")
  picker().onChange(null)
  assert.equal(h.states.dateRange, null)
  picker().onChange(picker().shared)
  await h.button("Create matched dataset").props.onClick()
  assert.equal(h.writes[0].start_date, "2025-01-02")
  assert.equal(h.writes[0].end_date, "2025-02-01")
})

test("choosing another identity column replaces the first and invalidates the review", async () => {
  const h = harness({ review, columnMetadata: [{ ...metadata[0], columns: [...metadata[0].columns, "customer_email"] }, metadata[1]] })
  const picker = h.nodes(element => element.props["aria-label"] === "source-1.csv identity column")[0]
  assert.equal(picker.props.value, "email")
  assert.equal(picker.props.multiple, undefined)
  picker.props.onChange({ target: { value: "customer_email" } })
  assert.equal(h.states.review, null)
  await h.button("Create matched dataset").props.onClick()
  assert.deepEqual(JSON.parse(JSON.stringify(h.writes[0].key_columns)), { 1: ["customer_email"], 2: ["email"] })
})

test("only uncertain matches pause for confirmation; unconfirmed links stay separate", async () => {
  for (const approved of [false, true]) {
    const h = harness({ apiReview: review })
    await h.button("Create matched dataset").props.onClick()
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(h.navigations, [])
    assert.equal(h.states.review, review)
    const checkbox = h.nodes(node => node.type === "input" && node.props.type === "checkbox" && node.props.className?.includes("mt-1"))[0]
    assert.equal(checkbox.props.checked, false)
    if (approved) checkbox.props.onChange({ target: { checked: true } })
    await h.button("Create matched dataset").props.onClick()
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(Array.from(h.writes[1].approved_match_keys), approved ? ["weak"] : [])
    assert.deepEqual(Array.from(h.writes[1].reviewed_match_keys), ["weak"])
    assert.equal(h.writes[1].include_summary, true)
    assert.deepEqual(h.navigations, ["/datasets/5"])
  }
})

test("read-only access and incomplete metadata disable saving", () => {
  assert.equal(harness({}, false).button("Create matched dataset").props.disabled, true)
  assert.equal(harness({ columnMetadata: [] }).button("Create matched dataset").props.disabled, true)
  assert.equal(harness({ review }, false).button("Create matched dataset").props.disabled, true)
})

test("oversized uncertain groups cannot be approved from a partial review", () => {
  const h = harness({ review: { ...review, review_groups: [{ ...review.review_groups[0], match_count: 21 }] } })
  const inputs = h.nodes(element => element.type === "input" && element.props.type === "checkbox")
  assert.ok(inputs.some(input => input.props.disabled === true && input.props.checked === false))
})

test("a response without a saved dataset ID does not navigate", async () => {
  const h = harness({ apiResult: {} })
  await h.button("Create matched dataset").props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(h.navigations, [])
  assert.match(h.states.error, /saved dataset could not be confirmed/)
  assert.equal(h.button("Create matched dataset").props.disabled, false)
})

test("missing identity choices and failed metadata have a visible readiness message and cannot submit", async () => {
  for (const patch of [{ selectedKeyColumns: {} }, { metadataFailed: true }]) {
    const h = harness(patch)
    assert.equal(h.button("Create matched dataset").props.disabled, true)
    assert.ok(h.nodes(node => node.props.id === "matching-setup-issue").length)
    await h.button("Create matched dataset").props.onClick()
    assert.equal(h.writes.length, 0)
  }
})

test("the dataset picker adds available sources and removing a chip invalidates the review", () => {
  const h = harness({ datasets: [...datasets, { ...datasets[0], id: 3, file_name: "source-3.csv" }], review })
  const picker = () => h.nodes(node => node.type === "dataset-search")[0]
  assert.deepEqual(Array.from(picker().props.options, option => option.value), ["3"])
  picker().props.onChange("3")
  assert.equal(h.states.review, null)
  assert.deepEqual(Array.from(h.states.selectedIds), [1, 2, 3])
  assert.equal(picker().props.disabled, true)
  h.nodes(node => node.props["aria-label"] === "Remove dataset: source-1.csv")[0].props.onClick()
  assert.deepEqual(Array.from(h.states.selectedIds), [2, 3])
  assert.deepEqual(Array.from(picker().props.options, option => option.label), ["source-1.csv"])
})

test("customer identities can be matched without selecting any metrics", async () => {
  const h = harness()
  const totals = () => h.nodes(node => node.type === "input" && node.props.maxLength === 80)
  assert.equal(totals().length, 1)
  assert.equal(totals()[0].props.value, "")
  h.button("Add another total").props.onClick()
  assert.equal(totals().length, 2)
  assert.equal(h.button("Create matched dataset").props.disabled, true)
  h.nodes(node => node.props["aria-label"] === "Remove combined total 2")[0].props.onClick()
  totals()[0].props.onChange({ target: { value: "Sales" } })
  assert.equal(h.button("Create matched dataset").props.disabled, true)
  h.nodes(node => node.props["aria-label"] === "Clear combined total 1")[0].props.onClick()
  assert.equal(totals().length, 1)
  assert.equal(h.button("Create matched dataset").props.disabled, false)
  await h.button("Create matched dataset").props.onClick()
  assert.deepEqual(JSON.parse(JSON.stringify(h.writes[0].metric_columns)), { 1: [], 2: [] })
  assert.equal(h.writes[0].metric_totals, undefined)
})

test("saving is guarded against rapid repeats and cannot save again after success", async () => {
  const h = harness()
  const save = h.button("Create matched dataset")
  save.props.onClick(); save.props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(h.writes.length, 1)
  assert.equal(h.button("Saved").props.disabled, true)
  assert.deepEqual(h.navigations, ["/datasets/5"])
})

test("combined columns are included once and need no separate metric selection", async () => {
  const h = harness({
    columnMetadata: [{ ...metadata[0], columns: [...metadata[0].columns, "orders"], default_metric_columns: ["revenue", "orders"] },
      { ...metadata[1], columns: ["email", "date", "net_sales"], default_metric_columns: ["net_sales"] }],
  })
  h.nodes(node => node.type === "input" && node.props.maxLength === 80)[0].props.onChange({ target: { value: "Total sales" } })
  const pickers = h.nodes(node => node.type === "select" && node.props.value === "" && node.props.className.includes("disabled:opacity-60"))
  assert.equal(pickers.length, 2)
  pickers[0].props.onChange({ target: { value: "revenue" } })
  pickers[1].props.onChange({ target: { value: "net_sales" } })
  assert.equal(h.nodes(node => node.type === "summary" && node.props.children === "Additional metrics").length, 0)
  assert.equal(h.button("Create matched dataset").props.disabled, true)
  const confirmation = h.nodes(node => node.type === "input" && node.props.className?.includes("mt-0.5"))[0]
  confirmation.props.onChange({ target: { checked: true } })
  await h.button("Create matched dataset").props.onClick()
  for (const write of h.writes) {
    assert.deepEqual(JSON.parse(JSON.stringify(write.metric_totals)), [{ name: "Total sales", columns: { 1: "revenue", 2: "net_sales" } }])
    assert.deepEqual(JSON.parse(JSON.stringify(write.metric_columns)), { 1: ["revenue"], 2: ["net_sales"] })
    assert.equal(write.confirm_distinct_records, true)
  }
  assert.equal(h.writes.length, 1)
})

test("product matching starts with a total and suggests the only numeric column common to both sources", async () => {
  const h = harness({ entityType: "product" })
  assert.equal(h.nodes(node => node.type === "h3" && node.props.children === "Combine totals").length, 1)
  assert.equal(h.nodes(node => node.type === "button" && node.props["aria-label"] === "Remove combined total 1").length, 0)
  const total = h.nodes(node => node.type === "input" && node.props.maxLength === 80)[0]
  assert.equal(total.props.required, true)
  const pickers = h.nodes(node => node.type === "select" && node.props.required && !node.props["aria-label"])
  assert.equal(pickers.length, 2)
  assert.ok(pickers.every(node => node.props.value === "revenue"))
  assert.equal(h.nodes(node => node.type === "option" && node.props.children === "Do not include this dataset").length, 0)
  const placeholders = h.nodes(node => node.type === "option" && node.props.children === "Choose a sales column")
  assert.equal(placeholders.length, 2)
  assert.ok(placeholders.every(node => node.props.disabled))
  total.props.onChange({ target: { value: "Net sales" } })
  assert.equal(h.button("Create matched dataset").props.disabled, true)
  h.nodes(node => node.type === "input" && node.props.className?.includes("mt-0.5"))[0].props.onChange({ target: { checked: true } })
  await h.button("Create matched dataset").props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(JSON.parse(JSON.stringify(h.writes[0].metric_totals)), [{ name: "Net sales", columns: { 1: "revenue", 2: "revenue" } }])
})

test("product totals cannot skip a third matched dataset", () => {
  const h = harness({ entityType: "product", selectedIds: [1, 2, 3], datasets: [...datasets, { ...datasets[0], id: 3 }],
    columnMetadata: [...metadata, { ...metadata[0], dataset_id: 3 }], selectedKeyColumns: { 1: "email", 2: "email", 3: "email" },
    confirmedTotals: true,
    totalDrafts: [{ id: 1, name: "Net sales", columns: { 1: "revenue", 2: "revenue" } }] })
  assert.equal(h.button("Create matched dataset").props.disabled, true)
  assert.equal(h.nodes(node => node.props.id === "matching-setup-issue")[0].props.children, "Choose a sales column from every selected dataset.")
  assert.equal(h.nodes(node => node.type === "select" && node.props.required && node.props.value === "").length, 1)
})
