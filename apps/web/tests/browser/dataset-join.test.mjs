import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"
import { chromium } from "playwright-core"

const web = fileURLToPath(new URL("../../", import.meta.url))
const base = "https://decisionate.test"
const fixtures = {
  "@clerk/nextjs": `
    const user = { id: "owner" }
    export const useUser = () => ({ user, isLoaded: true })
    export const useAuth = () => ({ userId: user.id, isLoaded: true, isSignedIn: true })`,
  "next/link": "export default function Link(props) { return <a {...props} /> }",
  "@/lib/use-active-workspace": 'export const useActiveWorkspace = () => ({ activeWorkspaceId: "owner", workspaceVersion: 1 })',
  "@/lib/use-workspace-access": "export const useWorkspaceAccess = () => ({ canManageWorkspaceData: true, loadingWorkspaceAccess: false })",
}

test("Datasets opens a saved join's settings and saves a separate dataset without deleting the original", { timeout: 30_000 }, async () => {
  const bundle = await build({
    bundle: true, write: false, platform: "browser", jsx: "automatic", tsconfig: web + "tsconfig.json",
    define: { "process.env": JSON.stringify({ NEXT_PUBLIC_API_URL: `${base}/api` }) },
    stdin: { resolveDir: web, loader: "tsx", contents: `
      import { createRoot } from "react-dom/client"
      import { DatasetJoinWorkspace } from "./features/datasets/components/dataset-join-workspace"
      createRoot(document.querySelector("#root")).render(<DatasetJoinWorkspace fromId={3} />)
    ` },
    plugins: [{ name: "join-fixtures", setup(builder) {
      builder.onResolve({ filter: /.*/ }, args => args.path in fixtures ? { path: args.path, namespace: "fixture" } : null)
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ contents: fixtures[args.path], loader: "tsx", resolveDir: web }))
    } }],
  })
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined })
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    page.setDefaultTimeout(5_000)
    const requests = [], errors = []
    page.on("pageerror", error => errors.push(error.message))
    const filter = { column: "store", values: ["East"] }
    const selections = [
      { dataset_id: 1, date_column: "date", metric_columns: ["sales"], dimension_filter: filter },
      { dataset_id: 2, date_column: "date", metric_columns: ["spend"] },
    ]
    const original = { id: 3, file_name: "old-join.parquet", source_type: "joined", row_count: 2, column_count: 3,
      source_config: JSON.stringify({ join_definition: { selections, start_date: "2026-01-01", end_date: "2026-03-31", aggregation_type: "sum" } }) }
    const sources = ["store.csv", "ads.csv"].map((file_name, index) => ({ id: index + 1, file_name, source_type: "csv", row_count: 50, column_count: 3 }))
    await page.route(`${base}/**`, route => {
      const request = route.request(), url = new URL(request.url())
      if (request.method() !== "GET") requests.push([request.method(), url.pathname, request.postDataJSON()])
      if (url.pathname === "/datasets/join") return route.fulfill({ contentType: "text/html", body: '<!doctype html><main id="root"></main><script src="/fixture.js"></script>' })
      if (url.pathname === "/fixture.js") return route.fulfill({ contentType: "application/javascript", body: bundle.outputFiles[0].text })
      if (url.pathname === "/api/datasets/") return route.fulfill({ json: [...sources, original] })
      if (url.pathname === "/api/datasets/join/metadata") return route.fulfill({ json: { datasets: url.searchParams.getAll("dataset_ids").map(value => {
        const id = Number(value), metric = id === 1 ? "sales" : "spend"
        return { dataset_id: id, file_name: sources[id - 1].file_name, columns: ["date", metric], numeric_columns: [metric],
          date_columns: ["date"], default_date_column: "date", date_range: { start: "2026-01-01", end: "2026-03-31" } }
      }) } })
      if (/^\/api\/datasets\/\d+\/dimensions$/.test(url.pathname)) return route.fulfill({ json: {
        columns: [{ column: "store" }], values: ["East", "West"], next_offset: null,
      } })
      if (url.pathname === "/api/datasets/join/save") return route.fulfill({ json: { derived_dataset_id: 4, dataset_ids: [1, 2],
        matched_period_count: 1, datasets: [{ label: "Store sales" }], rows: [{ period: "2026-01-01", "Store sales": 100 }] } })
      return route.fulfill({ status: 404, json: { detail: "No fixture for this request" } })
    })

    await page.goto(`${base}/datasets/join?from=3`)
    assert.equal(await page.getByRole("link", { name: "Back to Datasets" }).getAttribute("href"), "/datasets")
    const save = page.getByRole("button", { name: "Create joined dataset", exact: true })
    await page.getByRole("group", { name: "store.csv", exact: true }).getByRole("checkbox", { name: "sales", exact: true }).waitFor()
    assert.equal(await page.getByLabel("End date").inputValue(), "2026-03-31")
    await page.getByRole("button", { name: "Remove dataset: ads.csv" }).click()
    assert.ok(await save.isDisabled())
    assert.deepEqual(requests, [])
    await page.getByRole("combobox", { name: "Source datasets" }).click()
    const options = page.getByRole("listbox", { name: "Source datasets" })
    assert.equal(await options.getByRole("option", { name: "old-join.parquet" }).count(), 0)
    await options.getByRole("option", { name: "ads.csv", exact: true }).click()
    await page.getByRole("combobox", { name: "Source datasets" }).press("Escape")
    await page.getByLabel("Aggregate", { exact: true }).selectOption("avg")
    await save.click()
    const result = page.getByRole("region", { name: "Joined dataset saved" })
    await result.waitFor()
    assert.equal(await result.getByRole("link", { name: "Open joined dataset" }).getAttribute("href"), "/datasets/4")
    assert.deepEqual(requests, [["POST", "/api/datasets/join/save", {
      selections, start_date: "2026-01-01", end_date: "2026-03-31", period_filter: "all", aggregation_type: "avg",
    }]])
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
})
