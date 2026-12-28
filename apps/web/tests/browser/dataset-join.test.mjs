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
  "next/navigation": `
    const router = { push: path => location.assign(path), replace: path => location.replace(path) }
    export const useRouter = () => router
    export const useParams = () => ({ id: location.pathname.split("/").at(-1) })
    export const usePathname = () => location.pathname
    export const useSearchParams = () => new URLSearchParams(location.search)`,
}

function bundleWorkspace(markup) {
  return build({
    bundle: true, write: false, platform: "browser", jsx: "automatic", tsconfig: web + "tsconfig.json",
    define: { "process.env": JSON.stringify({ NEXT_PUBLIC_API_URL: `${base}/api` }) },
    stdin: { resolveDir: web, loader: "tsx", contents: `
      import { createRoot } from "react-dom/client"
      import { DatasetJoinWorkspace } from "./features/datasets/components/dataset-join-workspace"
      import DatasetDetails from "./app/dashboard/datasets/[id]/page"
      createRoot(document.querySelector("#root")).render(/^\\/datasets\\/\\d+$/.test(location.pathname) ? <DatasetDetails /> : ${markup})
    ` },
    plugins: [{ name: "join-fixtures", setup(builder) {
      builder.onResolve({ filter: /.*/ }, args => args.path in fixtures ? { path: args.path, namespace: "fixture" } : null)
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ contents: fixtures[args.path], loader: "tsx", resolveDir: web }))
    } }],
  })
}

test("creating and editing joins opens dataset details and preserves the edited dataset ID", { timeout: 30_000 }, async () => {
  const bundle = await bundleWorkspace('<DatasetJoinWorkspace fromId={Number(new URLSearchParams(location.search).get("from")) || undefined} />')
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
    const joined = new Map([[3, original]])
    await page.route(`${base}/**`, route => {
      const request = route.request(), url = new URL(request.url())
      if (request.method() !== "GET") requests.push([request.method(), url.pathname, request.postDataJSON()])
      if (url.pathname === "/datasets/join" || /^\/datasets\/\d+$/.test(url.pathname)) return route.fulfill({ contentType: "text/html", body: '<!doctype html><main id="root"></main><script src="/fixture.js"></script>' })
      if (url.pathname === "/fixture.js") return route.fulfill({ contentType: "application/javascript", body: bundle.outputFiles[0].text })
      if (url.pathname === "/api/organizations/workspaces") return route.fulfill({ json: [{ owner_user_id: "owner", role: "owner" }] })
      if (url.pathname === "/api/datasets/") return route.fulfill({ json: [...sources, ...Array.from(joined.values(), item => item === original
        ? { ...item, original_file_name: item.file_name, file_name: "old-join-3.parquet" } : item)] })
      if (url.pathname === "/api/datasets/join/metadata") return route.fulfill({ json: { datasets: url.searchParams.getAll("dataset_ids").map(value => {
        const id = Number(value), metric = id === 1 ? "sales" : "spend"
        return { dataset_id: id, file_name: sources[id - 1].file_name, columns: ["date", metric, id === 1 ? "sku" : "item_code", "store_id"], numeric_columns: [metric],
          date_columns: ["date", "delivery"], date_periods: { date: "daily", delivery: "daily" }, default_date_column: "date",
          date_ranges: { date: { start: id === 1 ? "2019-01-01" : "2020-02-12", end: id === 1 ? "2026-03-31" : "2026-06-14" },
            delivery: { start: "2021-01-01", end: "2026-02-28" } }, date_range: { start: "2019-01-01", end: "2026-06-14" } }
      }) } })
      if (/^\/api\/datasets\/\d+\/dimensions$/.test(url.pathname)) return route.fulfill({ json: {
        columns: [{ column: "store" }], values: ["East", "West"], next_offset: null,
      } })
      if (url.pathname === "/api/datasets/join/save" || /^\/api\/datasets\/\d+\/join$/.test(url.pathname)) {
        const id = request.method() === "PUT" ? Number(url.pathname.split("/")[3]) : 4
        const definition = request.postDataJSON()
        definition.join_period = definition.aggregation === "auto" ? "daily" : definition.aggregation
        const dataset = { id, file_name: definition.dataset_name + ".parquet", source_type: "joined", row_count: 1, column_count: 3,
          source_config: JSON.stringify({ standalone_join: true, join_definition: definition }) }
        joined.set(id, dataset)
        return route.fulfill({ json: { derived_dataset_id: id, derived_dataset: dataset, dataset_ids: [1, 2],
          matched_period_count: 1, datasets: [{ label: "Store sales" }], rows: [{ period: "2026-01-01", "Store sales": 100 }] } })
      }
      if (/^\/api\/datasets\/\d+\/details$/.test(url.pathname)) {
        const id = Number(url.pathname.split("/")[3])
        return route.fulfill({ json: { ...joined.get(id), columns: ["period", "Store sales", "Ads spend"],
          preview: [{ period: "2026-01-01", "Store sales": 100, "Ads spend": 10 }],
          numeric_columns: ["Store sales", "Ads spend"], selected_metric_columns: ["Store sales", "Ads spend"],
          metrics: [{ column: "Store sales", total: 100 }, { column: "Ads spend", total: 10 }],
          metric_profile: { recommended_metric_columns: ["Store sales", "Ads spend"], available_metric_columns: ["Store sales", "Ads spend"],
            fields: [{ column: "period", role: "time", status: "available" }, { column: "Store sales", role: "metric", status: "recommended" }, { column: "Ads spend", role: "metric", status: "recommended" }] } } })
      }
      return route.fulfill({ status: 404, json: { detail: "No fixture for this request" } })
    })

    await page.goto(`${base}/datasets/join?from=3`)
    await page.getByRole("heading", { name: "Edit join", exact: true }).waitFor()
    assert.equal(await page.getByRole("link", { name: "Back to joined dataset" }).getAttribute("href"), "/datasets/3")
    const save = page.getByRole("button", { name: "Save changes", exact: true })
    const datasetName = page.getByLabel("Dataset name", { exact: true })
    assert.equal(await datasetName.inputValue(), "old-join")
    await page.getByRole("group", { name: "store.csv", exact: true }).getByRole("checkbox", { name: "sales", exact: true }).waitFor()
    const range = page.getByLabel("Date range", { exact: true })
    assert.equal(await range.inputValue(), "custom")
    assert.equal(await page.getByLabel("End date").inputValue(), "2026-03-31")
    assert.equal(await page.getByLabel("Join by").inputValue(), "monthly")
    await page.getByLabel("Join by").selectOption("daily")
    await page.getByText("Daily: one row for each year, month and day shared by all sources.").waitFor()
    await page.getByRole("button", { name: "Remove dataset: ads.csv" }).click()
    assert.ok(await save.isDisabled())
    assert.deepEqual(requests, [])
    await page.getByRole("combobox", { name: "Source datasets" }).click()
    const options = page.getByRole("listbox", { name: "Source datasets" })
    assert.equal(await options.getByRole("option", { name: "old-join.parquet" }).count(), 0)
    await options.getByRole("option", { name: "ads.csv", exact: true }).click()
    await page.getByRole("combobox", { name: "Source datasets" }).press("Escape")
    await page.getByLabel("Aggregate", { exact: true }).selectOption("avg")
    await datasetName.fill("Revised joined sales")
    await save.click()
    await page.waitForURL(`${base}/datasets/3`)
    await page.getByRole("heading", { name: "Revised joined sales.parquet", exact: true }).waitFor()
    await page.getByRole("columnheader", { name: "Store sales" }).waitFor()
    assert.deepEqual(requests, [["PUT", "/api/datasets/3/join", {
      selections, dataset_name: "Revised joined sales", aggregation: "daily", start_date: "2026-01-01", end_date: "2026-03-31", period_filter: "all", aggregation_type: "avg",
    }]])
    assert.equal(joined.size, 1)
    await page.getByRole("link", { name: "Edit join", exact: true }).click()
    await page.waitForURL(`${base}/datasets/join?from=3`)
    await page.getByRole("heading", { name: "Edit join", exact: true }).waitFor()
    assert.equal(await datasetName.inputValue(), "Revised joined sales")
    assert.equal(await page.getByLabel("Aggregate", { exact: true }).inputValue(), "avg")
    await page.goto(`${base}/datasets/join`)
    await page.getByRole("combobox", { name: "Source datasets" }).click()
    await options.getByRole("option", { name: "store.csv", exact: true }).click()
    await page.getByRole("combobox", { name: "Source datasets" }).click()
    await options.getByRole("option", { name: "ads.csv", exact: true }).click()
    await page.getByRole("combobox", { name: "Source datasets" }).press("Escape")
    await page.getByRole("group", { name: "store.csv", exact: true }).getByRole("checkbox", { name: "sales", exact: true }).waitFor()
    assert.equal(await datasetName.inputValue(), "joined-1-2")
    assert.equal(await page.getByLabel("Join by").inputValue(), "auto")
    assert.equal(await range.inputValue(), "all")
    assert.equal(await page.getByLabel("Start date").count(), 0)
    await page.getByText("Overlapping date range: 2020-02-12 to 2026-03-31").waitFor()
    const firstDate = page.getByRole("group", { name: "store.csv", exact: true }).getByLabel("Date column")
    await firstDate.selectOption("delivery")
    await page.getByText("Overlapping date range: 2021-01-01 to 2026-02-28").waitFor()
    await firstDate.selectOption("date")
    await range.selectOption("custom")
    const create = page.getByRole("button", { name: "Create joined dataset" })
    assert.ok(await create.isDisabled())
    await page.getByLabel("Start date").fill("2024-01-01")
    assert.ok(await create.isDisabled())
    await page.getByLabel("End date").fill("2024-01-31")
    assert.ok(await create.isEnabled())
    await range.selectOption("all")
    await page.getByText("Daily: one row for each year, month and day shared by all sources.").waitFor()
    await datasetName.fill("New sales join")
    await page.getByRole("button", { name: "Create joined dataset" }).click()
    await page.waitForURL(`${base}/datasets/4`)
    await page.getByRole("heading", { name: "New sales join.parquet", exact: true }).waitFor()
    assert.equal(joined.size, 2)
    assert.equal(requests[1][0], "POST")
    assert.equal(requests[1][1], "/api/datasets/join/save")
    assert.equal(requests[1][2].dataset_name, "New sales join")
    assert.equal(requests[1][2].aggregation, "auto")
    assert.equal(requests[1][2].start_date, undefined)
    assert.equal(requests[1][2].end_date, undefined)
    await page.getByRole("link", { name: "Edit join", exact: true }).click()
    await page.getByLabel("Match on", { exact: true }).selectOption("columns")
    await page.getByLabel("Records to keep").selectOption("left")
    await page.getByLabel("First dataset").selectOption("2")
    assert.equal(await page.getByLabel("Start date").count(), 0)
    assert.ok(await save.isDisabled())
    const store = page.getByRole("group", { name: "store.csv", exact: true })
    const ads = page.getByRole("group", { name: "ads.csv", exact: true })
    await store.getByLabel("Match column 1").selectOption("sku")
    await ads.getByLabel("Match column 1").selectOption("item_code")
    assert.equal(await store.getByRole("checkbox", { name: "sku" }).count(), 0)
    assert.ok(await save.isEnabled())
    await save.click()
    await page.waitForURL(`${base}/datasets/4`)
    assert.equal(requests[2][2].aggregation, "columns")
    assert.equal(requests[2][2].join_type, "left")
    assert.deepEqual(requests[2][2].selections.map(s => [s.dataset_id, s.key_columns, s.date_column]),
      [[2, ["item_code"], undefined], [1, ["sku"], undefined]])
    await page.getByRole("link", { name: "Edit join", exact: true }).click()
    await store.getByLabel("Match column 1").waitFor()
    assert.equal(await page.getByLabel("Match on", { exact: true }).inputValue(), "columns")
    assert.equal(await page.getByLabel("First dataset").inputValue(), "2")
    assert.equal(await store.getByLabel("Match column 1").inputValue(), "sku")
    await range.selectOption("custom")
    await page.getByLabel("Start date").fill("2025-02-01")
    await page.getByLabel("End date").fill("2025-02-28")
    await page.getByText("Filter each dataset by date before matching columns. The dates do not have to match.").waitFor()
    await save.click()
    await page.waitForURL(`${base}/datasets/4`)
    assert.equal(requests[3][2].aggregation, "columns")
    assert.equal(requests[3][2].start_date, "2025-02-01")
    assert.equal(requests[3][2].end_date, "2025-02-28")
    assert.deepEqual(requests[3][2].selections.map(item => item.date_column), ["date", "date"])
    await page.getByRole("link", { name: "Edit join", exact: true }).click()
    await store.getByLabel("Match column 1").waitFor()
    assert.equal(await range.inputValue(), "custom")
    assert.equal(await page.getByLabel("End date").inputValue(), "2025-02-28")
    await page.getByLabel("Match on", { exact: true }).selectOption("both")
    await page.getByLabel("Number of matching columns").selectOption("2")
    await page.getByLabel("Records to keep").selectOption("outer")
    assert.ok(await save.isDisabled())
    for (const source of [store, ads]) await source.getByLabel("Match column 2").selectOption("store_id")
    await page.getByLabel("Join by").selectOption("daily")
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await save.click()
    await page.waitForURL(`${base}/datasets/4`)
    assert.equal(requests[4][2].join_type, "outer")
    assert.equal(requests[4][2].aggregation, "daily")
    assert.equal(requests[4][2].start_date, undefined)
    assert.deepEqual(requests[4][2].selections.map(s => [s.key_columns, s.date_column]),
      [[["item_code", "store_id"], "date"], [["sku", "store_id"], "date"]])
    assert.equal(joined.get(3).file_name, "Revised joined sales.parquet")
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
})

test("merge opens the table, updates the same dataset when edited, and preserves the draft on focus", { timeout: 35_000 }, async () => {
  const bundle = await bundleWorkspace('<DatasetJoinWorkspace mode="merge" fromId={Number(new URLSearchParams(location.search).get("from")) || undefined} />')
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined })
  let accessGate, releaseAccess, role = "owner", metadataReads = 0, colorReads = 0
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    page.setDefaultTimeout(5_000)
    const requests = [], errors = [], saved = []
    page.on("pageerror", error => errors.push(error.message))
    const datasets = [
      { id: 1, file_name: "online.csv", columns: ["date", "sales", "product", "color"], dimension_columns: ["product", "color"], default_date_column: "date" },
      { id: 2, file_name: "store.csv", columns: ["day", "total", "item", "colour"], dimension_columns: ["item", "colour"], default_date_column: "day" },
    ]
    await page.route(`${base}/**`, async route => {
      const request = route.request(), url = new URL(request.url())
      if (url.pathname === "/datasets/merge" || /^\/datasets\/\d+$/.test(url.pathname)) return route.fulfill({ contentType: "text/html", body: '<!doctype html><main id="root"></main><script src="/fixture.js"></script>' })
      if (url.pathname === "/fixture.js") return route.fulfill({ contentType: "application/javascript", body: bundle.outputFiles[0].text })
      if (url.pathname === "/api/organizations/workspaces") {
        await accessGate
        return route.fulfill({ json: [{ owner_user_id: "owner", role }] })
      }
      if (url.pathname === "/api/datasets/") return route.fulfill({ json: [...datasets, ...saved] })
      if (url.pathname === "/api/datasets/join/metadata" && url.searchParams.get("include_dimensions") === "true") {
        metadataReads++
        return route.fulfill({ json: { datasets: datasets.map(item => ({ ...item, dataset_id: item.id })) } })
      }
      if (/^\/api\/datasets\/[12]\/dimensions$/.test(url.pathname)) {
        if (["color", "colour"].includes(url.searchParams.get("column"))) colorReads++
        const left = url.pathname.includes("/1/")
        const column = left ? "product" : "item"
        if (url.searchParams.get("column") !== column || url.searchParams.get("paired_dataset_id") !== (left ? "2" : "1") ||
            url.searchParams.get("paired_column") !== (left ? "item" : "product")) {
          return route.fulfill({ status: 422, json: { detail: "Expected both paired dimension columns" } })
        }
        const products = ["Tumbler", "Bottle", "Thermos", "Books", "Notebook"]
        const items = ["Glass cup", "Bottle", "Mug", "Books"]
        const own = left ? products : items, opposite = left ? items : products
        const query = url.searchParams.get("search")?.toLowerCase() ?? ""
        const matches = own.filter(value => !opposite.includes(value) && value.toLowerCase().includes(query))
        const offset = Number(url.searchParams.get("offset") || 0)
        return route.fulfill({ json: { columns: [{ column }], values: matches.slice(offset, offset + 2),
          next_offset: offset + 2 < matches.length ? offset + 2 : null } })
      }
      const edit = /^\/api\/datasets\/(\d+)\/merge$/.exec(url.pathname)
      if (url.pathname === "/api/datasets/merge" || edit) {
        const definition = request.postDataJSON()
        requests.push([request.method(), url.pathname, definition])
        if (requests.length === 1) return route.fulfill({ status: 422, json: { detail: "Please retry this merge." } })
        const id = edit ? Number(edit[1]) : saved.length + 3, sales = definition.columns[0].output_name
        const result = { id, file_name: `${definition.dataset_name || `merged-sales-${id}`}.parquet`, row_count: 2, column_count: 5, source_type: "merged",
          source_config: JSON.stringify({ merge_missing_date_rows: 1, merge_definition: {
            ...definition, columns: definition.columns.map(({ value_dictionary, ...pair }) => ({ ...pair, value_mappings: value_dictionary ?? [] })),
          } }),
          missing_date_rows: 1, columns: ["Sold on", sales, "product", "color", "source_dataset"],
          preview: ["online.csv", "store.csv"].map((source_dataset, index) => ({
            "Sold on": "2026-12-01", [sales]: 300,
            product: definition.columns[1].value_dictionary?.[0]?.output_value ?? (index ? "Glass cup" : "Tumbler"),
            color: "Green", source_dataset,
          })),
        }
        if (edit) saved[saved.findIndex(dataset => dataset.id === id)] = result
        else saved.push(result)
        return route.fulfill({ json: result })
      }
      const details = /^\/api\/datasets\/(\d+)\/details$/.exec(url.pathname)
      if (details) return route.fulfill({ json: saved.find(dataset => dataset.id === Number(details[1])) })
      return route.fulfill({ status: 404, json: { detail: "No fixture for this request" } })
    })
    await page.goto(`${base}/datasets/merge`)
    assert.equal(await page.getByRole("link", { name: "Back to Datasets" }).getAttribute("href"), "/datasets")
    async function select(scope, label, option) {
      await scope.getByRole("combobox", { name: label, exact: true }).click()
      await scope.getByRole("option", { name: option, exact: true }).click()
    }
    await select(page, "First dataset", "online.csv")
    await select(page, "Second dataset", "store.csv")
    const datasetName = page.getByLabel("Dataset name", { exact: true })
    assert.equal(await datasetName.inputValue(), "online + store")
    await page.getByRole("group", { name: "store.csv", exact: true }).getByLabel("Numeric date order").selectOption("day_first")
    await page.getByLabel("Combined date column name").fill("Sold on")
    const create = page.getByRole("button", { name: "Create merged dataset" })
    assert.ok(await create.isDisabled())
    const first = page.getByRole("group", { name: "Pair 1", exact: true })
    await select(first, "First dataset column", "sales")
    await select(first, "Second dataset column", "total")
    await first.getByLabel("Combined column name").fill("source_dataset")
    assert.ok(await create.isDisabled())
    await first.getByLabel("Combined column name").fill("Net sales")
    assert.equal(await first.getByText("Value mapping", { exact: true }).count(), 0)
    await page.getByRole("button", { name: "Add column pair" }).click()
    const second = page.getByRole("group", { name: "Pair 2", exact: true })
    await select(second, "First dataset column", "product")
    await select(second, "Second dataset column", "item")
    const leftValues = second.getByRole("group", { name: "First dataset value", exact: true })
    const rightValues = second.getByRole("group", { name: "Second dataset value", exact: true })
    assert.ok(await second.getByRole("radio", { name: "Keep original values" }).isChecked())
    assert.equal(await leftValues.count(), 0)
    await second.getByRole("radio", { name: "Map values" }).check()
    await leftValues.getByRole("radio", { name: "Tumbler" }).waitFor()
    await rightValues.getByRole("radio", { name: "Glass cup" }).waitFor()
    for (const list of [leftValues, rightValues]) {
      assert.equal(await list.getByRole("radio", { name: /Bottle|Books/ }).count(), 0)
    }
    await leftValues.getByRole("button", { name: "Load more values" }).click()
    await leftValues.getByRole("radio", { name: "Notebook" }).waitFor()
    assert.equal(await leftValues.getByRole("radio").count(), 3)
    await leftValues.getByRole("radio", { name: "Thermos" }).check()
    assert.equal(await leftValues.getByRole("radio").first().isChecked(), false)
    const search = rightValues.getByRole("searchbox", { name: "Search unique values" })
    await search.fill("Bottle")
    await rightValues.getByText("No matching values.").waitFor()
    await search.fill("glass")
    await rightValues.getByRole("radio", { name: "Mug" }).waitFor({ state: "hidden" })
    await leftValues.getByRole("radio", { name: "Tumbler" }).check()
    assert.ok(await second.getByRole("button", { name: "Add mapping" }).isDisabled())
    assert.ok(await create.isDisabled(), "An unfinished mapping must not be silently skipped")
    await rightValues.getByRole("radio", { name: "Glass cup" }).check()
    const shared = second.getByLabel("Mapped value name (optional)", { exact: true })
    assert.equal(await shared.inputValue(), "Tumbler_Glass cup")
    await leftValues.getByRole("radio", { name: "Thermos" }).check()
    assert.equal(await shared.inputValue(), "Thermos_Glass cup")
    await leftValues.getByRole("radio", { name: "Tumbler" }).check()
    await shared.fill("Cup")

    const focus = () => page.evaluate(() => window.dispatchEvent(new Event("focus")))
    const accessRead = request => new URL(request.url()).pathname === "/api/organizations/workspaces"
    const readsBeforeFocus = metadataReads
    accessGate = new Promise(resolve => { releaseAccess = resolve })
    await Promise.all([page.waitForRequest(accessRead), focus()])
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.equal(await shared.inputValue(), "Cup")
    assert.ok(await leftValues.getByRole("radio", { name: "Tumbler" }).isChecked())
    assert.ok(await rightValues.getByRole("radio", { name: "Glass cup" }).isChecked())
    await Promise.all([page.waitForResponse(response => accessRead(response.request())), releaseAccess()])
    assert.equal(await page.getByLabel("Combined date column name").inputValue(), "Sold on")
    assert.equal(await shared.inputValue(), "Cup")
    assert.equal(metadataReads, readsBeforeFocus)

    await second.getByRole("button", { name: "Add mapping" }).click()
    const row = second.getByRole("row").filter({ hasText: "Tumbler" })
    assert.deepEqual(await row.getByRole("cell").allTextContents(), ["Tumbler", "Glass cup", "Cup", ""])
    await leftValues.getByRole("radio", { name: "Tumbler" }).check()
    await rightValues.getByRole("radio", { name: "Glass cup" }).check()
    assert.equal(await shared.inputValue(), "Cup", "Reselecting a saved pair shows its saved label")
    await second.getByRole("radio", { name: "Keep original values" }).check()
    await leftValues.waitFor({ state: "detached" })
    await page.getByRole("button", { name: "Add column pair" }).click()
    const third = page.getByRole("group", { name: "Pair 3", exact: true })
    await select(third, "First dataset column", "color")
    await select(third, "Second dataset column", "colour")
    assert.ok(await third.getByRole("radio", { name: "Keep original values" }).isChecked())
    assert.equal(await third.getByRole("group", { name: "First dataset value", exact: true }).count(), 0)

    await create.click()
    await page.getByText("Please retry this merge.").waitFor()
    assert.equal(await first.getByLabel("Combined column name").inputValue(), "Net sales")
    const expected = {
      left: { dataset_id: 1, date_column: "date", date_order: "month_first" },
      right: { dataset_id: 2, date_column: "day", date_order: "day_first" },
      date_name: "Sold on", dataset_name: "online + store",
      columns: [
        { left_column: "sales", right_column: "total", output_name: "Net sales" },
        { left_column: "product", right_column: "item" },
        { left_column: "color", right_column: "colour" },
      ],
    }
    assert.deepEqual(requests, [["POST", "/api/datasets/merge", expected]])

    await second.getByRole("radio", { name: "Map values" }).check()
    await row.waitFor()
    const mergeRange = page.getByLabel("Date range", { exact: true })
    assert.equal(await mergeRange.inputValue(), "all")
    await mergeRange.selectOption("custom")
    assert.equal(await create.isDisabled(), true)
    await page.getByLabel("Start date", { exact: true }).fill("2025-01-01")
    await page.getByLabel("End date", { exact: true }).fill("2025-01-31")
    await shared.fill("Custom cup")
    await create.click()
    await page.waitForURL(`${base}/datasets/3`)
    await page.getByRole("heading", { name: "online + store.parquet", exact: true }).waitFor()
    await page.getByRole("cell", { name: "Custom cup", exact: true }).last().waitFor()
    assert.equal(await page.getByRole("cell", { name: "Custom cup", exact: true }).count(), 2)
    await page.getByText("1 row kept without a date.").waitFor()
    assert.deepEqual(requests[1], ["POST", "/api/datasets/merge", {
      ...expected, start_date: "2025-01-01", end_date: "2025-01-31",
      columns: [expected.columns[0], {
        ...expected.columns[1], value_dictionary: [{ left_value: "Tumbler", right_value: "Glass cup", output_value: "Custom cup" }],
      }, expected.columns[2]],
    }])
    await page.getByRole("link", { name: "Edit merge" }).click()
    await page.waitForURL(`${base}/datasets/merge?from=3`)
    await page.getByRole("heading", { name: "Edit merge" }).waitFor()
    await row.waitFor()
    assert.equal(await page.getByRole("link", { name: "Back to merged dataset" }).getAttribute("href"), "/datasets/3")
    assert.equal(await mergeRange.inputValue(), "custom")
    assert.equal(await page.getByLabel("End date", { exact: true }).inputValue(), "2025-01-31")
    await mergeRange.selectOption("all")
    assert.equal(await page.getByLabel("Start date", { exact: true }).count(), 0)
    assert.equal(await page.getByLabel("Combined date column name").inputValue(), "Sold on")
    assert.equal(await page.getByRole("group", { name: "store.csv", exact: true }).getByLabel("Date column").inputValue(), "day")
    assert.equal(await page.getByRole("group", { name: "store.csv", exact: true }).getByLabel("Numeric date order").inputValue(), "day_first")
    assert.equal(await first.getByLabel("Combined column name").inputValue(), "Net sales")
    assert.equal(await datasetName.inputValue(), "online + store")
    assert.ok(await third.getByRole("radio", { name: "Keep original values" }).isChecked())
    await leftValues.getByRole("radio", { name: "Tumbler" }).check()
    await rightValues.getByRole("radio", { name: "Glass cup" }).check()
    assert.equal(await shared.inputValue(), "Custom cup")
    await shared.fill("")
    await datasetName.fill("Store and online sales revised")
    await first.getByLabel("Combined column name").fill("Revenue")
    await page.getByRole("button", { name: "Save changes" }).click()
    await page.waitForURL(`${base}/datasets/3`)
    await page.getByRole("heading", { name: "Store and online sales revised.parquet", exact: true }).waitFor()
    await page.getByRole("columnheader", { name: "Revenue" }).waitFor()
    assert.equal(await page.getByRole("cell", { name: "Tumbler_Glass cup", exact: true }).count(), 2)
    assert.deepEqual(requests[2], ["PUT", "/api/datasets/3/merge", {
      ...expected, dataset_name: "Store and online sales revised",
      columns: [{ ...expected.columns[0], output_name: "Revenue" }, {
        ...expected.columns[1], value_dictionary: [{ left_value: "Tumbler", right_value: "Glass cup", output_value: "Tumbler_Glass cup" }],
      }, expected.columns[2]],
    }])
    assert.equal(saved.length, 1)
    assert.equal(colorReads, 0)
    // Older one-sided dictionaries must not be silently dropped into an editable draft.
    const legacy = JSON.parse(saved[0].source_config)
    legacy.merge_definition.columns[1].value_dictionary = [{ side: "left", source_value: "Tumbler", output_value: "Cup" }]
    delete legacy.merge_definition.columns[1].value_mappings
    saved[0].source_config = JSON.stringify(legacy)
    await page.goto(`${base}/datasets/merge?from=3`)
    await page.getByText("The original merge settings or sources are unavailable.", { exact: false }).waitFor()
    assert.equal(await page.getByRole("link", { name: "Start a new merge" }).getAttribute("href"), "/datasets/merge")
    assert.equal(await page.getByRole("button", { name: /Save changes|Create merged dataset/ }).count(), 0)
    role = "member"
    await page.goto(`${base}/datasets/merge?from=3`)
    await page.getByText("This shared workspace is read-only.", { exact: false }).waitFor()
    assert.equal(await page.getByRole("button", { name: "Save changes" }).count(), 0)
    assert.deepEqual(errors, [])
  } finally {
    releaseAccess?.()
    await browser.close()
  }
})
