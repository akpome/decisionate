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
  "next/navigation": `export const useSearchParams = () => new URLSearchParams(location.search)
    export const useRouter = () => ({ replace: path => history.replaceState(null, "", path), push: path => history.pushState(null, "", path) })`,
}

test("save exact matches directly, reopen the dataset setup and review only uncertain matches", { timeout: 20_000 }, async () => {
  const bundle = await build({
    bundle: true, write: false, platform: "browser", jsx: "automatic", tsconfig: web + "tsconfig.json",
    define: { "process.env": JSON.stringify({ NEXT_PUBLIC_API_URL: `${base}/api` }) },
    stdin: { resolveDir: web, loader: "tsx", contents: `
      import { createRoot } from "react-dom/client";
      import EntityMatchingPage from "./app/dashboard/datasets/entity-matching/page";
      createRoot(document.querySelector("#root")).render(<EntityMatchingPage />);
    ` },
    plugins: [{ name: "matching-fixtures", setup(builder) {
      builder.onResolve({ filter: /.*/ }, args => args.path in fixtures ? { path: args.path, namespace: "fixture" } : null)
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ contents: fixtures[args.path], loader: "tsx", resolveDir: web }))
    } }],
  })
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined })
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    page.setDefaultTimeout(5_000)
    const errors = [], previews = [], saves = []
    let needsReview = false
    page.on("pageerror", error => errors.push(error.message))
    const datasets = ["store.csv", "warehouse.csv", "online.csv", "retail.csv"].map((file_name, index) => ({
      id: index + 1, file_name, source_type: "csv", row_count: 3, column_count: 5,
    }))
    await page.route(`${base}/**`, route => {
      const url = new URL(route.request().url())
      switch (url.pathname) {
        case "/fixture.js": return route.fulfill({ contentType: "application/javascript", body: bundle.outputFiles[0].text })
        case "/datasets/entity-matching": return route.fulfill({ contentType: "text/html", body: '<!doctype html><main id="root"></main><script src="/fixture.js"></script>' })
        case "/api/organizations/workspaces": return route.fulfill({ json: [{ owner_user_id: "owner", role: "owner" }] })
        case "/api/datasets/": return route.fulfill({ json: datasets })
        case "/api/datasets/entity-matching/metadata": return route.fulfill({ json: { datasets: url.searchParams.getAll("dataset_ids").map(id => {
          const { file_name } = datasets[Number(id) - 1]
          const metric = id === "3" ? "units_sold" : "quantity"
          return { dataset_id: Number(id), file_name, columns: ["date", "sku", "product_name", metric, "net_sales"], default_key_columns: ["sku", "product_name"],
            metric_columns: [metric, "net_sales"], default_metric_columns: [metric, "net_sales"], date_columns: ["date"], default_date_column: "date",
            date_ranges: { date: id === "3" ? { start: "2025-01-02", end: "2025-02-02" } : { start: "2025-01-01", end: "2025-02-01" } } }
        }) } })
        case "/api/datasets/entity-matching/preview":
          previews.push(route.request().postDataJSON())
          return route.fulfill({ json: { output_format: "linked_history", metric_totals_validated: true, datasets: [],
            candidate_row_count: 6, matched_group_count: 2, matched_row_count: 6, unmatched_row_count: 0, review_groups: [] } })
        case "/api/datasets/entity-matching/run":
        case "/api/datasets/5/entity-matching": {
          const definition = route.request().postDataJSON()
          saves.push(definition)
          const editing = url.pathname === "/api/datasets/5/entity-matching"
          assert.equal(route.request().method(), editing ? "PUT" : "POST")
          if (needsReview && !definition.reviewed_match_keys?.includes("weak")) {
            return route.fulfill({ json: { review_required: true, review_group_count: 1,
              review_groups: [{ canonical_key: "weak", review_key: "weak", display_name: "Lamp", confidence: 0.75, match_count: 2,
                sources: [{ dataset_id: 1, file_name: "store.csv", row: 1, keys: ["custom:lamp"] },
                  { dataset_id: 3, file_name: "online.csv", row: 1, keys: ["custom:lamp"] }] }] } })
          }
          const file_name = definition.dataset_name + ".parquet"
          const savedDataset = { id: 5, file_name, source_type: "entity_matching", row_count: 6, column_count: 6,
            source_config: JSON.stringify({ entity_type: definition.entity_type, entity_history: {}, entity_matching_definition: definition }) }
          if (editing) datasets[4] = savedDataset
          else datasets.push(savedDataset)
          return route.fulfill({ json: { canonical_entity_count: 2, source_row_count: 6, unified_dataset_row_count: 6,
            unified_dataset_id: 5, unified_dataset_name: file_name, matched_row_count: 6, unmatched_row_count: 0,
            entities: [], summary: [{ canonical_key: "sku:lamp", name: "Lamp", metrics: [
              { label: "store.csv (#1) / quantity", value: 2, unit: "count", aggregation: "SUM" },
              { label: "store net sales", source_dataset_id: "1", source_column: "net_sales", value: 50, unit: "currency", currency: "CAD", aggregation: "SUM" },
              { label: "online units sold", source_dataset_id: "3", source_column: "units_sold", value: 3, unit: "count", aggregation: "SUM" },
              { label: "online net sales", source_dataset_id: "3", source_column: "net_sales", value: 75, unit: "currency", currency: "CAD", aggregation: "SUM" },
            ] }],
            entity_totals: {
              metrics: [{ name: "Units sold", unit: "count", currency: null }, { name: "Net sales", unit: "currency", currency: "CAD" }],
              rows: [{ canonical_key: "sku:lamp", name: "Lamp", values: [5, 125] }], limited: false,
            },
          } })
        }
        default: return route.fulfill({ status: 404, json: { detail: "No fixture for this request" } })
      }
    })

    await page.goto(`${base}/datasets/entity-matching?for=product_sales`)
    await page.getByRole("button", { name: "Remove dataset: warehouse.csv" }).click()
    const picker = page.getByRole("combobox", { name: "Datasets", exact: true })
    await picker.fill("online")
    assert.deepEqual(await page.getByRole("option", { name: /\.csv$/ }).allTextContents(), ["online.csv"])
    await picker.press("ArrowDown")
    await picker.press("Enter")
    await page.getByRole("button", { name: "Remove dataset: online.csv" }).waitFor()
    assert.equal(await picker.inputValue(), "")
    const datasetName = page.getByRole("textbox", { name: "Dataset name", exact: true })
    assert.equal(await datasetName.inputValue(), "linked-products-1-3")
    await datasetName.fill("Store and online products")

    await page.getByRole("heading", { name: "Combine totals", exact: true }).waitFor()
    const storeIdentity = page.getByRole("combobox", { name: "store.csv identity column", exact: true })
    assert.equal(await storeIdentity.inputValue(), "")
    await storeIdentity.selectOption("product_name")
    await storeIdentity.selectOption("sku")
    await page.getByRole("combobox", { name: "online.csv identity column", exact: true }).selectOption("sku")
    const range = page.getByLabel("Date range", { exact: true })
    assert.equal(await range.inputValue(), "all")
    await range.selectOption("custom")
    const startDate = page.getByLabel("Start date", { exact: true })
    const endDate = page.getByLabel("End date", { exact: true })
    assert.equal(await startDate.inputValue(), "")
    assert.equal(await endDate.inputValue(), "")
    await page.getByRole("button", { name: "Use shared dates", exact: true }).click()
    assert.equal(await startDate.inputValue(), "2025-01-02")
    assert.equal(await endDate.inputValue(), "2025-02-01")
    const total = index => page.getByRole("group", { name: `Combined total ${index}`, exact: true })
    await total(1).getByRole("textbox", { name: "Total name" }).fill("Units sold")
    assert.equal(await total(2).count(), 0)
    await total(1).getByRole("combobox", { name: "store.csv", exact: true }).selectOption("quantity")
    await total(1).getByRole("combobox", { name: "online.csv", exact: true }).selectOption("units_sold")
    const addTotal = page.getByRole("button", { name: "Add another total" })
    const addBounds = await addTotal.boundingBox()
    const totalBounds = await total(1).boundingBox()
    assert.ok(addBounds.y >= totalBounds.y + totalBounds.height)
    await addTotal.click()
    await total(2).getByRole("textbox", { name: "Total name" }).fill("Net sales")
    await total(2).getByRole("combobox", { name: "store.csv", exact: true }).selectOption("net_sales")
    await total(2).getByRole("combobox", { name: "online.csv", exact: true }).selectOption("net_sales")
    await page.getByRole("checkbox", { name: /These columns measure the same thing/ }).check()
    await startDate.fill("2026-01-01")
    await endDate.fill("2026-01-02")
    assert.equal(await page.getByRole("button", { name: "Create matched dataset", exact: true }).isDisabled(), true)
    await page.getByText("Choose dates containing records from every selected dataset.", { exact: true }).waitFor()
    await page.getByRole("button", { name: "Use shared dates", exact: true }).click()
    await page.getByRole("checkbox", { name: /These columns measure the same thing/ }).check()
    assert.equal(await page.getByRole("button", { name: "Preview matches" }).count(), 0)
    await page.getByRole("button", { name: "Create matched dataset" }).click()
    await page.waitForURL(`${base}/datasets/5`)
    assert.deepEqual(saves.map(({ dataset_ids, metric_columns, metric_totals }) => ({ dataset_ids, metric_columns, metric_totals })), [{
      dataset_ids: [1, 3], metric_columns: { 1: ["quantity", "net_sales"], 3: ["units_sold", "net_sales"] },
      metric_totals: [{ name: "Units sold", columns: { 1: "quantity", 3: "units_sold" } },
        { name: "Net sales", columns: { 1: "net_sales", 3: "net_sales" } }],
    }])
    assert.equal(await page.getByText("Additional metrics", { exact: true }).count(), 0)
    assert.equal(await page.getByRole("checkbox", { name: "Include entity summary by source" }).count(), 0)
    assert.equal(previews.length, 0)
    assert.equal(saves.length, 1)
    assert.deepEqual(saves[0].key_columns, { 1: ["sku"], 3: ["sku"] })
    assert.equal(saves[0].include_summary, true)
    assert.equal(saves[0].dataset_name, "Store and online products")
    assert.equal(saves[0].start_date, "2025-01-02")
    assert.equal(saves[0].end_date, "2025-02-01")

    await page.goto(`${base}/datasets/entity-matching?from=5`)
    await page.getByRole("heading", { name: "Edit match", exact: true }).waitFor()
    await page.getByRole("button", { name: "Remove dataset: online.csv" }).waitFor()
    assert.equal(await datasetName.inputValue(), "Store and online products")
    assert.equal(await startDate.inputValue(), "2025-01-02")
    assert.equal(await endDate.inputValue(), "2025-02-01")
    assert.equal(await storeIdentity.inputValue(), "sku")
    assert.equal(await total(1).getByRole("textbox", { name: "Total name" }).inputValue(), "Units sold")
    assert.equal(await total(1).getByRole("combobox", { name: "online.csv", exact: true }).inputValue(), "units_sold")
    assert.equal(await total(2).getByRole("combobox", { name: "store.csv", exact: true }).inputValue(), "net_sales")
    await datasetName.fill("Revised product analysis")
    await endDate.fill("2025-01-31")
    await page.getByRole("checkbox", { name: /These columns measure the same thing/ }).check()
    assert.equal(await page.getByRole("button", { name: "Create matched dataset", exact: true }).count(), 0)
    await page.getByRole("button", { name: "Save changes", exact: true }).click()
    await page.waitForURL(`${base}/datasets/5`)
    assert.equal(saves.length, 2)
    assert.equal(saves[1].dataset_name, "Revised product analysis")
    assert.equal(saves[1].end_date, "2025-01-31")
    assert.deepEqual(saves[1].metric_totals, saves[0].metric_totals)
    assert.deepEqual(saves[1].key_columns, saves[0].key_columns)
    assert.equal(datasets.length, 5)

    // The original compact format stored shared total names rather than
    // the source columns. Recover the actual pairs from its metric list.
    datasets[4].source_config = JSON.stringify({
      entity_type: "product", derived_from_dataset_ids: [1, 3],
      key_columns: saves[0].key_columns, date_columns: saves[0].date_columns,
      metric_columns: saves[0].metric_columns,
      entity_history: { version: 2, metric_totals: [
        { name: "Units sold", columns: { 1: "Units sold", 3: "Units sold" } },
        { name: "Net sales", columns: { 1: "Net sales", 3: "Net sales" } },
      ] },
    })
    await page.goto(`${base}/datasets/entity-matching?from=5`)
    await page.getByText("Review the recovered column selections before saving this match.").waitFor()
    assert.equal(await total(1).getByRole("combobox", { name: "online.csv", exact: true }).inputValue(), "units_sold")
    assert.equal(await total(2).getByRole("combobox", { name: "store.csv", exact: true }).inputValue(), "net_sales")
    assert.equal(await datasetName.inputValue(), "Revised product analysis")
    assert.equal(await range.inputValue(), "all")
    assert.equal(await startDate.count(), 0)
    needsReview = true
    await page.getByRole("checkbox", { name: /These columns measure the same thing/ }).check()
    await page.getByRole("button", { name: "Save changes", exact: true }).click()
    await page.getByRole("heading", { name: "Matches needing confirmation" }).waitFor()
    assert.equal(page.url(), `${base}/datasets/entity-matching?from=5`)
    const uncertain = page.getByRole("checkbox", { name: /Confirm same product: Lamp/ })
    assert.equal(await uncertain.isChecked(), false)
    await uncertain.check()
    await page.getByRole("button", { name: "Save changes", exact: true }).click()
    await page.waitForURL(`${base}/datasets/5`)
    assert.equal(saves.length, 4)
    assert.deepEqual(saves[3].reviewed_match_keys, ["weak"])
    assert.deepEqual(saves[3].approved_match_keys, ["weak"])
    assert.equal(previews.length, 0)
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
})
