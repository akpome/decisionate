import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import vm from "node:vm"
import test from "node:test"

const require = createRequire(import.meta.url), ts = require("typescript")
const read = path => readFileSync(new URL(path, import.meta.url), "utf8")
function load(code, globals = {}) {
  const loaded = { exports: {} }
  vm.runInNewContext(ts.transpileModule(code, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText, { module: loaded, exports: loaded.exports, Date, ...globals })
  return loaded.exports
}
const dates = load(read("../features/dashboard/date-window.ts"))
const summary = load(read("../features/dashboard/lib/summary-aggregation.ts"))

const periods = load(read("../features/dashboard/lib/period-rows.ts"), { require: () => summary })

test("monthly chart and KPI both weight summarized rows by the underlying observation count", () => {
  const rows = [
    { __periodDate: new Date(2026, 2, 1), __decisionate_summary__: 1, units__mean: 10, units__count: 2 },
    { __periodDate: new Date(2026, 2, 9), __decisionate_summary__: 1, units__mean: 20, units__count: 8 },
  ]
  assert.equal(periods.aggregateRowsByDate(rows, "date", "monthly", ["units"], "avg")[0].units, 18)
  assert.equal(summary.aggregateSummaryAwareValues(rows, "units", "avg"), 18)
})

test("daily rows fall in Monday weeks and calendar quarters, using the existing sum fallback", () => {
  const rows = ["2026-03-29", "2026-03-30", "2026-04-01"].map(date => ({ __periodDate: new Date(date + "T12:00:00"), units: 2 }))
  const aggregate = grouping => JSON.parse(JSON.stringify(periods.aggregateRowsByDate(rows, "date", grouping, ["units", "missing"], "sum")))
  assert.deepEqual(aggregate("weekly"), [
    { date: "Week of 2026-03-23", units: 2, missing: 0 },
    { date: "Week of 2026-03-30", units: 4, missing: 0 },
  ])
  assert.deepEqual(aggregate("quarterly").map(row => [row.date, row.units]), [["2026 Q1", 4], ["2026 Q2", 2]])
})

for (const path of ["../app/dashboard/page.tsx", "../app/share/dashboard/page.tsx"]) {
  const source = read(path), ast = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX), functions = {}
  function visit(node) {
    if (ts.isFunctionDeclaration(node)) functions[node.name?.text] = node.getText(ast)
    ts.forEachChild(node, visit)
  }
  visit(ast)
  const metricFunction = path.includes("share") ? "getSharedDashboardMetrics" : "getDashboardPeriodMetrics"
  const helpers = load([functions.getRowPeriodStartDate, functions[metricFunction]].join("\n")
    + `\nexport { getRowPeriodStartDate as readDate, ${metricFunction} as metrics }`, { ...dates, ...summary, ...periods, getMonthIndex: () => -1 })
  const filter = (rows, key, range) => periods.filterRowsByDateRange(rows, key, range, helpers.readDate)
  test(`${path}: arbitrary start and end dates are inclusive, also for timestamps`, () => {
    for (const time of ["", "T23:59:00Z", "T00:00:00-04:00"]) {
      const rows = ["2026-02-10", "2026-02-11", "2026-05-18", "2026-05-19"].map(day => ({ date: day + time, revenue: 10 }))
      assert.deepEqual(Array.from(filter(rows, "date", { start: "2026-02-11", end: "2026-05-18" }), row => row.date), [rows[1].date, rows[2].date])
    }
  })
  test(`${path}: same-day and empty windows never fall back to all-time totals`, () => {
    const range = { start: "2026-05-18", end: "2026-05-18" }
    const rows = filter([{ date: "2026-05-17", revenue: 100 }, { date: range.start, revenue: 10 }, { date: "2026-05-19", revenue: 100 }], "date", range)
    assert.equal(rows.length, 1)
    assert.equal(helpers.metrics([{ column: "revenue", total: 9999 }], rows, "sum")[0].total, 10)
    assert.equal(helpers.metrics([{ column: "revenue", total: 9999 }], [], "sum")[0].total, null)
  })
  test(`${path}: each aggregation uses only the selected dates`, () => {
    const rows = [{ date: "2026-05-17", revenue: 100 }, { date: "2026-05-18", revenue: 10 }, { date: "2026-05-19", revenue: 20 }]
    const selected = filter(rows, "date", { start: "2026-05-18", end: "2026-05-19" })
    for (const [aggregation, expected] of [["sum", 30], ["avg", 15], ["count", 2], ["min", 10], ["max", 20]]) {
      assert.equal(helpers.metrics([{ column: "revenue" }], selected, aggregation)[0].total, expected)
    }
  })
  test(`${path}: linked history does not invent dates for undated records`, () => {
    const rows = [{ record_date: "2025-02-02", sales: 10 }, { record_date: null, sales: 999 }, { record_date: "2025-01-01", sales: 15 }]
    const coverage = periods.dashboardDateCoverage(rows, "record_date", (row, key, index) => helpers.readDate(row, key, index, false), new Date(2026, 11, 17))
    assert.deepEqual(JSON.parse(JSON.stringify(coverage)), { start: "2025-01-01", end: "2025-02-02" })
    const selected = filter(rows, "record_date", { start: "2025-01-01", end: "2026-12-17" })
    assert.equal(selected.length, 2)
    assert.equal(helpers.metrics([{ column: "sales" }], selected, "sum")[0].total, 25)
  })
}
