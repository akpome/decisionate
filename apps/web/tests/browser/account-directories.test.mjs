import assert from "node:assert/strict"
import test from "node:test"
import { fileURLToPath } from "node:url"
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

test("agency roster and paged platform directory show real memberships and workspace connectors", { timeout: 40_000 }, async () => {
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
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined })
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 820 } })
    page.setDefaultTimeout(5_000)
    const calls = []
    let refreshed = false
    const ownerProfile = { account_type: "agency_client", account_name: "Test Agency", workspace_name: "Client Shop", workspace_id: 2, role: "client_owner" }
    const userProfile = { ...ownerProfile, role: "client_user" }
    const user = (id, email, profile) => ({ clerk_user_id: id, email, organization_count: 1, organization_names: [profile.workspace_name], account_types: [profile.account_type], account_profiles: [profile], roles: [profile.role], owner: profile.role.endsWith("owner") })
    const users = [...Array.from({ length: 100 }, (_, i) => user(`usr_${i}`, `business${i}@example.test`, { account_type: "professional", account_name: "Business", workspace_name: "Business", workspace_id: 1, role: "owner" })),
      user("usr_client_owner", "owner@example.test", ownerProfile), user("usr_client_user", "staff@example.test", userProfile)]
    const workspace = { id: 2, name: "Client Shop", owner_user_id: "agency:client:shop", owner_account_id: "usr_client_owner", owner_email: "owner@example.test", plan: "client", subscription_status: "managed", member_count: 2, dataset_count: 1, decision_count: 0, evaluated_decision_count: 0,
      connectors: [{ source_type: "shopify", label: "Shopify", status: "connected", connection_count: 1, last_synced_at: "2026-12-20T01:00:00" }, { source_type: "google_ads", label: "Google Ads", status: "draft", connection_count: 1 }] }
    await page.route(`${origin}/**`, route => {
      const url = new URL(route.request().url())
      if (url.pathname === "/fixture.js") return route.fulfill({ contentType: "application/javascript", body: bundle.outputFiles[0].text })
      if (url.pathname === "/fixtures/roster") {
        assert.equal(url.searchParams.get("workspace"), "agency")
        return route.fulfill({ json: [{ workspace_id: workspace.owner_user_id, workspace_name: workspace.name, is_paused: false, people: [
          { email: "owner@example.test", role: "client_owner", status: "joined" },
          { email: refreshed ? "newstaff@example.test" : "staff@example.test", role: "client_user", status: "joined" },
        ] }, { workspace_id: "agency:client:second", workspace_name: "Pending Shop", is_paused: true, people: [{ email: "pending@example.test", role: "client_owner", status: "invited" }] }] })
      }
      if (url.pathname === "/fixtures/workspaces") return route.fulfill({ json: [workspace] })
      if (url.pathname === "/fixtures/members") return route.fulfill({ json: [
        { id: 1, clerk_user_id: "usr_client_owner", email: "owner@example.test", role: "client_owner" },
        { id: 2, clerk_user_id: "usr_client_user", email: "staff@example.test", role: "client_user" },
      ] })
      if (url.pathname === "/fixtures/users") {
        const search = url.searchParams.get("search"), offset = Number(url.searchParams.get("offset")), limit = Number(url.searchParams.get("limit"))
        calls.push([search, offset, limit])
        return route.fulfill({ json: users.filter(row => !search || row.email.includes(search)).slice(offset, offset + limit) })
      }
      return route.fulfill({ contentType: "text/html", body: '<meta name="viewport" content="width=device-width, initial-scale=1"><main id="root"></main><script src="/fixture.js"></script>' })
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
    await workspaces.getByText("Shopify", { exact: true }).waitFor()
    assert.ok(await workspaces.getByText("Google Ads", { exact: true }).isVisible())
    assert.ok(await workspaces.getByText(/Draft · Not synced/).isVisible())
    assert.ok(await workspaces.getByText("owner@example.test", { exact: true }).isVisible())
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
