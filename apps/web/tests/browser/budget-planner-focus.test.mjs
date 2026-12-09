import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"
import { chromium } from "playwright-core"

const web = fileURLToPath(new URL("../../", import.meta.url))
const fixtureModules = {
  "@clerk/nextjs": `
    const user = { id: "owner", primaryEmailAddress: { emailAddress: "owner@example.test" } }
    export const useUser = () => ({ user, isLoaded: true })`,
  "next/link": "export default function Link(props) { return <a {...props} /> }",
  "next/navigation": "export const useRouter = () => ({push: url => window.location.assign(url)})",
  "./planner.module.css": "export default {}",
  "@/features/datasets/components/dimension-filter": "export const DatasetDimensionFilter = () => null",
  "@/lib/api": `
    export async function getOrganizationWorkspaces() { return (await fetch("/fixture/workspaces")).json() }
    export async function correlationRequest(user, path, init) {
      if (path.startsWith("/budget-plans")) return (await fetch("/fixture/plans", init)).json()
      return { datasets: [{ dataset_id: 1, dataset_label: "Shop sales", date_columns: ["date"],
        metrics: [{ metric_key: "revenue", label: "Revenue", unit: "currency", aggregation: "sum" }] }], next_offset: null }
    }`,
}

test("Budget Allocation preserves an unfinished setup during focus refresh and isolates workspace changes", { timeout: 40_000 }, async () => {
  const bundle = await build({
    bundle: true, write: false, platform: "browser", jsx: "automatic", tsconfig: web + "tsconfig.json",
    stdin: { resolveDir: web, loader: "tsx", contents: `
      import { createRoot } from "react-dom/client";
      import BudgetPlannerPage from "./app/dashboard/budget-planner/page";
      import { ForecastNextStep } from "./features/dashboard/components/forecast-next-step";
      import { nextMonday } from "./features/budget-planner/types";
      import { setActiveWorkspaceId } from "./lib/workspace-context";
      window.switchWorkspace = () => setActiveWorkspaceId("owner", "other-workspace");
      const forecast = { dataset_id: 1, forecast: { value_column: "revenue", date_column: "date", forecast_periods: [nextMonday()], forecast: [100] } };
      createRoot(document.querySelector("#root")).render(location.pathname === "/forecasts"
        ? <ForecastNextStep data={forecast} grouping="weekly" aggregation="sum" userId="owner" workspaceId="owner" useWeeklyTotals={()=>{}} />
        : <BudgetPlannerPage />);
    ` },
    plugins: [{ name: "budget-fixtures", setup(builder) {
      builder.onResolve({ filter: /.*/ }, args => args.path in fixtureModules ? { path: args.path, namespace: "fixture" } : null)
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ contents: fixtureModules[args.path], loader: "tsx", resolveDir: web }))
    } }],
  })
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined })
  let releaseAccess
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(5_000)
    const errors = []
    page.on("pageerror", error => errors.push(error.message))
    let accessGate, planLoads = 0
    const base = "https://decisionate.test"
    const holdAccess = () => { accessGate = new Promise(resolve => { releaseAccess = resolve }) }
    await page.route(`${base}/**`, async route => {
      switch (new URL(route.request().url()).pathname) {
        case "/fixture.js": return route.fulfill({ contentType: "application/javascript", body: bundle.outputFiles[0].text })
        case "/fixture/workspaces":
          await accessGate
          return route.fulfill({ json: [{ owner_user_id: "owner", role: "owner" }, { owner_user_id: "other-workspace", role: "member" }] })
        case "/fixture/plans":
          planLoads++
          return route.fulfill({ json: { plans: [], next_offset: null } })
        default: return route.fulfill({ contentType: "text/html", body: '<!doctype html><main id="root"></main><script src="/fixture.js"></script>' })
      }
    })
    await page.goto(`${base}/forecasts`)
    await page.getByLabel("Weekly goal for revenue").fill("120")
    await page.getByText(/You need 20 more to reach your goal/).waitFor()
    await page.getByRole("button", { name: "Test a spending split" }).click()
    await page.getByRole("heading", { name: "Budget Allocation", exact: true }).waitFor()
    await page.getByText("Could the same budget deliver a better result?", { exact: true }).waitFor()
    assert.equal(await page.getByLabel("Result goal for the whole plan (optional)").inputValue(), "120")
    assert.equal(await page.getByLabel("Planning weeks").inputValue(), "1")
    await page.waitForFunction(() => document.querySelector('select option:checked[value="revenue"]'))
    assert.equal(await page.getByLabel("Result metric").inputValue(), "revenue")
    assert.equal(await page.getByLabel("Total budget").inputValue(), "")
    await page.getByLabel("Plan name").fill("Holiday test")
    await page.getByLabel("Total budget").fill("8792.53")
    await page.getByLabel("Currency").selectOption("USD")
    await page.getByLabel("Planning weeks").fill("6")
    await page.getByLabel("Option 1 name").fill("Search ads")
    await page.getByRole("combobox", { name: "Outcome dataset" }).click()
    await page.getByRole("option", { name: "Shop sales" }).click()
    await page.getByLabel("Result metric").selectOption("revenue")
    const confirmation = page.getByRole("checkbox", { name: /spending options do not overlap/ })
    await confirmation.check()

    holdAccess()
    await Promise.all([page.waitForRequest(`${base}/fixture/workspaces`), page.evaluate(() => window.dispatchEvent(new Event("focus")))])
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.equal(await page.getByText("Loading workspace...", { exact: true }).count(), 0)
    assert.equal(await page.getByLabel("Plan name").inputValue(), "Holiday test")
    assert.equal(await page.getByLabel("Total budget").inputValue(), "8792.53")
    assert.equal(await page.getByLabel("Currency").inputValue(), "USD")
    assert.equal(await page.getByLabel("Planning weeks").inputValue(), "6")
    assert.equal(await page.getByLabel("Option 1 name").inputValue(), "Search ads")
    assert.equal(await page.getByLabel("Result metric").inputValue(), "revenue")
    assert.ok(await confirmation.isChecked())
    await Promise.all([page.waitForResponse(`${base}/fixture/workspaces`), releaseAccess()])
    assert.equal(await page.getByLabel("Plan name").inputValue(), "Holiday test")
    assert.equal(planLoads, 1)

    holdAccess()
    await page.evaluate(() => window.switchWorkspace())
    await page.getByRole("status").filter({ hasText: "Loading workspace..." }).waitFor()
    assert.equal(await page.getByLabel("Plan name").count(), 0)
    releaseAccess()
    await page.getByLabel("Plan name").waitFor()
    assert.equal(await page.getByLabel("Total budget").inputValue(), "")
    assert.equal(await page.getByLabel("Currency").inputValue(), "CAD")
    assert.ok(!(await confirmation.isChecked()))
    assert.deepEqual(errors, [])
  } finally {
    releaseAccess?.()
    await browser.close()
  }
})
