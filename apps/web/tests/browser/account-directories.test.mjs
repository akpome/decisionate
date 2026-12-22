import assert from "node:assert/strict"
import test from "node:test"
import { readFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import postcss from "postcss"
import tailwind from "@tailwindcss/postcss"
import { build } from "esbuild"
import { chromium } from "playwright-core"

const web = fileURLToPath(new URL("../../", import.meta.url))
const origin = "https://decisionate.test"

// Mount the same production components with an isolated API. The browser test
// checks global search and paging, while the API tests cover authorization and
// legacy workspace ownership against the database.
const unusedApi = ["addPlatformAdminOrganizationInvite", "addPlatformAdminAdministrators", "addPlatformAdminMember",
  "createPlatformAdminOrganization", "deletePlatformAdminOrganization", "deletePlatformAdminUser", "getAIStatus",
  "getPlatformAdminAlertDeliveries", "getPlatformAdminAuditEvents", "getPlatformAdminCreditSettings", "getPlatformAdminEmailSettings",
  "getPlatformAdminMaintenance", "getPlatformAdminOverview", "getPlatformAdminUsageActivity", "linkPlatformAdminIdentity",
  "removePlatformAdminOrganizationInvite", "removePlatformAdminMember", "updatePlatformAdminEmailSettings",
  "updatePlatformAdminMaintenance", "completePlatformAdminMaintenance", "updatePlatformAdminOrganizationSubscription",
  "updatePlatformAdminCreditSettings", "updatePlatformAdminMemberRole"]

const fixtures = {
  "@clerk/nextjs": "const user={id:'operator',primaryEmailAddress:{emailAddress:'operator@example.test'}}; export const useUser=()=>({user}); export const useClerk=()=>({signOut:async()=>{}}); export const UserButton=()=>null",
  "@/features/marketing/marketing-admin": "export const MarketingAdmin=()=>null",
  "@/features/white-label/setup": "export const WhiteLabelSetup=()=>null",
  "@/features/white-label/availability": "export const WhiteLabelAvailabilityPanel=()=>null",
  "@/features/platform-admin/user-email-repair": "export const UserEmailRepair=()=>null",
  "@/features/platform-admin/user-email-mapping": "export const UserEmailMapping=()=>null",
  "@/features/auth/lib/auth-redirects": "export const AUTH_REDIRECTS={}",
  "@/lib/api": `
    const request = async path => (await fetch(path)).json()
    export const getAgencyClientRoster = (_user, workspace) => request('/fixtures/roster?workspace='+workspace)
    export const getPlatformAdminAccessDetails = async () => ({allowed:true,full_access:false,permissions:['users','workspaces'],available_permissions:[]})
    export const getPlatformAdminOrganizations = () => request('/fixtures/workspaces')
    export const getPlatformAdminOrganizationMembers = () => request('/fixtures/members')
    export const getPlatformAdminOrganizationInvites = async () => []
    export const getPlatformAdminUsers = (_user, search, limit, _email, offset) => request('/fixtures/users?'+new URLSearchParams({search,limit,offset}))
    ${unusedApi.map(name => `export const ${name}=async()=>{throw new Error('Unexpected request: ${name}')}`).join("\n")}
  `,
}

test("agency roster and paged platform directory show real memberships and workspace connectors", { timeout: 60_000 }, async () => {
  const bundle = await build({ bundle: true, write: false, platform: "browser", jsx: "automatic", tsconfig: web + "tsconfig.json",
    stdin: { resolveDir: web, loader: "tsx", contents: `
      import { createRoot } from "react-dom/client"
      import PlatformAdmin from "./app/platform-admin/page"
      import { AgencyClientRoster } from "./features/settings/agency-client-roster"
      createRoot(document.querySelector('#root')).render(location.pathname==='/agency'
        ? <AgencyClientRoster userId="agency" workspaceId="agency" workspaceVersion="1" /> : <PlatformAdmin />)
    ` },
    plugins: [{ name: "directory-fixtures", setup(builder) {
      builder.onResolve({ filter: /.*/ }, args => Object.hasOwn(fixtures, args.path) ? { path: args.path, namespace: "fixture" } : null)
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ loader: "js", contents: fixtures[args.path], resolveDir: web }))
    } }],
  })
  const cssFile = web + "app/globals.css"
  const css = (await postcss([tailwind({ base: web })]).process(await readFile(cssFile, "utf8"), { from: cssFile })).css
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined })
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 820 } })
    page.setDefaultTimeout(5_000)
    const calls = []
    let refreshed = false
    let connectorsRefreshed = false
    const ownerProfile = { account_type: "agency_client", account_name: "Test Agency", workspace_name: "Client Shop", workspace_id: 2, role: "client_owner" }
    const userProfile = { ...ownerProfile, role: "client_user" }
    const user = (id, email, profile) => ({ clerk_user_id: id, email, organization_count: 1, organization_names: [profile.workspace_name], account_types: [profile.account_type], account_profiles: [profile], roles: [profile.role], owner: profile.role.endsWith("owner") })
    const users = [...Array.from({ length: 100 }, (_, i) => user(`usr_${i}`, `business${i}@example.test`, { account_type: "professional", account_name: "Business", workspace_name: "Business", workspace_id: 1, role: "owner" })),
      user("usr_client_owner", "owner@example.test", ownerProfile), user("usr_client_user", "staff@example.test", userProfile)]
    const workspace = { id: 2, name: "Client Shop", owner_user_id: "agency:client:shop", owner_account_id: "usr_client_owner", owner_email: "owner@example.test", plan: "client", subscription_status: "managed", member_count: 2, dataset_count: 1, decision_count: 0, evaluated_decision_count: 0,
      connectors: [{ source_type: "shopify", label: "Shopify", status: "connected", connection_count: 1, reconnect_required_count: 0, last_synced_at: "2026-12-20T01:00:00" }, { source_type: "google_ads", label: "Google Ads", status: "draft", connection_count: 1, reconnect_required_count: 0 }] }
    const connectorHeavyWorkspace = { ...workspace, connectors: [...workspace.connectors,
      ...["QuickBooks", "Xero", "Square", "Stripe", "Meta Ads", "Lightspeed", "Google Business Profile", "Google Search Console", "Google Local Inventory Ads", "WooCommerce"].map(label => ({ source_type: label.toLowerCase().replaceAll(" ", "_"), label, status: "connected", connection_count: 1, reconnect_required_count: 0 })),
      { source_type: "shopify", label: "Shopify", status: "draft", connection_count: 2, reconnect_required_count: 1 }] }
    const otherWorkspace = (id, name, connectors) => ({ ...workspace, id, name, owner_user_id: `workspace-${id}`, owner_email: `owner${id}@example.test`, connectors })
    await page.route(`${origin}/**`, route => {
      const url = new URL(route.request().url())
      if (url.pathname === "/fixture.js") return route.fulfill({ contentType: "application/javascript", body: bundle.outputFiles[0].text })
      if (url.pathname === "/fixture.css") return route.fulfill({ contentType: "text/css", body: css })
      if (url.pathname === "/fixtures/roster") {
        assert.equal(url.searchParams.get("workspace"), "agency")
        return route.fulfill({ json: [{ workspace_id: workspace.owner_user_id, workspace_name: workspace.name, is_paused: false, people: [
          { email: "owner@example.test", role: "client_owner", status: "joined" },
          { email: refreshed ? "newstaff@example.test" : "staff@example.test", role: "client_user", status: "joined" },
        ] }, { workspace_id: "agency:client:second", workspace_name: "Pending Shop", is_paused: true, people: [{ email: "pending@example.test", role: "client_owner", status: "invited" }] }] })
      }
      if (url.pathname === "/fixtures/workspaces") return route.fulfill({ json: [
        otherWorkspace(1, "First Shop", [{ ...workspace.connectors[0] }, { source_type: "meta_ads", label: "Meta Ads", status: "draft", connection_count: 2, reconnect_required_count: 0 }]), connectorHeavyWorkspace,
        otherWorkspace(3, "Last Shop", [{ source_type: "google_ads_manager", label: "Google Ads Manager", status: "draft", connection_count: 1, reconnect_required_count: 0 }, ...(connectorsRefreshed ? [{ ...workspace.connectors[0] }] : [])]),
      ] })
      if (url.pathname === "/fixtures/members") return route.fulfill({ json: [
        { id: 1, clerk_user_id: "usr_client_owner", email: "owner@example.test", role: "client_owner" },
        { id: 2, clerk_user_id: "usr_client_user", email: "staff@example.test", role: "client_user" },
      ] })
      if (url.pathname === "/fixtures/users") {
        const search = url.searchParams.get("search"), offset = Number(url.searchParams.get("offset")), limit = Number(url.searchParams.get("limit"))
        calls.push([search, offset, limit])
        return route.fulfill({ json: users.filter(row => !search || row.email.includes(search)).slice(offset, offset + limit) })
      }
      return route.fulfill({ contentType: "text/html", body: '<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script>' })
    })
    await page.goto(origin + "/agency")
    const roster = page.getByRole("region", { name: "Client owners and users table" })
    await roster.getByText("owner@example.test", { exact: true }).waitFor()
    assert.ok(await roster.getByText("staff@example.test", { exact: true }).isVisible())
    assert.ok(await roster.getByText("Invitation pending", { exact: true }).isVisible())
    await page.getByLabel("Search client owners and users").fill("client user")
    assert.equal(await roster.getByText("owner@example.test", { exact: true }).count(), 0)
    refreshed = true
    await page.getByRole("button", { name: "Refresh client directory" }).click()
    await roster.getByText("newstaff@example.test", { exact: true }).waitFor()
    await page.goto(origin + "/platform-admin")
    await page.getByRole("button", { name: "Workspaces", exact: true }).click()
    const workspaces = page.getByRole("region", { name: "Workspaces table" })
    const preview = workspaces.getByRole("row", { name: /Client Shop/ }).getByRole("list")
    await preview.getByText("Shopify", { exact: true }).waitFor()
    const heights = await workspaces.locator("tbody > tr").evaluateAll(rows => rows.map(row => row.getBoundingClientRect().height))
    assert.equal(heights.length, 3)
    assert.ok(Math.max(...heights) <= 120, `Workspace rows must stay compact: ${heights.join(", ")}px`)
    assert.ok(await preview.getByText("Google Ads", { exact: true }).isVisible())
    assert.ok(await preview.getByText("Draft", { exact: true }).isVisible())
    assert.ok(await workspaces.getByText("owner@example.test", { exact: true }).isVisible())
    const connectorButton = workspaces.getByRole("button", { name: "View connectors for Client Shop (14)" })
    await connectorButton.click()
    const connectorDialog = page.getByRole("dialog", { name: "Connectors for Client Shop" })
    assert.ok(await connectorDialog.getByText("Google Local Inventory Ads", { exact: true }).isVisible())
    assert.ok(await connectorDialog.getByText(/Draft · Not synced/).first().isVisible())
    assert.ok(await connectorDialog.getByText(/Connected · Last sync/).isVisible())
    assert.ok(await connectorDialog.getByText("Reconnect required: 1", { exact: true }).isVisible())
    assert.equal(await connectorDialog.getByRole("listitem").count(), 13)
    assert.deepEqual(await workspaces.locator("tbody > tr").evaluateAll(rows => rows.map(row => row.getBoundingClientRect().height)), heights)
    await page.keyboard.press("Escape")
    await connectorDialog.waitFor({ state: "hidden" })
    assert.ok(await connectorButton.evaluate(button => button === document.activeElement))
    // A narrow viewport must keep the directory scrollable and its dialog within the screen.
    await page.setViewportSize({ width: 375, height: 667 })
    await connectorButton.click()
    const bounds = await connectorDialog.boundingBox()
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 375 && bounds.y >= 0 && bounds.y + bounds.height <= 667)
    await connectorDialog.getByRole("button", { name: "Close connectors" }).click()
    await connectorDialog.waitFor({ state: "hidden" })
    await page.setViewportSize({ width: 1280, height: 820 })
    await page.getByPlaceholder("Workspace, owner or connector").fill("Last Shop")
    await page.getByRole("button", { name: "Connector usage", exact: true }).click()
    const inventory = page.getByRole("region", { name: "Connector usage table" })
    const shopify = inventory.getByRole("row", { name: /Shopify/ })
    await shopify.waitFor()
    // The platform total is independent of the workspace table's search. A
    // workspace with several Shopify records still counts as one workspace.
    const counts = row => row.locator("td").allTextContents()
    assert.deepEqual((await counts(shopify)).slice(0, 7), ["Shopify", "2", "2", "1", "1", "4", "2"])
    assert.deepEqual(await page.locator("dl dd").allTextContents(), ["11", "2", "12", "1", "18"])
    assert.equal(await inventory.locator("tbody tr").first().locator("td").first().textContent(), "Shopify")
    assert.deepEqual(await inventory.locator("thead th").evaluateAll(cells => cells.filter(cell => cell.scrollWidth > cell.clientWidth + 1).map(cell => cell.textContent)), [])
    if (process.env.ADMIN_CONNECTOR_SCREENSHOT_PREFIX) await page.screenshot({ path: `${process.env.ADMIN_CONNECTOR_SCREENSHOT_PREFIX}-desktop.png` })
    const ads = inventory.getByRole("row", { name: /^Google Ads 0/ })
    assert.deepEqual((await counts(ads)).slice(0, 7), ["Google Ads", "0", "0", "0", "1", "1", "1"])
    assert.deepEqual((await counts(inventory.getByRole("row", { name: /Meta Ads/ }))).slice(0, 7), ["Meta Ads", "1", "1", "0", "2", "3", "2"])
    await page.getByLabel("Sort by").selectOption("label")
    assert.equal(await inventory.locator("tbody tr").first().locator("td").first().textContent(), "Google Ads")
    await page.getByLabel("Sort by").selectOption("reconnect")
    assert.equal(await inventory.locator("tbody tr").first().locator("td").first().textContent(), "Shopify")
    await inventory.getByRole("button", { name: "View Meta Ads workspaces", exact: true }).click()
    assert.equal(await workspaces.locator("tbody tr").count(), 1)
    await page.getByLabel("In use only").uncheck()
    assert.equal(await workspaces.locator("tbody tr").count(), 2)
    await page.getByRole("button", { name: "Connector usage", exact: true }).click()
    await page.getByLabel("Search connectors").fill("google ads")
    assert.equal(await inventory.locator("tbody tr").count(), 2)
    await inventory.getByRole("button", { name: "View Google Ads workspaces", exact: true }).click()
    assert.equal(await workspaces.locator("tbody tr").count(), 1)
    assert.ok(await workspaces.getByText("Client Shop", { exact: true }).isVisible())
    assert.ok(await workspaces.getByRole("row", { name: /Client Shop/ }).getByRole("list").getByText("Google Ads", { exact: true }).isVisible())
    await page.getByRole("button", { name: "Clear connector filter" }).click()
    assert.equal(await workspaces.locator("tbody tr").count(), 3)
    await page.getByRole("button", { name: "Connector usage", exact: true }).click()
    connectorsRefreshed = true
    await page.getByRole("button", { name: "Refresh", exact: true }).click()
    await shopify.getByRole("cell", { name: "3", exact: true }).first().waitFor()
    assert.deepEqual((await counts(shopify)).slice(0, 7), ["Shopify", "3", "3", "1", "1", "5", "3"])
    await page.setViewportSize({ width: 375, height: 667 })
    const tableBounds = await inventory.boundingBox()
    assert.ok(tableBounds && tableBounds.width <= 375)
    assert.ok(await inventory.evaluate(element => element.scrollWidth > element.clientWidth))
    if (process.env.ADMIN_CONNECTOR_SCREENSHOT_PREFIX) await page.screenshot({ path: `${process.env.ADMIN_CONNECTOR_SCREENSHOT_PREFIX}-mobile.png` })
    await page.setViewportSize({ width: 1280, height: 820 })
    await page.getByRole("button", { name: "People & access" }).click()
    await page.getByText("Showing 1–100", { exact: true }).waitFor()
    await page.getByRole("button", { name: "Next users page" }).click()
    const directory = page.getByRole("region", { name: "Users table" })
    await directory.getByText("staff@example.test", { exact: true }).waitFor()
    assert.ok(await directory.getByText("Agency client owner", { exact: true }).isVisible())
    assert.ok(await directory.getByText("Agency client user", { exact: true }).isVisible())
    assert.equal(await page.getByRole("button", { name: "Next users page" }).isDisabled(), true)
    await page.getByRole("button", { name: "Previous users page" }).click()
    await directory.getByText("business0@example.test", { exact: true }).waitFor()
    await page.getByPlaceholder("User, workspace, or role").fill("staff@example.test")
    await directory.getByText("staff@example.test", { exact: true }).waitFor()
    assert.equal(await directory.getByText("business0@example.test", { exact: true }).count(), 0)
    assert.ok(calls.some(([search, offset]) => search === "staff@example.test" && offset === 0))
  } finally { await browser.close() }
})
