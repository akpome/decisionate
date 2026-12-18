import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"
import { chromium } from "playwright-core"

const web = fileURLToPath(new URL("../../", import.meta.url))
const origin = "https://decisionate.test"

test("the same email can be reviewed, with confirmation only for a real transfer", { timeout: 30000 }, async () => {
  const bundle = await build({ bundle: true, write: false, platform: "browser", jsx: "automatic", tsconfig: web + "tsconfig.json",
    stdin: { resolveDir: web, loader: "tsx", contents: `
      import { createRoot } from "react-dom/client"
      import { UserEmailMapping } from "./features/platform-admin/user-email-mapping"
      createRoot(document.querySelector("#root")).render(<UserEmailMapping userId="operator" targetUserId="usr_target" currentEmail="owner@example.test" onMapped={async () => {}} />)
    ` },
    plugins: [{ name: "reassignment-api", setup(builder) {
      builder.onResolve({ filter: /^@\/lib\/api$/ }, () => ({ path: "api", namespace: "fixture" }))
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({ loader: "js", contents: `
        const request = async (path, args) => (await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(args) })).json()
        export const previewPlatformUserEmailReassignment = (...args) => request("/preview", args)
        export const reassignPlatformUserEmail = (...args) => request("/save", args)
      ` }))
    } }],
  })
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined })
  try {
    const page = await browser.newPage({ viewport: { width: 480, height: 840 } })
    const calls = []
    let source = "usr_previous"
    await page.route(`${origin}/**`, route => {
      const path = new URL(route.request().url()).pathname
      if (path === "/fixture.js") return route.fulfill({ contentType: "application/javascript", body: bundle.outputFiles[0].text })
      if (path === "/preview" || path === "/save") {
        calls.push([path, route.request().postDataJSON()])
        return route.fulfill({ json: path === "/preview" ? { user_id: "usr_target", email: "owner@example.test", previous_email: "owner@example.test",
          source_user_id: source, target_paused: false, change_required: Boolean(source) }
          : { user_id: "usr_target", email: "owner@example.test", mapped: true, changed: true, paused_user_id: source } })
      }
      return route.fulfill({ contentType: "text/html", body: '<!doctype html><meta name="viewport" content="width=device-width"><main id="root"></main><script src="/fixture.js"></script>' })
    })
    await page.goto(origin)
    const open = page.getByRole("button", { name: "Reassign email for usr_target" })
    const dialog = page.getByRole("dialog", { name: "Reassign account" })
    const review = dialog.getByRole("button", { name: "Review reassignment" })
    const save = dialog.getByRole("button", { name: "Reassign email", exact: true })
    async function enterSameEmail() {
      await open.click()
      await dialog.getByLabel("New email").fill("owner@example.test")
      assert.ok(await review.isDisabled())
      await dialog.getByLabel("Reason for reassignment").fill("Recover account access")
      assert.ok(await review.isEnabled())
      await review.click()
    }
    await enterSameEmail()
    await dialog.getByText("usr_previous", { exact: true }).waitFor()
    assert.ok(await save.isDisabled())
    await dialog.getByRole("checkbox").check()
    await save.click()
    await dialog.getByText(/Account reassigned to owner@example.test/).waitFor()
    assert.deepEqual(calls, [["/preview", ["operator", "usr_target", "owner@example.test", "owner@example.test"]],
      ["/save", ["operator", "usr_target", "owner@example.test", "owner@example.test", "Recover account access", "usr_previous"]]])
    await dialog.getByRole("button", { name: "Done" }).click()
    source = null
    await enterSameEmail()
    await dialog.getByText(/No reassignment is needed/).waitFor()
    assert.equal(await save.count(), 0)
    assert.equal(await dialog.getByRole("checkbox").count(), 0)
    assert.equal(calls.filter(([path]) => path === "/save").length, 1)
    await dialog.getByRole("button", { name: "Edit reassignment" }).click()
    assert.ok(await review.isEnabled())
  } finally { await browser.close() }
})
