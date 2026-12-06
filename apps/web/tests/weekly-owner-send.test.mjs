import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import vm from "node:vm"
import test from "node:test"

const require = createRequire(import.meta.url), ts = require("typescript")
class AnalysisFailedError extends Error {
  constructor(message, retrySafe) { super(message); this.retrySafe = retrySafe }
}
const source = readFileSync(new URL("../features/reports/report-workspace.tsx", import.meta.url), "utf8")
const ast = ts.createSourceFile("workspace.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
let declaration
function visit(node) {
  if (ts.isFunctionDeclaration(node) && node.name?.text === "sendWeeklyNow") declaration = node.getText(ast)
  ts.forEachChild(node, visit)
}
visit(ast)

function harness(overrides = {}) {
  const calls = [], errors = [], state = {}
  const requestKey = { current: null }, action = { current: false }
  const previewJob = { job_id: "preview-job", kind: "weekly_preview", status: "succeeded", weekly_settings_saved: true }
  const handler = vm.runInNewContext(ts.transpileModule(`${declaration}\nsendWeeklyNow`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    weekly: true, canManage: true, busy: false, previewDisabled: false, weeklySendReady: true, weeklyPreviewReady: true, weeklySendIssue: "", uncertainDelivery: false,
    report: { report_id: "saved-report", analysis_job_id: "preview-job" }, analysisJob: previewJob, weeklyPreviewBeforeSend: { current: previewJob },
    AnalysisFailedError,
    managementAction: action, weeklySendRequest: requestKey, routeController: { current: null },
    pagePath: "/weekly-reports", encodeURIComponent,
    window: { location: { pathname: "/weekly-reports", search: "" }, history: { replaceState: (...args) => { state.url = args[2] } } },
    crypto: { randomUUID: () => "owner-request" },
    execute: async fn => { try { await fn() } catch (error) { errors.push(error.message) } },
    request: async (path, init) => { calls.push([path, init]); return { job_id: "send-job", kind: "weekly_owner_send", status: "queued" } },
    waitForAnalysis: async () => ({ status: "sent", delivered_count: 1 }),
    setAnalysisJob: value => { state.job = value }, setMessage: value => { state.message = value }, setHistoryReload() {},
    setReport: () => { throw new Error("A send must not replace the report preview") }, ...overrides,
  })
  return { handler, calls, errors, state, requestKey, action }
}

test("manual weekly sends reference the saved preview without saving settings or choosing recipients", async () => {
  const { handler, calls, state, requestKey } = harness()
  await handler()
  assert.equal(calls.length, 1)
  assert.equal(calls[0][0], "/weekly-owner-jobs?include_ai_analysis=true&preview_job_id=preview-job")
  assert.equal(calls[0][1].method, "POST")
  assert.equal(calls[0][1].body, undefined)
  assert.equal(calls[0][1].headers["Idempotency-Key"], "owner-request")
  assert.match(state.message, /workspace owner/)
  assert.equal(requestKey.current, null)
  assert.equal(state.url, "/weekly-reports")
})

test("read-only, nonweekly, incomplete, busy and repeated send clicks cannot queue duplicates", async () => {
  for (const overrides of [{ weekly: false }, { canManage: false }, { busy: true }, { weeklySendReady: false }, { previewDisabled: true }, { weeklySendIssue: "No data this week" }, { uncertainDelivery: true }]) {
    const { handler, calls } = harness(overrides)
    await handler()
    assert.equal(calls.length, 0)
  }
  const { handler, calls } = harness()
  await Promise.all([handler(), handler(), handler()])
  assert.equal(calls.length, 1)
})

test("a confirmed failure before sending releases the request key for a deliberate fresh attempt", async () => {
  let attempts = 0
  const { handler, errors, requestKey } = harness({
    waitForAnalysis: async () => { if (++attempts === 1) throw new AnalysisFailedError("No current-week coverage", true); return { status: "sent" } },
  })
  await handler()
  assert.equal(requestKey.current, null)
  await handler()
  assert.deepEqual(errors, ["No current-week coverage"])
  assert.equal(attempts, 2)
})

test("a failure after delivery could have started preserves duplicate-send protection", async () => {
  const { handler, requestKey } = harness({ waitForAnalysis: async () => { throw new AnalysisFailedError("Check delivery history", false) } })
  await handler()
  assert.equal(requestKey.current, "owner-request")
})

test("successful retries return to the report rather than an earlier failed delivery job", async () => {
  for (const weeklyPreviewReady of [true, false]) {
    const { handler, state } = harness({ weeklyPreviewReady, window: {
      location: { pathname: "/weekly-reports", search: "?job=earlier-failed-send" },
      history: { replaceState: (_value, _unused, value) => { state.url = value } },
    } })
    await handler()
    assert.equal(state.url, "/weekly-reports")
    assert.equal(state.job.kind, "weekly_preview")
    assert.equal(state.job.status, "succeeded")
    assert.match(state.message, /sent to the workspace owner/)
  }
})

test("uncertain status reads preserve the same idempotency key on a deliberate retry", async () => {
  let attempts = 0
  const { handler, calls, errors, requestKey } = harness({
    waitForAnalysis: async () => { if (++attempts === 1) throw new Error("Connection lost"); return { status: "sent" } },
  })
  await handler()
  assert.equal(requestKey.current, "owner-request")
  await handler()
  assert.deepEqual(errors, ["Connection lost"])
  assert.deepEqual(calls.map(call => call[1].headers["Idempotency-Key"]), ["owner-request", "owner-request"])
})

test("send controls and grouping labels are specific to the weekly page", () => {
  assert.match(source, /weekly && canManage && view === "report" && report && \(!report.report_id \|\| report.weekly_current\) && <button[^>]*[\s\S]*?Email workspace owner/)
  assert.match(source, /Report week: daily detail/)
  assert.match(source, /Earlier history: grouped weekly/)
  assert.match(source, /\["weekly_send", "weekly_owner_send"\].includes\(analysisJob.kind\) && analysisJob.phase === "sending"/)
  assert.match(source, /const deliveryNotStarted = .*retry_safe === true/)
  assert.match(source, /\{deliveryNotStarted && <p role="status"[^>]*>Report preparation stopped before email delivery started\. No email was sent\./)
})

test("only the saved current report for this week is eligible for sending", () => {
  let expression
  function find(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(ast) === "weeklySendReady") expression = node.initializer.getText(ast)
    ts.forEachChild(node, find)
  }
  find(ast)
  const window = { start: "2026-10-19", end: "2026-10-25" }
  const report = { weekly_current: true, analysis_job_id: "current", window }
  const context = { report, weeklyDirty: false, weeklySettings: { definition: { name: "Current" }, window } }
  assert.equal(vm.runInNewContext(expression, context), true, "No private preview job or immutable snapshot id is needed")
  for (const overrides of [{ report: null }, { report: { ...report, weekly_current: false, report_id: "history" } },
    { report: { ...report, window: { start: "2026-10-12", end: "2026-10-18" } } }, { weeklyDirty: true }, { weeklySettings: null }]) {
    assert.equal(vm.runInNewContext(expression, { ...context, ...overrides }), false)
  }
})

test("coverage feedback blocks a current empty week without shifting it to historical file dates", () => {
  const loaded = { exports: {} }
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../features/reports/weekly-settings.ts", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { module: loaded, exports: loaded.exports, require: () => ({ editableDefinition: value => value }) })
  const window = { start: "2026-10-19", end: "2026-10-25" }
  const report = { weekly_report: true, window, status: "limited_coverage", dataset_count: 0 }
  const issue = loaded.exports.weeklyDeliveryIssue(report, window)
  assert.match(issue, /2026-10-19 to 2026-10-25/)
  assert.match(issue, /Use Business Analysis for historical data/)
  assert.equal(loaded.exports.weeklyDeliveryIssue({ ...report, status: "ready", dataset_count: 2 }, window), "")
  assert.equal(loaded.exports.weeklyDeliveryIssue({ ...report, definition: { scope: "single" }, status: "ready", dataset_count: 1 }, window), "")
  assert.match(loaded.exports.weeklyDeliveryIssue({ ...report, definition: { scope: "single" } }, window), /the selected dataset has no usable data/)
  assert.match(loaded.exports.weeklyDeliveryIssue({ ...report, status: "ready", dataset_count: 1 }, window), /fewer than two datasets/)
  assert.equal(loaded.exports.weeklyDeliveryIssue(null, window), "")
  assert.equal(loaded.exports.weeklyDeliveryIssue({ ...report, window: { start: "2025-01-01", end: "2025-01-07" } }, window), "")
  assert.match(source, /\{weeklySendIssue && <p role="status"/)
})
