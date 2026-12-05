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
    export const useAuth = () => ({ userId: user.id, isLoaded: true, isSignedIn: true })`,
  "next/link": "export default function Link(props) { return <a {...props} /> }",
  "next/navigation": "const router = {}; export const useParams = () => ({ id: '1' }); export const useRouter = () => router",
}

test("linked dataset shows each row's quantity in a shared column and retains the full source table", { timeout: 20_000 }, async () => {
  const bundle = await build({
    bundle: true, write: false, platform: "browser", jsx: "automatic", tsconfig: web + "tsconfig.json",
    define: { "process.env": JSON.stringify({ NEXT_PUBLIC_API_URL: `${base}/api` }) },
    stdin: { resolveDir: web, loader: "tsx", contents: `
      import { createRoot } from "react-dom/client";
      import DatasetDetailsPage from "./app/dashboard/datasets/[id]/page";
      createRoot(document.querySelector("#root")).render(<DatasetDetailsPage />);
    ` },
    plugins: [{ name: "dataset-fixtures", setup(builder) {
      builder.onResolve({ filter: /.*/ }, args => args.path in fixtures ? { path: args.path, namespace: "fixture" } : null)
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ contents: fixtures[args.path], loader: "tsx", resolveDir: web }))
    } }],
  })
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(5_000)
    const errors = []
    page.on("pageerror", error => errors.push(error.message))
    const preview = {
      record_date: "2026-11-12", source_dataset_id: "153", source_dataset: "store.csv", source_type: "csv", source_row: "1",
      canonical_entity_id: "entity-1", canonical_entity_key: "sku:lamp", canonical_name: "Desk lamp", match_status: "Linked",
      source_153__date: "2026-11-12", source_153__sku: "lamp", source_153__product_name: "Desk Lamp",
      source_153__quantity: 2, source_153__net_sales: 29, source_153__currency: "CAD", metric_153__quantity: 2,
      source_154__date: null, source_154__sku: null, source_154__product_name: null,
      source_154__quantity: null, source_154__net_sales: null, source_154__currency: null, metric_154__quantity: null,
    }
    const otherSource = {
      ...preview,
      source_dataset_id: 154, source_dataset: "online.csv",
      source_153__date: null, source_153__sku: null, source_153__product_name: null,
      source_153__quantity: null, source_153__net_sales: null, source_153__currency: null, metric_153__quantity: null,
      source_154__date: "2026-11-12", source_154__sku: "lamp", source_154__product_name: "LED Desk Lamp",
      source_154__quantity: 0, source_154__net_sales: 0, source_154__currency: "CAD", metric_154__quantity: 0,
    }
    const columns = Object.keys(preview)
    const metrics = ["metric_153__quantity", "metric_154__quantity"]
    const dataset = { id: 1, file_name: "linked-products.parquet", source_type: "entity_matching", row_count: 2, column_count: columns.length }
    await page.route(`${base}/**`, route => {
      switch (new URL(route.request().url()).pathname) {
        case "/fixture.js": return route.fulfill({ contentType: "application/javascript", body: bundle.outputFiles[0].text })
        case "/datasets/1": return route.fulfill({ contentType: "text/html", body: '<!doctype html><main id="root"></main><script src="/fixture.js"></script>' })
        case "/api/organizations/workspaces": return route.fulfill({ json: [{ owner_user_id: "owner", role: "owner" }] })
        case "/api/datasets/": return route.fulfill({ json: [dataset] })
        case "/api/datasets/1/details": return route.fulfill({ json: {
          ...dataset, columns, preview: [preview, otherSource],
          selected_metric_columns: metrics, metrics: [{ column: metrics[0], total: 2, average: 2 }],
          metric_profile: { available_metric_columns: metrics, recommended_metric_columns: metrics, fields: [
            { column: "record_date", role: "time", status: "available" },
            { column: "canonical_name", role: "dimension", status: "available" },
            { column: "source_153__quantity", role: "technical", status: "excluded" },
            ...metrics.map(column => ({ column, role: "metric", status: "recommended" })),
          ] },
        } })
        default: return route.fulfill({ status: 404, json: { detail: "No fixture for this request" } })
      }
    })
    await page.goto(`${base}/datasets/1`)
    await page.getByRole("heading", { name: /linked-products/ }).waitFor()
    const table = page.getByRole("table", { name: "Preview rows for linked-products.parquet" })
    const headers = table.getByRole("columnheader")
    const overviewHeaders = ["Date", "Matched name", "Source", "Match status", "Quantity"]
    await table.getByRole("cell", { name: "Desk lamp", exact: true }).first().waitFor()
    assert.deepEqual(await headers.allTextContents(), overviewHeaders)
    assert.deepEqual(await table.getByRole("row", { name: /store\.csv/ }).getByRole("cell").allTextContents(),
      ["2026-11-12", "Desk lamp", "store.csv", "Linked", "2"])
    assert.deepEqual(await table.getByRole("row", { name: /online\.csv/ }).getByRole("cell").allTextContents(),
      ["2026-11-12", "Desk lamp", "online.csv", "Linked", "0"])
    assert.equal(await table.getByRole("checkbox").count(), 0)

    const search = page.getByRole("searchbox", { name: "Search dataset columns by name" })
    await search.fill("quantity")
    assert.deepEqual(await headers.allTextContents(), ["Quantity"])

    await page.getByRole("button", { name: "Source details", exact: true }).click()
    await page.getByText(/1 dimension\(s\), 1 time field\(s\), and 1 excluded field\(s\)/).waitFor()
    assert.deepEqual(await headers.allTextContents(), columns)
    assert.equal(await table.getByRole("checkbox", { name: "Use metric_153__quantity as a metric" }).isChecked(), true)
    await search.fill("net_sales")
    assert.deepEqual(await headers.allTextContents(), ["source_153__net_sales", "source_154__net_sales"])
    await table.getByRole("cell", { name: "29", exact: true }).waitFor()

    await page.getByRole("button", { name: "Overview", exact: true }).click()
    assert.deepEqual(await headers.allTextContents(), overviewHeaders)
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
})
