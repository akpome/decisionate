import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"
import { chromium } from "playwright-core"

const web = fileURLToPath(new URL("../../", import.meta.url))
const base = "https://decisionate.test"
const fixtures = {
  "@clerk/nextjs": `
    const user = { id: "owner", primaryEmailAddress: { emailAddress: "owner@example.test" } }
    export const useUser = () => ({ user, isLoaded: true })
    export const useAuth = () => ({ userId: user.id, isLoaded: true })`,
  "next/link": "export default function Link(props) { return <a {...props} /> }",
  "next/dynamic": "export default function dynamic() { return () => null }",
}

test("Dashboard preserves its editor on focus and displays historical linked records", { timeout: 45_000 }, async () => {
  const bundle = await build({
    bundle: true, write: false, platform: "browser", jsx: "automatic", tsconfig: web + "tsconfig.json",
    define: { "process.env": JSON.stringify({ NEXT_PUBLIC_API_URL: `${base}/api` }) },
    stdin: { resolveDir: web, loader: "tsx", contents: `
      import { createRoot } from "react-dom/client";
      import DashboardPage from "./app/dashboard/page";
      createRoot(document.querySelector("#root")).render(<DashboardPage />);
    ` },
    plugins: [{ name: "dashboard-fixtures", setup(builder) {
      builder.onResolve({ filter: /.*/ }, args => args.path in fixtures ? { path: args.path, namespace: "fixture" } : null)
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ contents: fixtures[args.path], loader: "tsx", resolveDir: web }))
    } }],
  })
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined })
  let releaseAccess, accessGate, role = "owner", joinReads = 0
  try {
    const page = await browser.newPage()
    await page.clock.setFixedTime(new Date("2026-12-04T16:00:00Z"))
    page.setDefaultTimeout(5_000)
    const errors = []
    page.on("pageerror", error => errors.push(error.message))
    const dataset = { id: 1, file_name: "shop.csv", row_count: 2, column_count: 2, source_type: "csv" }
    const rows = [{ date: "2026-01-01", orders: 10 }, { date: "2026-02-01", orders: 15 }]
    const preference = { selected_dataset_id: 1, dashboard_preferences: { 1: { startDate: "2026-01-01", endDate: "2026-11-29" } } }

    await page.route(`${base}/**`, async route => {
      switch (new URL(route.request().url()).pathname) {
        case "/fixture.js": return route.fulfill({ contentType: "application/javascript", body: bundle.outputFiles[0].text })
        case "/api/organizations/workspaces":
          await accessGate
          return route.fulfill({ json: [{ owner_user_id: "owner", role }] })
        case "/api/organizations/me": return route.fulfill({ json: null })
        case "/api/organizations/preferences/dashboard": return route.fulfill({ json: { selected_dashboard: "general-business" } })
        case "/api/organizations/preferences/dataset": return route.fulfill({ json: preference })
        case "/api/datasets/": return route.fulfill({ json: [dataset] })
        case "/api/datasets/1/details": {
          const linked = dataset.source_type === "entity_matching"
          const date = linked ? "record_date" : "date"
          const columns = linked ? ["metric_230_net_sales", "metric_231_net_sales"] : ["orders"]
          return route.fulfill({ json: {
            ...dataset, columns: [date, ...columns], date_columns: [date], preview: rows, all_rows: rows,
            metrics: columns.map(column => ({ column, total: 999 })),
            chart: { x_key: date, y_key: columns[0], data: rows },
          } })
        }
        case "/api/datasets/join/cache": joinReads++; return route.fulfill({ json: null })
        case "/api/datasets/1/share/status": return route.fulfill({ json: { enabled: false } })
        case "/dashboard": return route.fulfill({ contentType: "text/html", body: '<!doctype html><main id="root"></main><script src="/fixture.js"></script>' })
        default: return route.fulfill({ status: 404, json: { detail: "No fixture for this request" } })
      }
    })

    await page.goto(`${base}/dashboard`)
    const edit = page.getByRole("button", { name: "Edit dashboard" })
    await edit.waitFor().catch(async error => {
      throw new Error(`Dashboard did not load: ${errors.join("; ")} ${await page.locator("main").innerText()}`, { cause: error })
    })
    await edit.click()
    await page.getByRole("button", { name: "Filters", exact: true }).click()
    const start = page.getByLabel("Start date", { exact: true })
    await start.fill("2026-02-01")
    const initialJoinReads = joinReads
    const focus = () => page.evaluate(() => window.dispatchEvent(new Event("focus")))
    const isAccessLookup = request => new URL(request.url()).pathname === "/api/organizations/workspaces"
      && request.url().includes("include_managed_client_workspaces=true")

    accessGate = new Promise(resolve => { releaseAccess = resolve })
    await Promise.all([page.waitForRequest(isAccessLookup), focus()])
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.equal(await page.getByRole("button", { name: "Done editing" }).count(), 1)
    assert.ok(await page.getByLabel("Date column", { exact: true }).isVisible())
    assert.equal(await start.inputValue(), "2026-02-01")
    await Promise.all([page.waitForResponse(response => isAccessLookup(response.request())), releaseAccess()])
    assert.equal(await start.inputValue(), "2026-02-01")
    assert.equal(joinReads, initialJoinReads)

    role = "member"
    await Promise.all([page.waitForResponse(response => isAccessLookup(response.request())), focus()])
    await page.getByRole("button", { name: "Done editing" }).waitFor({ state: "detached" })
    await page.getByRole("button", { name: "Select Metrics", exact: true }).waitFor()

    // The linked product exercise is older than the usual rolling-year window.
    role = "owner"
    Object.assign(dataset, { file_name: "linked-products.parquet", source_type: "entity_matching", row_count: 3, column_count: 3 })
    rows.splice(0, rows.length,
      { record_date: "2025-01-01", metric_230_net_sales: 250, metric_231_net_sales: null },
      { record_date: "2025-02-02", metric_230_net_sales: null, metric_231_net_sales: 320 },
      { record_date: null, metric_230_net_sales: 800, metric_231_net_sales: null },
    )
    preference.dashboard_preferences[1] = { startDate: "2025-12-04", endDate: "2026-12-04", selectedMetrics: ["metric_230_net_sales", "metric_231_net_sales"] }
    await page.reload()
    await page.getByText("Showing", { exact: false }).filter({ hasText: "2025-01-01" }).first().waitFor()
    const kpis = page.locator(".dashboard-kpi-strip-card")
    await kpis.getByText("250", { exact: true }).waitFor()
    await kpis.getByText("320", { exact: true }).waitFor()
    assert.equal(await start.inputValue(), "2025-01-01")
    assert.equal(await page.getByLabel("End date", { exact: true }).inputValue(), "2025-02-02")
    assert.equal(await page.getByText("No chart data for the selected dates and metrics.").count(), 0)

    await start.fill("2026-01-01")
    await page.getByText("No records in the selected dates.", { exact: false }).waitFor()
    assert.equal(await kpis.getByText("Not available", { exact: true }).count(), 2)
    await page.getByRole("button", { name: "Use available dates" }).click()
    assert.equal(await start.inputValue(), "2025-01-01")
    await kpis.getByText("250", { exact: true }).waitFor()

    await start.fill("2026-01-01")
    await page.getByRole("button", { name: "Reset view", exact: true }).click()
    assert.equal(await start.inputValue(), "2025-01-01")
    await kpis.getByText("250", { exact: true }).waitFor()
    assert.deepEqual(errors, [])
  } finally {
    releaseAccess?.()
    await browser.close()
  }
})
