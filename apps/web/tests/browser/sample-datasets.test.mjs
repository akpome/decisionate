import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"
import { chromium } from "playwright-core"

const web = fileURLToPath(new URL("../../", import.meta.url))
const fixtures = {
  "@clerk/nextjs": "const user = { id: 'owner' }; export const useUser = () => ({ user })",
  "next/link": "export default function Link(props) { return <a {...props} /> }",
  "@/app/use-decisionate-language": "export const useDecisionateText = () => ({ t: text => text })",
  "@/features/datasets/components/connection-pull-widget": "export const ConnectionPullWidget = () => null",
  "@/features/datasets/components/signed-url-import": "export const SignedUrlImport = () => null",
  "@/features/datasets/components/dataset-list": `
    export function DatasetList({ datasets }) {
      return <ul>{datasets.map(row => <li key={row.id}>Saved: {row.file_name}</li>)}</ul>
    }`,
  "@/lib/api": `
    export const getOrganizationWorkspaces = async () => [
      { id: 1, owner_user_id: "owner", role: "owner", is_managed_client: false },
      { id: 2, owner_user_id: "shared", role: "member", is_managed_client: false },
      { id: 3, owner_user_id: "agency:client:owned", role: "client_owner", is_managed_client: true },
      { id: 4, owner_user_id: "agency:client:shared", role: "client_user", is_managed_client: true },
    ]
    export const getDatasetSources = async () => []
    export const getDataSourceConnections = async () => []
    export const getDatasets = async (_user, workspace) => (await fetch("/fixtures/datasets?workspace=" + workspace)).json()
    export async function uploadDataset(file, user, workspace) {
      return (await fetch("/fixtures/upload", {
        method: "POST", body: JSON.stringify({ user, workspace, name: file.name, csv: await file.text() })
      })).json()
    }
    export const waitForDataIngestionJob = async (job, _user, workspace) =>
      (await fetch("/fixtures/jobs/" + job + "?workspace=" + workspace)).json()
  `,
}

test("samples only offer direct imports and stay in the workspace that added them", { timeout: 40_000 }, async () => {
  const bundle = await build({
    bundle: true, write: false, platform: "browser", jsx: "automatic", tsconfig: web + "tsconfig.json",
    stdin: { resolveDir: web, loader: "tsx", contents: `
      import { createRoot } from "react-dom/client"
      import DatasetsPage from "./app/dashboard/datasets/page"
      import { setActiveWorkspaceId } from "./lib/workspace-context"
      window.switchWorkspace = id => setActiveWorkspaceId("owner", id)
      createRoot(document.querySelector("#root")).render(<DatasetsPage />)
    ` },
    plugins: [{ name: "sample-fixtures", setup(builder) {
      builder.onResolve({ filter: /.*/ }, args => args.path in fixtures ? { path: args.path, namespace: "fixture" } : null)
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ contents: fixtures[args.path], loader: "tsx", resolveDir: web }))
    } }],
  })
  const library = JSON.parse(await readFile(web + "features/support/practice-library.generated.json", "utf8"))
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined })
  let release
  try {
    const page = await browser.newPage({ viewport: { width: 375, height: 812 } })
    await page.clock.setFixedTime(new Date("2028-03-19T23:59:59Z"))
    page.setDefaultTimeout(5_000)
    const base = "https://decisionate.test"
    const uploads = []
    const saved = []
    const completion = new Promise(resolve => { release = resolve })
    await page.route(base + "/**", async route => {
      const url = new URL(route.request().url())
      if (url.pathname === "/fixtures.js") return route.fulfill({ contentType: "application/javascript", body: bundle.outputFiles[0].text })
      if (url.pathname === "/fixtures/datasets") return route.fulfill({ json: saved.filter(dataset => dataset.workspace_id === url.searchParams.get("workspace")) })
      if (url.pathname === "/fixtures/upload") {
        uploads.push(route.request().postDataJSON())
        return route.fulfill({ json: { status: "queued", job_id: uploads.length } })
      }
      if (url.pathname.startsWith("/fixtures/jobs/")) {
        const id = Number(url.pathname.split("/").at(-1))
        const upload = uploads[id - 1]
        assert.equal(url.searchParams.get("workspace"), upload.workspace)
        if (id === 2) await completion
        saved.push({ id, file_name: upload.name, workspace_id: upload.workspace })
        return route.fulfill({ json: { status: "succeeded" } })
      }
      if (url.pathname.startsWith(library.assetBase)) {
        return route.fulfill({ body: await readFile(web + "public" + url.pathname), contentType: "text/csv" })
      }
      return route.fulfill({ contentType: "text/html", body: '<meta name="viewport" content="width=device-width, initial-scale=1"><main id="root"></main><script src="/fixtures.js"></script>' })
    })
    await page.goto(base + "/datasets#sample-datasets")
    await page.getByText("Sample datasets", { exact: true }).click()
    const samples = page.locator("#sample-datasets")
    await samples.getByText("Connections and source formats", { exact: true }).click()
    assert.ok(await samples.getByRole("button", { name: "Add to workspace service-tickets.parquet" }).isVisible())
    assert.equal(await samples.getByText("postgresql.sql", { exact: true }).count(), 0)
    assert.equal(await samples.getByRole("button", { name: /Download/ }).count(), 0)
    assert.equal(await samples.locator("a").count(), 0)
    await page.getByText("Physical shops", { exact: true }).click()
    await page.getByRole("button", { name: "Add to workspace square-store-daily.csv" }).click()
    await page.getByText("Saved: square-store-daily.csv", { exact: true }).waitFor()
    const storefront = samples.getByText("square-store-daily.csv", { exact: true }).locator("..")
    await storefront.getByText("Added", { exact: true }).waitFor()
    assert.equal(await storefront.getByRole("button").count(), 0)
    assert.deepEqual(uploads.map(({ workspace, name }) => [workspace, name]), [["owner", "square-store-daily.csv"]])
    await page.getByText("Planning and weekly review", { exact: true }).click()
    // Sunday isn't complete until the next UTC Monday.
    await samples.getByText("weekly-shop-targets-Monday-2028-03-06.csv", { exact: true }).waitFor()
    await page.getByText("Sample datasets", { exact: true }).click()
    await page.clock.setFixedTime(new Date("2028-03-20T00:00:00Z"))
    await page.getByText("Sample datasets", { exact: true }).click()
    const reportWeek = "Monday-2028-03-13"
    const targets = `weekly-shop-targets-${reportWeek}.csv`
    await samples.getByText(`weekly-shop-forecast-${reportWeek}.csv`, { exact: true }).waitFor()
    await samples.getByText(targets, { exact: true }).waitFor()
    await Promise.all([
      page.waitForRequest(request => request.url().includes("/fixtures/jobs/2")),
      page.getByRole("button", { name: "Add to workspace " + targets }).click(),
    ])
    assert.match(uploads[1].csv.trim().split(/\r?\n/).at(-1), /^2028-03-19,/)
    assert.equal(uploads[1].name, targets)
    assert.match(uploads[1].csv, /^2028-03-13,/m)

    await page.evaluate(() => window.switchWorkspace("shared"))
    await page.getByText(/This shared workspace is read-only/).waitFor()
    assert.equal(await page.getByRole("button", { name: /Add to workspace/ }).count(), 0)
    assert.equal(await samples.locator("a").count(), 0)
    await Promise.all([page.waitForResponse(response => response.url().includes("/fixtures/jobs/2")), release()])
    assert.equal(await page.getByText(/^Saved:/).count(), 0)
    await page.evaluate(() => window.switchWorkspace("owner"))
    await page.getByText("Saved: " + targets, { exact: true }).waitFor()
    await samples.getByText("Planning and weekly review", { exact: true }).click()
    const weekly = samples.getByText(targets, { exact: true }).locator("..")
    await weekly.getByText("Added", { exact: true }).waitFor()
    assert.equal(await weekly.getByRole("link", { name: "Performance Insights" }).getAttribute("href"), "/business-analysis?dataset=2")
    const forecastFile = `weekly-shop-forecast-${reportWeek}.csv`
    await samples.getByRole("button", { name: "Add to workspace " + forecastFile }).click()
    await page.getByText("Saved: " + forecastFile, { exact: true }).waitFor()
    const shortcut = samples.getByRole("link", { name: "Forecasts" })
    assert.equal(await shortcut.getAttribute("href"), "/business-analysis/forecasts?dataset=3")
    assert.match(uploads[2].csv.trim().split(/\r?\n/).at(-1), /^2028-03-13,/)

    for (const file of [
      "weekly-shop-economics-history", "weekly-shop-counter", "weekly-shop-web", "weekly-shop-members",
      "weekly-shop-cash", "attribution-sales", "attribution-spend",
    ]) {
      const name = `${file}-${reportWeek}.csv`
      await samples.getByRole("button", { name: "Add to workspace " + name, exact: true }).click()
      await page.getByText("Saved: " + name, { exact: true }).waitFor()
      assert.equal(uploads.at(-1).workspace, "owner")
      assert.match(uploads.at(-1).csv, file === "weekly-shop-cash" ? /^2028-03-27,/m : /^2028-03-19,/m)
    }

    await samples.getByText("Customers and sales", { exact: true }).click()
    await samples.getByRole("button", { name: "Add to workspace new-shop-purchases.csv" }).click()
    await page.getByText("Saved: new-shop-purchases.csv", { exact: true }).waitFor()
    assert.match(uploads.at(-1).csv, /^2026-09-01,SHOP-01,/m)
    assert.match(uploads.at(-1).csv, /^2026-10-11,SHOP-10,/m)

    await page.evaluate(() => window.switchWorkspace("agency:client:owned"))
    await page.getByRole("button", { name: "Add data", exact: true }).waitFor()
    assert.equal(await shortcut.count(), 0)
    assert.equal(await page.getByText(/This shared workspace is read-only/).count(), 0)
    await samples.getByText("Planning and weekly review", { exact: true }).click()
    await samples.getByRole("button", { name: "Add to workspace " + targets }).click()
    await page.getByText("Saved: " + targets, { exact: true }).waitFor()
    assert.equal(uploads.at(-1).workspace, "agency:client:owned")
    await samples.getByText("Shopify + QuickBooks + Stripe + Google Ads", { exact: true }).click()
    await samples.getByRole("button", { name: "Add to workspace maple-shopify-sales.csv" }).click()
    await page.getByText("Saved: maple-shopify-sales.csv", { exact: true }).waitFor()
    assert.equal(uploads.at(-1).workspace, "agency:client:owned")
    assert.equal(uploads.at(-1).name, "maple-shopify-sales.csv")
    assert.match(uploads.at(-1).csv.trim().split(/\r?\n/).at(-1), /^2026-12-13,/)
    await page.evaluate(() => window.switchWorkspace("agency:client:shared"))
    await page.getByText(/This shared workspace is read-only/).waitFor()
    assert.equal(await page.getByRole("button", { name: "Add data", exact: true }).count(), 0)
    assert.equal(await samples.getByRole("button", { name: /Add to workspace/ }).count(), 0)
  } finally {
    release?.()
    await browser.close()
  }
})
