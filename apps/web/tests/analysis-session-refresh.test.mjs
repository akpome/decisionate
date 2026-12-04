import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import test from "node:test"
import vm from "node:vm"

const ts = createRequire(import.meta.url)("typescript")
const api = ts.createSourceFile("api.ts", readFileSync(new URL("../lib/api.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true)
const functions = ["correlationRequest", "workspaceJsonHeaders", "withAuthorizationHeader", "getClerkSessionToken",
  "getUsableClerkSessionToken", "tokenHasTimeLeft", "ApiError", "cleanHeaderIdentity"].map(name => {
  const declaration = api.statements.find(node => node.name?.text === name)
  assert.ok(declaration, name)
  return declaration.getText(api).replace("export ", "")
}).join("\n")

function jwt(lifetime) {
  return `test.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + lifetime })).toString("base64url")}.signature`
}

function harness(provider, httpStatus = 200) {
  const tokens = [], requests = []
  const request = vm.runInNewContext(ts.transpileModule(`${functions}\ncorrelationRequest`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    atob, Date, window: { setTimeout, clearTimeout }, API_URL: "https://api.example.test",
    getActiveWorkspaceId: () => "workspace-id", clerkTokenTimeoutMs: 100, clerkBearerAuthEnabled: true,
    clerkSessionTokenProvider: options => { tokens.push(options?.skipCache || false); return provider(options?.skipCache) },
    apiFetch: async (...args) => { requests.push(args); return Response.json({ status: "succeeded" }, { status: httpStatus }) },
  })
  return { tokens, requests, poll: signal => request("owner-id", "/performance-analyses/jobs/preview", {
    signal, headers: { "Idempotency-Key": "same-preview" },
  }, "workspace-id", { refreshSessionBeforeRequest: true }) }
}

test("status requests refresh missing, expired or nearly expired credentials before sending", async () => {
  const fresh = jwt(55)
  for (const cached of [null, jwt(-3), jwt(4)]) {
    const h = harness(async skipCache => skipCache ? fresh : cached)
    assert.equal((await h.poll()).status, "succeeded")
    assert.deepEqual(h.tokens, [false, true])
    assert.equal(h.requests.length, 1)
    const { headers } = h.requests[0][1]
    assert.equal(headers.Authorization, `Bearer ${fresh}`)
    assert.equal(headers["X-Workspace-Id"], "workspace-id")
    assert.equal(headers["X-User-Id"], "owner-id")
    assert.equal(headers["Idempotency-Key"], "same-preview")
  }
})

test("status requests reuse valid sessions but do not send anonymous requests after refresh fails", async () => {
  const healthy = harness(async () => jwt(45))
  await healthy.poll()
  assert.deepEqual(healthy.tokens, [false])
  const disconnected = harness(async skipCache => { if (skipCache) throw new Error("Disconnected"); return null })
  await assert.rejects(disconnected.poll(), { status: 503, message: /Sign in again if needed/ })
  assert.equal(disconnected.requests.length, 0)
  const rejected = harness(async () => jwt(45), 401)
  await assert.rejects(rejected.poll(), { status: 401, message: /Sign in again/ })
  assert.equal(rejected.requests.length, 1)
})

test("leaving the preview during a refresh prevents a late status request", async () => {
  const controller = new AbortController()
  const h = harness(async skipCache => {
    if (!skipCache) return null
    controller.abort()
    return jwt(45)
  })
  await assert.rejects(h.poll(controller.signal), { name: "AbortError" })
  assert.equal(h.requests.length, 0)
})
