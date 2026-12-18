import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import test from "node:test"
import vm from "node:vm"

const require = createRequire(import.meta.url), ts = require("typescript")
const read = path => readFileSync(new URL(path, import.meta.url), "utf8")
const source = read("../features/platform-admin/user-email-mapping.tsx")
const ast = ts.createSourceFile("mapping.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
const dialog = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "MappingDialog")
const handler = name => dialog.body.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name).getText(ast)

function harness(send, options = {}) {
  const state = { saved: false, busy: false, error: "", calls: [], events: [], refreshed: 0, closed: 0 }
  const context = { Error, userId: "operator", targetUserId: "usr_recover", email: " Owner@example.test ", previousEmail: "former@example.test", reason: "Employee replacement", confirmed: true,
    running: { current: false }, mappedResult: { current: null }, saved: false, busy: false, paused: false,
    review: { user_id: "usr_recover", email: "owner@example.test", source_user_id: null, target_paused: false },
    setBusy: value => { state.busy = value; context.busy = value }, setSaved: value => { state.saved = value; context.saved = value },
    setSavedEmail: value => { state.savedEmail = value },
    setPausedUserId: value => { state.pausedUserId = value },
    setReview: value => { state.review = value; context.review = value },
    setConfirmed: value => { context.confirmed = value },
    previewPlatformUserEmailReassignment: async (...args) => { state.previewArgs = args; return options.preview || { email: "owner@example.test", source_user_id: null } },
    setError: value => { state.error = value }, onMapped: async email => { state.refreshed++; state.mappedEmail = email; if (options.refreshFails) throw new Error("Unavailable") },
    onClose: () => { state.closed++ }, reassignPlatformUserEmail: async (...args) => { state.calls.push(args); return send(...args) },
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init.detail } },
    window: { dispatchEvent: value => state.events.push(value) }, ...options,
  }
  vm.runInNewContext(ts.transpileModule(handler("save") + handler("close") + handler("reviewChange") + "; globalThis.save=save;globalThis.close=close;globalThis.reviewChange=reviewChange;", {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText, context)
  return { ...context, state }
}

const mapped = { user_id: "usr_recover", email: "owner@example.test", mapped: true }
test("reassignment waits for confirmation, preserves the target ID and locks duplicate submissions", async () => {
  const unconfirmed = harness(() => mapped, { confirmed: false })
  await unconfirmed.save(); assert.equal(unconfirmed.state.calls.length, 0)
  let finish
  const h = harness(() => new Promise(resolve => { finish = resolve }))
  const pending = h.save()
  await h.save(); h.close()
  assert.equal(h.state.calls.length, 1)
  assert.equal(h.state.closed, 0)
  assert.equal(h.state.busy, true)
  assert.equal(h.state.saved, false)
  finish(mapped); await pending
  assert.deepEqual(h.state.calls, [["operator", "usr_recover", "owner@example.test", "former@example.test", "Employee replacement", null]])
  assert.equal(h.state.saved, true)
  assert.equal(h.state.refreshed, 1)
  assert.equal(h.state.mappedEmail, "owner@example.test")
  assert.equal(h.state.events.length, 0, "Completion stays visible until the administrator dismisses it")
  h.close()
  assert.equal(h.state.events[0].type, "decisionate:user-email-mapped")
  assert.equal(h.state.events[0].detail.user_id, "usr_recover")
  assert.equal(h.state.closed, 1)
  await h.save(); assert.equal(h.state.calls.length, 1)
})

test("conflicts and provider errors keep the ID unmapped and do not emit success", async () => {
  const h = harness(() => { throw new Error("Email already belongs to another account") })
  await h.save()
  assert.equal(h.state.saved, false)
  assert.equal(h.state.busy, false)
  assert.equal(h.state.refreshed, 0)
  assert.match(h.state.error, /another account/)
  h.close(); assert.equal(h.state.events.length, 0)
})

test("a failed list refresh does not retry or lose a confirmed mapping", async () => {
  const h = harness(() => mapped, { refreshFails: true })
  await h.save()
  assert.equal(h.state.saved, true)
  assert.match(h.state.error, /reassignment is saved/)
  assert.equal(h.state.calls.length, 1)
  h.close(); assert.equal(h.state.events.length, 1)
})

test("reassignment requires a reason, the reviewed address and confirmation", async () => {
  for (const options of [{ reason: " " }, { email: "FORMER@example.test" }, { confirmed: false }]) {
    const h = harness(() => mapped, options)
    await h.save()
    assert.equal(h.state.calls.length, 0)
  }
})

test("the displayed current email can be reviewed and transferred when another account owns it", async () => {
  const email = "former@example.test"
  const h = harness(() => ({ ...mapped, email, paused_user_id: "usr_previous", changed: true }), {
    email, review: null, preview: { email, source_user_id: "usr_previous", target_paused: false, change_required: true },
  })
  await h.reviewChange()
  assert.deepEqual(h.state.previewArgs, ["operator", "usr_recover", email, email])
  assert.equal(h.state.review.source_user_id, "usr_previous")
  assert.equal(h.state.calls.length, 0)
  await h.save()
  assert.equal(h.state.calls.length, 0, "The reviewed transfer has not yet been confirmed")
})

test("an already assigned email cannot submit a transfer or report success", async () => {
  const email = "former@example.test"
  const h = harness(() => mapped, { email, review: { email, source_user_id: null, target_paused: false, change_required: false } })
  await h.save()
  assert.equal(h.state.calls.length, 0)
  assert.equal(h.state.saved, false)
  const replay = harness(() => ({ ...mapped, changed: false }))
  await replay.save()
  assert.equal(replay.state.saved, false)
  assert.equal(replay.state.review.change_required, false)
  assert.equal(replay.state.refreshed, 0)
  replay.close()
  assert.equal(replay.state.events.length, 0)
})

test("reviewing an occupied email identifies the source without saving and requires another confirmation", async () => {
  const h = harness(() => mapped, { review: null, preview: { email: "owner@example.test", source_user_id: "usr_previous", target_paused: false } })
  await h.save()
  assert.equal(h.state.calls.length, 0)
  await h.reviewChange()
  assert.equal(h.state.review.source_user_id, "usr_previous")
  assert.equal(h.state.calls.length, 0)
  await h.save()
  assert.equal(h.state.calls.length, 0)
})

test("confirmed transfers send the reviewed source ID and display which account was paused", async () => {
  const h = harness(() => ({ ...mapped, paused_user_id: "usr_previous" }), {
    review: { email: "owner@example.test", source_user_id: "usr_previous" },
  })
  await h.save()
  assert.equal(h.state.calls[0][5], "usr_previous")
  assert.equal(h.state.pausedUserId, "usr_previous")
  assert.equal(h.state.saved, true)
})

test("reassignment stays available for mapped accounts, traps focus and explains removal of old access", () => {
  assert.match(source, /\.showModal\(\)/)
  assert.match(source, /opener\?\.focus\(\)/)
  assert.match(source, /if \(busy\) event.preventDefault\(\)/)
  assert.match(source, /type="email"/)
  assert.match(source, /I authorize transferring/)
  assert.match(source, /Existing accounts will not be merged/)
  assert.match(source, /blocks its previous sign-ins/)
  assert.match(source, /\[previousEmail\] = useState\(currentEmail\)/)
  assert.doesNotMatch(source, /unmapped &&/)
  const page = read("../app/platform-admin/page.tsx")
  assert.match(page, /adminAccess\?\.full_access && user\?\.id && platformUser.clerk_user_id/)
  assert.match(page, /currentEmail=\{platformUser.email \|\| null\}/)
  assert.doesNotMatch(page, /Email required/)
  assert.match(page, /disabled=\{platformUser.protected \|\| platformUser.platform_admin\}/)
  assert.match(page, /setPlatformUsers\(current => current.map\(item => item.clerk_user_id === platformUser.clerk_user_id \? \{ \.\.\.item, email \} : item\)\)/)
  const repair = read("../features/platform-admin/user-email-repair.tsx")
  assert.match(repair, /Email mapping required/)
  assert.match(repair, /<UserEmailMapping userId=\{userId\} targetUserId=\{item.user_id\}/)
  const api = read("../lib/api.ts")
  assert.match(api, /\/admin\/users\/reassign-email/)
  assert.match(api, /previous_email: previousEmail, reason, confirmation: "REASSIGN USER EMAIL"/)
})
