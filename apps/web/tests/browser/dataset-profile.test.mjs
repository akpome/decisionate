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

test("linked dataset shows each row's original name and quantity and retains the full source table", { timeout: 20_000 }, async () => {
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
      source_154__date: null, source_154__sku: null, "source_154__Item Name": null, source_154__customer_name: null,
      source_154__quantity: null, source_154__net_sales: null, source_154__currency: null, metric_154__quantity: null,
    }
    const otherSource = {
      ...preview,
      source_dataset_id: 154, source_dataset: "online.csv",
      source_153__date: null, source_153__sku: null, source_153__product_name: null,
      source_153__quantity: null, source_153__net_sales: null, source_153__currency: null, metric_153__quantity: null,
      source_154__date: "2026-11-12", source_154__sku: "lamp", "source_154__Item Name": "LED Desk Lamp", source_154__customer_name: "Unrelated name",
      source_154__quantity: 0, source_154__net_sales: 0, source_154__currency: "CAD", metric_154__quantity: 0,
    }
    const unnamed = { ...otherSource, source_row: "2", source_dataset: "unnamed.csv", "source_154__Item Name": " " }
    const columns = Object.keys(preview)
    const metrics = ["metric_153__quantity", "metric_154__quantity"]
    const dataset = {
      id: 1, file_name: "linked-products.parquet", source_type: "entity_matching",
      source_config: JSON.stringify({ entity_type: "product" }), row_count: 3, column_count: columns.length,
    }
    let compactDetails = null
    let compactSelection = null
    await page.route(`${base}/**`, route => {
      switch (new URL(route.request().url()).pathname) {
        case "/fixture.js": return route.fulfill({ contentType: "application/javascript", body: bundle.outputFiles[0].text })
        case "/datasets/1": return route.fulfill({ contentType: "text/html", body: '<!doctype html><main id="root"></main><script src="/fixture.js"></script>' })
        case "/api/organizations/workspaces": return route.fulfill({ json: [{ owner_user_id: "owner", role: "owner" }] })
        case "/api/datasets/": return route.fulfill({ json: [dataset] })
        case "/api/datasets/1/metric-selection": {
          compactSelection = route.request().postDataJSON().selected_metric_columns
          compactDetails.selected_metric_columns = compactSelection
          return route.fulfill({ json: { dataset_id: 1, file_name: dataset.file_name,
            numeric_columns: compactDetails.numeric_columns, selected_metric_columns: compactSelection,
            metric_profile: compactDetails.metric_profile } })
        }
        case "/api/datasets/1/details": return route.fulfill({ json: compactDetails ?? {
          ...dataset, columns, preview: [preview, otherSource, unnamed],
          entity_totals: { metrics: [{ name: "Total units", unit: "count", currency: null }], rows: [
            { canonical_key: "sku:lamp", name: "Desk lamp", values: [2] },
            { canonical_key: "sku:bowl", name: "Bowl", values: [null] },
          ], limited: false },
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
    const totals = page.getByRole("region", { name: "Combined totals by match" })
    await totals.getByRole("columnheader", { name: "Total units" }).waitFor()
    assert.equal(await totals.getByRole("row", { name: /Desk lamp/ }).getByRole("cell").textContent(), "2")
    await totals.getByRole("cell", { name: "Missing source data" }).waitFor()
    const table = page.getByRole("table", { name: "Preview rows for linked-products.parquet" })
    const headers = table.getByRole("columnheader")
    const overviewHeaders = ["Date", "Matched name", "Source", "Match status", "Quantity"]
    await table.getByText("Desk lamp", { exact: true }).first().waitFor()
    assert.deepEqual(await headers.allTextContents(), overviewHeaders)
    const storeRow = table.getByRole("row", { name: /store\.csv/ })
    const onlineRow = table.getByRole("row", { name: /online\.csv/ })
    const unnamedRow = table.getByRole("row", { name: /unnamed\.csv/ })
    await storeRow.getByText("Source name: Desk Lamp", { exact: true }).waitFor()
    await onlineRow.getByText("Source name: LED Desk Lamp", { exact: true }).waitFor()
    assert.equal(await unnamedRow.getByText("Source name:").count(), 0)
    assert.equal(await storeRow.getByRole("cell").last().textContent(), "2")
    assert.equal(await onlineRow.getByRole("cell").last().textContent(), "0")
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

    const compactRows = [
      { record_date: "2026-11-12", identity: "LAMP", source_dataset: "store.csv", match_status: "Linked", canonical_name: "lamp", "Net Sales": 29, Quantity: 2 },
      { record_date: "2026-11-12", identity: "lamp", source_dataset: "online.csv", match_status: "Linked", canonical_name: "lamp", "Net Sales": 0, Quantity: 0 },
    ]
    const compactColumns = Object.keys(compactRows[0])
    const combinedMetrics = ["Net Sales", "Quantity"]
    compactDetails = { ...dataset, column_count: compactColumns.length, row_count: 2,
      source_config: JSON.stringify({ entity_type: "product", entity_matching_definition: { start_date: "2026-11-01", end_date: "2026-11-30" } }),
      columns: compactColumns, preview: compactRows, selected_metric_columns: combinedMetrics,
      numeric_columns: combinedMetrics,
      metric_profile: { objective: "general_business", recommended_metric_columns: combinedMetrics,
        available_metric_columns: combinedMetrics, dimension_columns: ["identity", "source_dataset", "match_status"],
        time_columns: ["record_date"], fields: combinedMetrics.map(column => ({ column, role: "metric", status: "recommended" })) },
      metrics: [{ column: "Net Sales", total: 29 }, { column: "Quantity", total: 2 }],
      entity_totals: { metrics: [{ name: "Quantity", unit: "count", currency: null }],
        rows: [{ canonical_key: "sku:lamp", name: "lamp", values: [2] }], limited: false },
      entity_match_summary: {
        identity_count: 1, linked_row_count: 2, unlinked_row_count: 0, warnings: [],
        datasets: [{ id: 153, file_name: "store.csv" }, { id: 154, file_name: "online.csv" }],
        totals: [{ name: "Quantity", columns: { 153: "Quantity", 154: "Quantity" } }],
        summary: [{ canonical_key: "sku:lamp", name: "lamp", metrics: [
          { source_dataset_id: "153", source_column: "Quantity", label: "Quantity", value: 2, unit: "count", aggregation: "SUM" },
          { source_dataset_id: "154", source_column: "Quantity", label: "Quantity", value: 0, unit: "count", aggregation: "SUM" },
        ] }],
      },
    }
    await page.reload()
    await table.getByText("LAMP", { exact: true }).first().waitFor()
    assert.deepEqual(await headers.allTextContents(), ["Date", "Identity", "Source", "Match status", "Net Sales", "Quantity"])
    assert.deepEqual(await table.getByRole("row", { name: /store\.csv/ }).getByRole("cell").allTextContents(),
      ["2026-11-12", "LAMP", "store.csv", "Linked", "29", "2"])
    await page.getByRole("heading", { name: "Dataset metric", exact: true }).waitFor()
    assert.equal(await page.getByRole("link", { name: "Edit match", exact: true }).getAttribute("href"), "/datasets/entity-matching?from=1")
    await page.getByRole("heading", { name: "Metrics", exact: true }).waitFor()
    await page.getByRole("heading", { name: "Source", exact: true }).waitFor()
    await page.getByText("Matching dates", { exact: true }).waitFor()
    await page.getByText("2026-11-01 to 2026-11-30", { exact: true }).waitFor()
    const assertPreviewLast = async () => {
      const headings = await page.getByRole("heading", { level: 2 }).allTextContents()
      assert.ok(headings.indexOf("Metrics") >= 0)
      assert.ok(headings.indexOf("Dataset metric") >= 0)
      assert.ok(headings.indexOf("Source") >= 0)
      assert.equal(headings.at(-1), "Dataset Preview")
    }
    await assertPreviewLast()
    assert.equal(await table.getByRole("checkbox").count(), 2)
    const quantity = table.getByRole("checkbox", { name: "Use Quantity as a metric" })
    assert.equal(await quantity.isChecked(), true)
    await quantity.uncheck()
    await page.getByRole("button", { name: "Save column selection" }).click()
    await page.getByText("Metrics saved.", { exact: true }).waitFor()
    assert.deepEqual(compactSelection, ["Net Sales"])
    assert.equal(await quantity.isChecked(), false)
    assert.equal(await page.getByRole("button", { name: "Source details", exact: true }).count(), 0)
    assert.equal(await page.getByRole("region", { name: "Combined totals by match" }).count(), 0)
    await page.getByText("Match summary", { exact: true }).click()
    const combined = page.getByRole("region", { name: "Combined totals by match" })
    await combined.getByRole("cell", { name: "2", exact: true }).waitFor()
    const sourceSummary = page.getByRole("region", { name: "Entity summary by source" })
    assert.deepEqual(await sourceSummary.getByRole("columnheader").allTextContents(), ["Entity", "Source", "Quantity"])
    assert.deepEqual(await sourceSummary.getByRole("row", { name: /store\.csv/ }).getByRole("cell").allTextContents(), ["store.csv", "2"])
    assert.deepEqual(await sourceSummary.getByRole("row", { name: /online\.csv/ }).getByRole("cell").allTextContents(), ["online.csv", "0"])
    await page.getByRole("link", { name: "Compare product sales" }).waitFor()

    compactDetails = {
      ...dataset, source_type: "merged", file_name: "merged-products.parquet",
      source_config: JSON.stringify({ stored_file_format: "parquet", merge_missing_date_rows: 0 }),
      columns: ["date", "sku", "quantity", "source_dataset"], column_count: 4, row_count: 2,
      preview: [{ date: "2026-11-12", sku: "LAMP", quantity: 2, source_dataset: "store.csv" },
        { date: "2026-11-12", sku: "LAMP", quantity: 0, source_dataset: "online.csv" }],
      numeric_columns: ["quantity"], selected_metric_columns: ["quantity"],
      metrics: [{ column: "quantity", total: 2 }],
      metric_profile: { objective: "general_business", recommended_metric_columns: ["quantity"],
        available_metric_columns: ["quantity"], fields: [{ column: "quantity", role: "metric", status: "recommended" }] },
    }
    await page.reload()
    await page.getByRole("table", { name: "Preview rows for merged-products.parquet" }).waitFor()
    await assertPreviewLast()
    assert.equal(await page.getByRole("link", { name: "Edit merge", exact: true }).getAttribute("href"), "/datasets/merge?from=1")
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
})
