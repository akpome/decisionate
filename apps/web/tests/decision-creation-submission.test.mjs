import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { randomUUID, webcrypto } from "node:crypto"
import { createRequire } from "node:module"
import vm from "node:vm"
import test from "node:test"

const require = createRequire(import.meta.url)
const ts = require("typescript")

function functionSource(path, name) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8")
  const ast = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  let result
  function visit(node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) result = node.getText(ast).replace(/^export /, "")
    ts.forEachChild(node, visit)
  }
  visit(ast)
  assert.ok(result, name)
  return result
}

const handler = functionSource("../app/dashboard/decisions/new/page.tsx", "handleCreateDecision")
const readiness = functionSource("../app/dashboard/decisions/new/page.tsx", "decisionSetupIssue")
const keySource = readFileSync(new URL("../features/decisions/lib/creation-request.ts", import.meta.url), "utf8")
const storage = new Map()
function keyFactory(sessionStorage = { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) }) {
  const loaded = { exports: {} }
  const code = ts.transpileModule(keySource, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText
  vm.runInNewContext(code, { module: loaded, exports: loaded.exports, crypto: webcrypto, TextEncoder, sessionStorage })
  return loaded.exports.decisionCreationKey
}

function submission(createDecision) {
  const calls = [], errors = [], destinations = [], events = []
  const bindings = {
    user: { id: "owner" }, activeWorkspaceId: "workspace", canCreateDecisions: true, creatingDecision: false,
    submissionInFlight: { current: false }, submissionRequest: { current: null },
    createDatasetId: "1", createDecisionTitle: "Shift campaign budget", createDecisionAction: "Move 10% of budget to campaign B",
    createDecisionExpectedOutcome: "Increase orders without additional spend", createDecisionDescription: "Test the cross-source finding",
    createDecisionReviewDate: "2026-11-01", plannedStart: "", createDecisionPriority: "medium", createDecisionCategory: "marketing", createDecisionConfidence: "",
    selectedMetric: "orders", reportEvidence: { reportId: "" }, reportOutcomeMetric: undefined, selectedFindingId: "", findingDraft: null,
    getCreateDecisionDatasetId: Number, setCreatingDecision: () => {}, setCreateDecisionError: message => errors.push(message),
    getDecisionPageErrorMessage: error => error.message, returnPath: "/decisions",
    router: { replace: value => destinations.push(value) }, console: { error: () => {} }, crypto: { randomUUID },
    decisionCreationKey: keyFactory(),
    trackProductAction: event => events.push(event),
    createDecision: async (...args) => { calls.push(args); return createDecision?.(...args) },
  }
  const code = ts.transpileModule(`${handler}\n${readiness}\n({handleCreateDecision, decisionSetupIssue})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
  const methods = vm.runInNewContext(code, bindings)
  return { bindings, calls, errors, destinations, events, submit: () => { bindings.setupIssue = methods.decisionSetupIssue(); return methods.handleCreateDecision({ preventDefault() {} }) } }
}

test("two submit events in the same render make one request and successful navigation stays locked", async () => {
  let release, started
  const pending = new Promise(resolve => { release = resolve })
  const requested = new Promise(resolve => { started = resolve })
  const form = submission(() => { started(); return pending })
  const first = form.submit()
  await form.submit()
  await requested
  assert.equal(form.calls.length, 1)
  release({ id: 1 })
  await first
  await form.submit()
  assert.equal(form.calls.length, 1)
  assert.deepEqual(form.destinations, ["/decisions"])
  assert.deepEqual(form.events, ["decision_created"])
  assert.equal(form.bindings.submissionInFlight.current, true)
  assert.equal(form.calls[0][0].title, "Shift campaign budget")
})

test("a form remount or page reload keeps the same submission key without storing private form contents", async () => {
  storage.clear()
  const first = submission(() => { throw new Error("Response lost after saving") })
  await first.submit()
  const reloaded = submission(() => ({ id: 1 }))
  await reloaded.submit()
  assert.equal(first.calls[0][3], reloaded.calls[0][3])
  const saved = JSON.stringify([...storage])
  assert.doesNotMatch(saved, /campaign|orders|owner|workspace|finding/)
})

test("the simple decision form saves the planned start and rejects a review before it", async () => {
  const form = submission(() => ({ id: 1 }))
  form.bindings.plannedStart = "2026-11-02"
  await form.submit()
  assert.equal(form.calls.length, 0)
  form.bindings.plannedStart = "2026-10-31"
  await form.submit()
  assert.equal(form.calls[0][0].planned_start_date, "2026-10-31")
})

test("submission keys remain scoped to the action, user and workspace after a reload", async () => {
  storage.clear()
  const original = submission()
  await original.submit()
  for (const patch of [{ createDecisionAction: "Pause campaign B" }, { user: { id: "another-owner" } }, { activeWorkspaceId: "another-workspace" }]) {
    const next = submission()
    Object.assign(next.bindings, patch)
    await next.submit()
    assert.notEqual(next.calls[0][3], original.calls[0][3])
  }
})

test("unavailable, invalid or expired session storage does not block decision creation", async () => {
  for (const session of [
    { getItem() { throw new Error("Blocked") }, setItem() { throw new Error("Blocked") } },
    { getItem: () => "not json", setItem() {} },
    { getItem: () => JSON.stringify({ key: "expired", expires: 1 }), setItem() {} },
  ]) {
    assert.match(await keyFactory(session)("request"), /^[0-9a-f-]{36}$/)
  }
})

test("an uncertain response can be retried with the original submission key", async () => {
  let attempt = 0
  const form = submission(() => {
    if (++attempt === 1) throw new Error("Response lost after saving")
    return { id: 1 }
  })
  await form.submit()
  assert.equal(form.bindings.submissionInFlight.current, false)
  assert.equal(form.errors.at(-1), "Response lost after saving")
  await form.submit()
  assert.equal(form.calls.length, 2)
  assert.equal(form.calls[0][3], form.calls[1][3])
  assert.match(form.calls[0][3], /^[0-9a-f-]{36}$/)
})

test("a deliberately changed action gets a new submission key", async () => {
  const form = submission(() => { throw new Error("Try again") })
  await form.submit()
  form.bindings.createDecisionAction = "Pause the campaign for one week"
  await form.submit()
  assert.notEqual(form.calls[0][3], form.calls[1][3])
})

test("fresh random default names get separate requests while a retry retains the same name and key", async () => {
  const first = submission(() => { throw new Error("Response lost after saving") })
  first.bindings.createDecisionTitle = `Decision (${randomUUID()})`
  await first.submit()
  await first.submit()
  assert.equal(first.calls[0][0].title, first.calls[1][0].title)
  assert.equal(first.calls[0][3], first.calls[1][3])
  const next = submission()
  next.bindings.createDecisionTitle = `Decision (${randomUUID()})`
  await next.submit()
  assert.notEqual(first.calls[0][0].title, next.calls[0][0].title)
  assert.notEqual(first.calls[0][3], next.calls[0][3])
})

test("report evidence is a draft payload, not a second decision creation", async () => {
  const form = submission()
  form.bindings.reportEvidence = { reportId: "report-1", report: { status: "ready" }, loadingReport: false }
  form.bindings.reportOutcomeMetric = { id: "1:orders" }
  form.bindings.reportOutcome = "1:orders"
  form.bindings.selectedFindingId = ""
  form.bindings.correlationRequest = async (_user, path, options) => {
    assert.equal(path, "/business-reports/report-1/decision-evidence")
    const fields = JSON.parse(options.body)
    return { decision_payload: { ...fields, dataset_id: 1, recommendation_context: '{"report_id":"report-1"}' } }
  }
  await form.submit()
  assert.equal(form.calls.length, 1)
  assert.equal(form.calls[0][0].title, "Shift campaign budget")
  assert.equal(form.calls[0][0].action, "Move 10% of budget to campaign B")
  assert.equal(form.calls[0][0].recommendation_context, '{"report_id":"report-1"}')
})

test("the API wrapper passes the submission key without dropping authorization or workspace headers", async () => {
  const source = functionSource("../lib/api.ts", "createDecision")
  let request
  const create = vm.runInNewContext(ts.transpileModule(`${source}\ncreateDecision`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, {
    API_URL: "https://decisionate.test", cleanPositiveIntegerId: Number,
    decisionHeaders: async () => ({ Authorization: "Bearer test", "X-Workspace-Id": "workspace", "Content-Type": "application/json" }),
    apiFetch: async (url, options) => { request = { url, options }; return { ok: true, json: async () => ({ id: 1 }) } },
  })
  await create({ dataset_id: 1, title: "Shift campaign budget" }, "owner", "workspace", "submission-key")
  assert.equal(request.options.headers["Idempotency-Key"], "submission-key")
  assert.equal(request.options.headers.Authorization, "Bearer test")
  assert.equal(request.options.headers["X-Workspace-Id"], "workspace")
  assert.equal(JSON.parse(request.options.body).title, "Shift campaign budget")
  await create({ dataset_id: 1 }, "owner", "workspace")
  assert.equal(request.options.headers["Idempotency-Key"], undefined)
})
