import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"
import { chromium } from "playwright-core"

const web = fileURLToPath(new URL("../../", import.meta.url))
const logo = {
  name: "shop-logo.png",
  mimeType: "image/png",
  buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9v8AAAAASUVORK5CYII=", "base64"),
}
const logoUrl = `data:${logo.mimeType};base64,${logo.buffer.toString("base64")}`
const fixtureModules = {
  "@clerk/nextjs": `
    const user = { id: "owner", primaryEmailAddress: { emailAddress: "owner@example.test" } }
    export const useUser = () => ({ user, isLoaded: true })
    export const useClerk = () => ({ signOut: async () => {} })`,
  "next/link": "export default function Link(props) { return <a {...props} /> }",
  "next/navigation": "export const useRouter = () => ({ refresh() {} })",
  "@/features/marketing/email-preferences": "export const EmailPreferences = () => null",
  "@/features/settings/client-workspace-ownership": "export const ClientWorkspaceOwnership = () => null; export const ExistingClientInvitation = () => null",
  "@/features/settings/client-workspace-sharing": "export const ClientWorkspaceSharing = () => null",
  "@/features/settings/workspace-deletion": "export const WorkspaceDeletion = () => null",
  "@/features/white-label/settings-link": "export const WhiteLabelSettingsLink = () => null",
  "@/lib/api": `
    const request = async (path, init) => (await fetch("/fixture" + path, init)).json()
    export const getOrganizationWorkspaces = () => request("/workspaces")
    export const saveRegionalSettings = (user, workspace, body) => request("/regional-settings", {method: "PUT", body: JSON.stringify(body)})
    export const getMyOrganization = () => request("/organization")
    export const updateMyOrganization = body => request("/organization", {method: "PUT", body: JSON.stringify(body)})
    export const getBillingStatus = async () => ({plan: "professional", billing_model: "direct"})
    export const hostedSubdomainRequest = (_, path, init) => request("/portal" + path, init)
    export const getOrganizationMembers = async () => []
    export const getAgencyClientRoster = async () => []
    export const getOrganizationInvites = async () => []
    export const addOrganizationInvite = () => {}
    export const createClientWorkspace = () => {}
    export const createOrganization = () => {}
    export const deleteClientWorkspace = () => {}
    export const removeOrganizationInvite = () => {}
    export const removeOrganizationMember = () => {}
    export const sendOrganizationInvite = () => {}
    export const updateClientWorkspaceStatus = () => {}
    export const updateOrganizationMemberRole = () => {}`,
}

test("logo uploads preserve both branding drafts during a file picker focus refresh", { timeout: 30_000 }, async () => {
  const bundle = await build({
    bundle: true, write: false, platform: "browser", jsx: "automatic", tsconfig: web + "tsconfig.json",
    define: { "process.env": "{}" },
    stdin: { resolveDir: web, loader: "tsx", contents: `
      import { createRoot } from "react-dom/client"
      import { SettingsClient } from "./app/dashboard/settings/settings-client"
      createRoot(document.getElementById("root")).render(<SettingsClient userId="owner" fullName="Shop Owner" emailAddress="owner@example.test" />)
    ` },
    plugins: [{ name: "settings-fixtures", setup(builder) {
      builder.onResolve({ filter: /.*/ }, args => args.path in fixtureModules ? { path: args.path, namespace: "fixture" } : null)
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ contents: fixtureModules[args.path], loader: "tsx", resolveDir: web }))
    } }],
  })
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined })
  let releaseAccess
  try {
    const page = await browser.newPage({ timezoneId: "America/Halifax", locale: "en-US" })
    page.setDefaultTimeout(5_000)
    const base = "https://decisionate.test"
    const errors = []
    page.on("pageerror", error => errors.push(error.message))
    let accessGate, organizationLoads = 0, portalLoads = 0, workspaceRole = "owner"
    let organization = { id: 1, owner_user_id: "owner", name: "Saved shop name", country: "United Kingdom" }
    let portal = { id: "portal", slug: "shop", hostname: "shop.decisionate.app", revision: 1, published: true, status: "active",
      url: "https://shop.decisionate.app", configuration: { name: "Saved portal name", support_email: "help@example.test",
        logo_url: "", favicon_url: "", background_url: "", primary_color: "#2563EB", accent_color: "#059669",
        background_color: "#F8FAFC", welcome_heading: "Welcome back", welcome_text: "Saved welcome" } }
    await page.route(`${base}/**`, async route => {
      const request = route.request()
      switch (new URL(request.url()).pathname) {
        case "/fixture.js": return route.fulfill({ contentType: "application/javascript", body: bundle.outputFiles[0].text })
        case "/fixture/workspaces":
          await accessGate
          return route.fulfill({ json: [{ ...organization, role: workspaceRole }] })
        case "/fixture/regional-settings":
          organization = { ...organization, ...request.postDataJSON() }
          return route.fulfill({ json: request.postDataJSON() })
        case "/fixture/organization":
          if (request.method() === "PUT") organization = { ...organization, ...request.postDataJSON() }
          else organizationLoads++
          return route.fulfill({ json: organization })
        case "/fixture/portal":
          if (request.method() === "PUT") {
            portal = { ...portal, ...request.postDataJSON(), revision: 2 }
            return route.fulfill({ json: portal })
          }
          portalLoads++
          return route.fulfill({ json: { portal, plan: "professional", entitled: true, commercially_available: true, blockers: [] } })
        default: return route.fulfill({ contentType: "text/html", body: '<!doctype html><main id="root"></main><script src="/fixture.js"></script>' })
      }
    })

    async function refocus() {
      accessGate = new Promise(resolve => { releaseAccess = resolve })
      await Promise.all([
        page.waitForRequest(`${base}/fixture/workspaces`),
        page.evaluate(() => window.dispatchEvent(new Event("focus"))),
      ])
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      assert.equal(await page.getByText("Checking workspace access...").count(), 0)
    }

    async function finishAccessCheck() {
      const response = page.waitForResponse(`${base}/fixture/workspaces`)
      releaseAccess()
      await response
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    }

    await page.goto(`${base}/settings`)
    const workspaceName = page.getByLabel("Workspace Name", { exact: true })
    await workspaceName.fill("Workspace draft").catch(async error => {
      throw new Error(`${error.message}\n${await page.locator("body").innerText()}\n${errors.join("\n")}`)
    })
    await refocus()
    await page.getByLabel("Choose file").setInputFiles(logo)
    await page.getByText("Uploaded logo selected. Save changes to use it everywhere.").waitFor()
    await finishAccessCheck()
    assert.equal(await workspaceName.inputValue(), "Workspace draft")
    assert.equal(organizationLoads, 1)
    await page.getByRole("button", { name: "Save Changes" }).click()
    await page.getByText("Saved", { exact: true }).waitFor()
    assert.equal(organization.logo_url, logoUrl)

    await page.getByRole("radio", { name: "Hosted portal settings" }).check()
    await page.getByLabel("Welcome message").fill("Portal draft")
    await refocus()
    await page.getByLabel("Upload logo").setInputFiles(logo)
    const preview = page.getByRole("img", { name: "Logo preview" })
    await preview.waitFor()
    await finishAccessCheck()
    assert.equal(await preview.getAttribute("src"), logoUrl)
    assert.equal(await page.getByLabel("Welcome message").inputValue(), "Portal draft")
    assert.equal(portalLoads, 1)
    await page.getByRole("button", { name: "Save draft" }).click()
    await page.getByText("Draft saved.", { exact: true }).waitFor()
    assert.equal(portal.configuration.logo_url, logoUrl)
    assert.equal(portal.configuration.welcome_text, "Portal draft")

    const region = page.getByLabel("Workspace time zone")
    const currency = page.getByLabel("Default currency")
    assert.equal(await region.inputValue(), "America/Halifax")
    assert.equal(await currency.locator("option:checked").textContent(), "Automatic (GBP)")
    await region.selectOption({ label: "Ottawa, ON - Eastern Time" })
    assert.equal(await region.locator("option:checked").textContent(), "Ottawa, ON - Eastern Time")
    await currency.selectOption("EUR")
    await page.getByRole("button", { name: "Save regional settings" }).click()
    await page.getByText("Regional settings saved.").waitFor()
    assert.equal(organization.workspace_timezone, "America/Toronto")
    assert.equal(organization.default_currency, "EUR")
    await page.reload()
    assert.equal(await region.inputValue(), "America/Toronto")
    assert.equal(await currency.inputValue(), "EUR")

    // Refocusing still checks access and removes the editors if ownership changed.
    workspaceRole = "member"
    await refocus()
    await finishAccessCheck()
    await page.getByText(/Only the business owner can manage workspace settings/).waitFor()
    assert.equal(await page.getByLabel("Upload logo").count(), 0)
    assert.equal(await workspaceName.count(), 0)
    assert.equal(await region.count(), 0)
    assert.equal(await currency.count(), 0)
    assert.equal(page.url(), `${base}/settings`)
    assert.deepEqual(errors, [])
  } finally {
    releaseAccess?.()
    await browser.close()
  }
})
