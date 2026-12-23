import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import test from "node:test"
import vm from "node:vm"

const require = createRequire(import.meta.url), ts = require("typescript")
const read = path => readFileSync(new URL(path, import.meta.url), "utf8")
const loaded = { exports: {} }
vm.runInNewContext(ts.transpileModule(read("../features/reports/report-navigation.ts"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { module: loaded, exports: loaded.exports })
const { reportPagePath, reportHistoryQuery } = loaded.exports

test("Performance Insights has one builder and previous dataset links still open it", () => {
  assert.doesNotMatch(read("../features/reports/report-workspace.tsx"), /aria-label="Analysis sources"/)
  assert.match(read("../app/dashboard/reports/dataset/page.tsx"), /features\/reports\/report-page/)
  assert.equal(reportPagePath(false, false), "/business-analysis")
  assert.equal(reportPagePath(true, false), "/weekly-reports")
  assert.equal(reportPagePath(false, true), "/business-analysis/impact")
  assert.match(read("../app/dashboard/reports/combined/page.tsx"), /<ReportPage includeRelationships=\{false\}/)
})

test("saved definitions and resumed jobs route to their own workflow, including legacy weekly assessments", () => {
  for (const [weekly, impact, scope, path] of [
    [false, false, "multi", "/business-analysis"], [false, false, "single", "/business-analysis"],
    [false, true, "multi", "/business-analysis/impact"], [true, true, "multi", "/weekly-reports"],
    [true, false, "multi", "/weekly-reports"],
  ]) assert.equal(reportPagePath(weekly, impact, scope), path)
  const source = read("../features/reports/report-workspace.tsx")
  assert.match(source, /reportPagePath\(job.kind !== "report", Boolean\(job.definition\?\.impact\)\)/)
  assert.equal((source.match(/reportPagePath\(Boolean\(result.weekly_report\), Boolean\(result.definition.impact\)\)/g) || []).length, 2)
  assert.match(source, /controller.abort\(\)\s+router.replace\(`\$\{destination\}\?job=/)
})

test("saved metric analyses and assessments request separate histories without changing weekly history", () => {
  assert.equal(reportHistoryQuery(false, false), "workflow=instant&analysis_type=metrics")
  assert.equal(reportHistoryQuery(false, true), "workflow=instant&analysis_type=impact")
  assert.equal(reportHistoryQuery(true, false), "workflow=weekly")
  assert.equal(reportHistoryQuery(true, true), "workflow=weekly")
})

test("decision entry and saved assessment links open Business Impact directly", () => {
  const source = read("../features/decisions/components/decision-impact-reviews.tsx")
  assert.match(source, /\/business-analysis\/impact\?decision=\$\{decision.id\}/)
  assert.match(source, /\/business-analysis\/impact\?report=\$\{encodeURIComponent\(review.report_id\)\}/)
  assert.doesNotMatch(source, /\/business-impact/)
  assert.match(read("../features/reports/report-page.tsx"), /key=\{`[^`]*\$\{impactPage\}/)
})

test("old Business Impact links redirect with their decision, saved report and job parameters intact", async () => {
  const loaded = { exports: {} }, destinations = []
  vm.runInNewContext(ts.transpileModule(read("../app/dashboard/business-impact/page.tsx"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { module: loaded, exports: loaded.exports, URLSearchParams,
    require: name => { assert.equal(name, "next/navigation"); return { redirect: path => destinations.push(path) } } })
  for (const params of [{}, { decision: "7" }, { report: "saved & report", job: "running-job" }, { tag: ["one", "two"], missing: undefined }]) {
    await loaded.exports.default({ searchParams: Promise.resolve(params) })
    const destination = new URL(destinations.at(-1), "https://example.test")
    assert.equal(destination.pathname, "/business-analysis/impact")
    for (const [key, value] of Object.entries(params)) {
      assert.deepEqual(destination.searchParams.getAll(key), value === undefined ? [] : Array.isArray(value) ? value : [value])
    }
    if (!Object.keys(params).length) assert.equal(destination.search, "")
  }
})
