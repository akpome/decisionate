import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"
import { chromium } from "playwright-core"

const web = fileURLToPath(new URL("../../", import.meta.url))

async function sourceBundle(workspace = false) {
  const stubs = {
    "next/link": "export default function Link(props) { return <a {...props} /> }",
    "@/features/reports/analysis-tools": "export const AnalysisTools = () => null",
    "@/app/use-decisionate-language": "export const useDecisionateText = () => ({ t: value => value })",
    "@/lib/api": `
      export class ApiError extends Error {}
      export const getDatasets = async () => fetch("/linked-fixture-data").then(response => response.json())
      export const getDatasetDimensions = async () => ({ columns: [], values: [], next_offset: null })
      export const getDatasetJoinMetadata = async () => ({ datasets: [] })
      export async function correlationRequest(user, path, init) {
        if (path.startsWith("/performance-analyses")) {
          const response = await fetch(path, init)
          if (!response.ok) throw Object.assign(new ApiError("Request failed"), { status: response.status })
          return response.json()
        }
        const id = Number(new URL(path, "https://decisionate.test").searchParams.get("dataset_id"))
        return {
          datasets: (id ? [id] : [1, 2, 3, 4]).map(dataset_id => ({
            dataset_id, dataset_label: "Dataset " + dataset_id, date_columns: ["date"],
            metrics: [{ metric_key: "amount", label: "Amount", unit: "currency", aggregation: "sum",
              currency: dataset_id === 3 ? "EUR" : dataset_id === 4 ? "GBP" : "CAD" }],
          })), next_offset: null,
        }
      }`,
  }
  const result = await build({
    bundle: true, write: false, platform: "browser", jsx: "automatic", tsconfig: web + "tsconfig.json",
    stdin: { resolveDir: web, loader: "tsx", contents: workspace ? `
      import { createRoot } from "react-dom/client";
      import { PerformanceWorkspace } from "./features/performance/performance-workspace";
      const kind = { returns: "return", profitability: "profit", "cash-flow": "cashflow", "product-sales": "product_sales", retention: "retention" }[location.pathname.split("/").at(-1)];
      createRoot(document.querySelector("#root")).render(<PerformanceWorkspace kind={kind} userId="owner" canSave canManage canDecide />);
    ` : `
      import { useState } from "react";
      import { createRoot } from "react-dom/client";
      import { SeparateDatasetSetup } from "./features/performance/performance-setup";
      import { GrowthSetup } from "./features/performance/growth-setup";
      import { newPerformance } from "./features/performance/types";
      const kind = new URLSearchParams(location.search).get("kind");
      function App() {
        const [value, setValue] = useState(() => {
          const base = newPerformance(kind);
          const first = { dataset_id: 1, date_column: "date" };
          const second = { dataset_id: 2, date_column: "date" };
          if (base.kind === "cashflow") return { ...base, source: first, outgoing_source: second, incoming_metric: "amount", outgoing_metric: "amount" };
          return { ...base, items: [{ name: "Business", revenue: { ...first, metric_key: "amount", records: "daily" },
            costs: [{ ...second, metric_key: "amount", records: "daily" }] }] };
        });
        return <>
          {value.kind === "cashflow"
            ? <GrowthSetup definition={value} onChange={setValue} context={{ userId: "owner" }} />
            : <SeparateDatasetSetup definition={value} onChange={setValue} context={{ userId: "owner" }} />}
          <script id="selection" type="application/json">{JSON.stringify(value)}</script>
        </>;
      }
      createRoot(document.querySelector("#root")).render(<App />);
    ` },
    plugins: [{ name: "source-fixtures", setup(builder) {
      builder.onResolve({ filter: /.*/ }, args => stubs[args.path] ? { path: args.path, namespace: "fixture" } : null)
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ contents: stubs[args.path], loader: "tsx", resolveDir: web }))
    } }],
  })
  return result.outputFiles[0].text
}

test("each side can add and remove independently selected datasets in all three tools", { timeout: 45_000 }, async () => {
  const bundle = await sourceBundle()
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(5_000)
    const errors = []
    page.on("pageerror", error => errors.push(error.message))
    await page.route("https://decisionate.test/**", route =>
      new URL(route.request().url()).pathname === "/fixture.js"
        ? route.fulfill({ contentType: "application/javascript", body: bundle })
        : route.fulfill({ contentType: "text/html", body: '<!doctype html><main id="root"></main><script src="/fixture.js"></script>' }))
    const selection = () => page.locator("#selection").evaluate(node => JSON.parse(node.textContent))
    for (const [kind, labels] of [["return", ["Revenue", "Spending"]], ["profit", ["Revenue", "Cost"]], ["cashflow", ["Money in", "Money out"]]]) {
      await page.goto(`https://decisionate.test/?kind=${kind}`)
      for (const [index, label] of labels.entries()) {
        await page.getByRole("button", { name: `Add ${label.toLowerCase()} source`, exact: true }).click()
        await page.getByRole("combobox", { name: `${label} dataset 2`, exact: true }).click()
        await page.getByRole("option", { name: `Dataset ${index + 3}`, exact: true }).click()
        await page.getByRole("combobox", { name: `${label} column 2`, exact: true }).selectOption("amount")
      }
      let value = await selection()
      const primary = kind === "cashflow" ? value.additional_incoming[0] : value.items[0].additional_revenue[0]
      const secondary = kind === "cashflow" ? value.additional_outgoing[0] : value.items[0].costs[1]
      assert.deepEqual([primary.dataset_id, secondary.dataset_id], [3, 4])
      assert.deepEqual([primary.date_column, secondary.date_column], ["date", "date"])
      if (kind === "cashflow") assert.equal(secondary.records, "transactions")
      await page.getByRole("button", { name: `Remove ${labels[0].toLowerCase()} source 2`, exact: true }).click()
      value = await selection()
      assert.equal(kind === "cashflow" ? value.additional_incoming.length : value.items[0].additional_revenue.length, 0)
      assert.equal(kind === "cashflow" ? value.additional_outgoing[0].dataset_id : value.items[0].costs[1].dataset_id, 4)
    }
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
})

test("return view controls whether the setup pools sources or separates channels", { timeout: 30_000 }, async () => {
  const bundle = await sourceBundle(true)
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined })
  try {
    const base = "https://decisionate.test"
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, timezoneId: "America/Halifax", locale: "en-US" })
    page.setDefaultTimeout(5000)
    await page.route(base + "/**", route => {
      const path = new URL(route.request().url()).pathname
      if (path === "/fixture.js") return route.fulfill({ contentType: "application/javascript", body: bundle })
      if (path === "/performance-analyses") return route.fulfill({ json: { analyses: [], next_offset: null } })
      return route.fulfill({ contentType: "text/html", body: '<meta name="viewport" content="width=device-width, initial-scale=1"><main id="root"></main><script src="/fixture.js"></script>' })
    })
    await page.goto(base + "/business-analysis/returns")
    const mode = title => page.getByText(title, { exact: true })
    await mode("Combined return").waitFor()
    assert.ok(await page.getByRole("radio", { name: "Combined return" }).isChecked())
    assert.equal(await page.getByLabel("Show separate results for").count(), 0)
    await page.getByRole("combobox", { name: "Where are your revenue and spending figures stored?" }).selectOption("separate")
    assert.equal(await page.getByRole("button", { name: "Add channel" }).count(), 0)
    await page.getByRole("button", { name: "Add spending source" }).click()
    assert.equal(await page.getByRole("combobox", { name: "Spending dataset 2" }).count(), 1)
    await mode("Return by channel").click()
    assert.ok(await page.getByRole("radio", { name: "Return by channel" }).isChecked())
    const credited = page.getByRole("checkbox", { name: "Each sale is credited to one channel using the same tracking method." })
    assert.equal(await credited.isChecked(), false)
    assert.equal(await page.getByRole("button", { name: "Add spending source" }).count(), 0)
    await credited.check()
    await page.getByRole("button", { name: "Add business-wide revenue total" }).click()
    await page.getByRole("combobox", { name: "Business-wide revenue dataset", exact: true }).click()
    await page.getByRole("option", { name: "Dataset 3", exact: true }).click()
    await page.getByRole("combobox", { name: "Business-wide revenue column", exact: true }).selectOption("amount")
    assert.ok(await page.getByText(/The business-wide total includes every selected channel/).isVisible())
    await credited.uncheck()
    assert.equal(await page.getByRole("combobox", { name: "Business-wide revenue dataset" }).count(), 0)
    await credited.check()
    assert.equal(await page.getByRole("button", { name: "Add spending source" }).count(), 0)
    await page.getByRole("button", { name: "Remove spending source 2" }).click()
    await page.getByRole("button", { name: "Add channel" }).click()
    assert.equal(await page.getByLabel("Channel name", { exact: true }).count(), 2)
    await mode("Combined return").click()
    assert.equal(await credited.count(), 0)
    assert.equal(await page.getByRole("button", { name: "Add business-wide revenue total" }).count(), 0)
    assert.equal(await page.getByRole("button", { name: "Add channel" }).count(), 0)
    assert.equal(await page.getByRole("combobox", { name: "Spending dataset", exact: true }).count(), 1)
    const currency = page.getByLabel("Currency", { exact: true })
    assert.equal(await currency.inputValue(), "CAD")
    async function selectSource(label, id) {
      await page.getByRole("combobox", { name: label + " dataset", exact: true }).click()
      await page.getByRole("option", { name: "Dataset " + id, exact: true }).click()
      await page.getByRole("combobox", { name: label + " column", exact: true }).selectOption("amount")
    }
    await selectSource("Revenue", 3)
    assert.equal(await currency.inputValue(), "EUR")
    assert.ok(await currency.isDisabled())
    await selectSource("Spending", 4)
    await page.getByText(/different currencies \(EUR, GBP\)/).waitFor()
    assert.equal(await currency.locator("option:checked").textContent(), "Mixed currencies")
    assert.ok(await page.getByRole("button", { name: "Show results" }).isDisabled())
    await selectSource("Revenue", 4)
    assert.equal(await currency.inputValue(), "GBP")
    assert.equal(await page.getByText(/different currencies/).count(), 0)
  } finally {
    await browser.close()
  }
})

test("editing and resuming a saved preview updates the original comparison", { timeout: 45_000 }, async () => {
  const bundle = await sourceBundle(true)
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(8_000)
    const errors = [], chartWarnings = []
    page.on("pageerror", error => errors.push(error.message))
    page.on("console", message => {
      if (message.text().includes("of chart should be greater than 0")) chartWarnings.push(message.text())
    })
    const base = "https://decisionate.test", api = "/performance-analyses"
    const previews = new Map(), saves = [], decisionRequests = []
    const submissions = new Map()
    let cashSubmissions = 0, cashStatusFailures = 1
    let saved
    await page.route(`${base}/**`, async route => {
      const request = route.request(), url = new URL(request.url()), path = url.pathname
      if (path === "/fixture.js") return route.fulfill({ contentType: "application/javascript", body: bundle })
      if (!path.startsWith(api)) return route.fulfill({ contentType: "text/html", body: '<!doctype html><main id="root"></main><script src="/fixture.js"></script>' })
      if (path === api) return route.fulfill({ json: { analyses: [saved], next_offset: null } })
      if (path === `${api}/${saved.analysis_id}`) return route.fulfill({ json: saved })
      if (path === `${api}/${saved.analysis_id}/decision`) {
        decisionRequests.push(request.postDataJSON())
        saved.decision_id = 42
        return route.fulfill({ json: { decision_id: 42 } })
      }
      if (path === `${api}/jobs`) {
        const key = request.headers()["idempotency-key"], definition = request.postDataJSON()
        if (definition.kind === "cashflow") cashSubmissions++
        if (submissions.has(key)) return route.fulfill({ json: { job_id: submissions.get(key) } })
        const job_id = `preview-${previews.size}`
        submissions.set(key, job_id)
        const rows = definition.kind === "cashflow" ? [{ ...saved.rows[0], baseline_incoming: 2600, baseline_outgoing: 2500,
          baseline: 2100, incoming: 3120, outgoing: 3000, balance: 2120 }] : saved.rows
        previews.set(job_id, { ...saved, analysis_id: undefined, decision_id: undefined, definition, rows,
          name: "Generated preview name", headline: "Updated preview" })
        if (definition.kind === "cashflow" && cashSubmissions === 1) return route.abort()
        return route.fulfill({ json: { job_id } })
      }
      const [, jobId, target] = path.match(/\/jobs\/([^/]+)\/save(?:\/([^/]+))?$/) || []
      if (jobId) {
        saves.push([request.method(), target])
        if (request.method() !== "PUT" || target !== saved.analysis_id) return route.fulfill({ status: 409, json: {} })
        saved = { ...saved, definition: previews.get(jobId).definition, rows: previews.get(jobId).rows, headline: "Updated saved results" }
        return route.fulfill({ json: saved })
      }
      const job_id = path.split("/").at(-1)
      if (previews.get(job_id)?.definition.kind === "cashflow" && cashStatusFailures > 0) {
        cashStatusFailures--
        return route.fulfill({ status: 503, json: {} })
      }
      return route.fulfill({ json: { job_id, status: "succeeded", phase: "completed", result: previews.get(job_id) } })
    })
    const first = { dataset_id: 1, date_column: "date" }, second = { dataset_id: 2, date_column: "date" }
    const dateRange = { start: "2026-01-01", end: "2026-01-31" }
    for (const [kind, slug] of [["return", "returns"], ["profit", "profitability"], ["cashflow", "cash-flow"]]) {
      const isCash = kind === "cashflow", savedId = `saved-${kind}`, name = `Existing ${kind} name`
      const common = { kind, currency: "CAD", amounts_confirmed: true }
      const definition = isCash ? { ...common, source: first, outgoing_source: second, incoming_metric: "amount", outgoing_metric: "amount",
        start_date: dateRange.start, weeks: 4, opening_balance: 100, reserve: 0, income_change_percent: 0, cost_change_percent: 0, collection_delay_days: 0 }
        : { ...common, date_range: dateRange, items: [{ name: "Business", revenue: { ...first, metric_key: "amount", records: "daily" },
          costs: [{ ...second, metric_key: "amount", records: "daily" }] }], group_column: null, revenue_basis: "assigned_sales" }
      saved = { analysis_id: savedId, name, created_at: "2026-02-01", generated_at: "2026-02-01", definition, headline: "Original saved results",
        source_labels: { 1: "Online sales", 2: "Store costs" },
        next_action: "", limitations: [], rows: [{ name: "Business", ready: true, issues: [], return_per_dollar: null, money_left: null, revenue: null, costs: null }],
        ...(isCash ? { period: dateRange, highlights: [], columns: [],
          chart: { label: "Closing cash", format: "money", points: [
            { name: "2026-12-03", value: 2120, baseline: 2100 }, { name: "2026-12-10", value: 8480, baseline: 7400 },
          ] },
          rows: [{ name: "2026-12-03", ready: true, issues: [], baseline: 2100, incoming: 3120, outgoing: 3000, balance: 2120 }] } : {}) }
      const jobId = `preview-${previews.size}`
      await page.goto(`${base}/business-analysis/${slug}?comparison=${savedId}`)
      const resultsTable = page.getByRole("table", { name })
      if (isCash) {
        await resultsTable.getByText("Not saved", { exact: true }).last().waitFor()
        assert.equal(await resultsTable.getByText("Not saved", { exact: true }).count(), 2)
        assert.equal(await resultsTable.getByRole("cell", { name: "CA$2,100.00", exact: true }).count(), 1)
        const selector = "figure[aria-label='Closing cash by week'] .recharts-wrapper > svg.recharts-surface"
        const chart = page.locator(selector)
        await chart.waitFor()
        const width = Number(await chart.getAttribute("width"))
        assert.ok(width > 400)
        assert.equal(await chart.getAttribute("height"), "288")
        await page.setViewportSize({ width: 390, height: 844 })
        await page.waitForFunction(selector => {
          const width = Number(document.querySelector(selector)?.getAttribute("width"))
          return width > 0 && width <= 390
        }, selector)
      }
      await page.getByRole("button", { name: "Create decision", exact: true }).click()
      const form = page.getByRole("form", { name: "Decision action" })
      const outcome = form.getByLabel("Outcome metric")
      assert.match(await outcome.innerText(), /Online sales: amount/)
      assert.match(await outcome.innerText(), /Store costs: amount/)
      if (isCash) {
        await outcome.selectOption({ label: "Actual net cash flow" })
        const confirm = form.getByRole("checkbox")
        assert.equal(await confirm.getAttribute("required"), "")
        await confirm.check()
      }
      assert.match(await outcome.inputValue(), /^0:__decisionate_financial_outcome_0$/)
      await form.getByLabel("What will you change?").fill("Change the current business setup")
      await form.getByLabel("What result do you want?").fill("Improve the recorded financial result")
      await form.getByLabel("Planned start", { exact: true }).fill("2026-02-01")
      await form.getByLabel("Review on").fill("2026-02-08")
      await form.getByRole("button", { name: "Create decision" }).click()
      await page.getByRole("link", { name: "Open decision" }).waitFor()
      assert.equal(decisionRequests.at(-1).outcome_metric_key, "__decisionate_financial_outcome_0")
      assert.equal(decisionRequests.at(-1).cash_actual_confirmed, isCash)
      await page.getByRole("button", { name: "Edit report" }).click().catch(async cause => {
        throw new Error(`${kind} did not open: ${errors.join("; ")} ${await page.locator("body").innerText()}`, { cause })
      })
      const selection = page.getByRole("combobox", { name: "Saved reports" })
      const assertSelected = async () => assert.match(await selection.inputValue(), new RegExp(name))
      await assertSelected()
      await page.getByLabel(isCash ? "Cash available at the start" : "To", { exact: true }).fill(isCash ? "2000" : "2026-02-02")
      await page.getByRole("checkbox").last().check()
      await page.getByRole("button", { name: isCash ? "Preview cash plan" : "Show results" }).click()
      await page.getByRole("button", { name: "Save changes" }).waitFor()
      await assertSelected()
      assert.match(page.url(), new RegExp(`comparison=${savedId}&job=${jobId}$`))
      if (isCash) cashStatusFailures = 3
      await page.reload()
      if (isCash) {
        await page.getByRole("button", { name: "Resume preview" }).click()
        assert.match(page.url(), new RegExp(`comparison=${savedId}&job=${jobId}$`))
      }
      await page.getByRole("button", { name: "Save changes" }).click()
      await page.getByRole("heading", { name: "Updated saved results" }).waitFor()
      assert.deepEqual(saves.at(-1), ["PUT", savedId])
      assert.ok(page.url().endsWith(`?comparison=${savedId}`))
      assert.equal(await page.getByRole("link", { name: "Open decision" }).getAttribute("href"), "/decisions/42")
      assert.equal(isCash ? saved.definition.opening_balance : saved.definition.date_range.end, isCash ? 2000 : "2026-02-02")
      if (isCash) {
        for (const group of ["Original schedule", "With adjustments"]) {
          assert.equal(await resultsTable.getByRole("columnheader", { name: group, exact: true }).getAttribute("colspan"), "3")
        }
        assert.deepEqual((await resultsTable.locator("tbody tr").first().getByRole("cell").allTextContents()).slice(0, 6),
          ["CA$2,600.00", "CA$2,500.00", "CA$2,100.00", "CA$3,120.00", "CA$3,000.00", "CA$2,120.00"])
        assert.equal(await page.getByText("Starting cash for both:", { exact: false }).innerText(), "Starting cash for both: CA$2,000.00")
      }
      await page.getByRole("button", { name: "New report" }).click()
      assert.equal(new URL(page.url()).search, "")
    }
    assert.equal(cashSubmissions, 2)
    assert.equal(previews.size, 3)
    assert.deepEqual(chartWarnings, [])
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
})

test("linked product ranking and repeat-purchase paths reuse a saved match on mobile", { timeout: 30_000 }, async () => {
  const bundle = await sourceBundle(true)
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined })
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    page.setDefaultTimeout(6_000)
    const base = "https://decisionate.test", api = "/performance-analyses", errors = []
    page.on("pageerror", error => errors.push(error.message))
    const blank = { name: "Sales comparison", generated_at: "2026-01-10", headline: "Desk lamp ranks first", next_action: "",
      period: { start: "2026-01-01", end: "2026-01-03" }, highlights: [], columns: [], limitations: [], rows: [{ name: "Desk lamp", ready: true, issues: [] }] }
    let preview, saved
    await page.route(`${base}/**`, route => {
      const path = new URL(route.request().url()).pathname
      if (path === "/fixture.js") return route.fulfill({ contentType: "application/javascript", body: bundle })
      if (path === "/linked-fixture-data") return route.fulfill({ json: [
        { id: 1, file_name: "Store" }, { id: 2, file_name: "Website" },
        ...["product", "customer"].map((entity_type, index) => ({ id: 3 + index, file_name: `Linked ${entity_type}s`, source_type: "entity_matching",
          source_config: JSON.stringify({ entity_type, entity_history: { date_columns: { 1: "date", 2: "date" },
            fields: [{ column: "source_1__order_id" }, { column: "source_2__purchase_id" }],
            metric_totals: [{ name: "Units sold", unit: "count", currency: null }] } }) })),
      ] })
      if (path === api) return route.fulfill({ json: { analyses: [], next_offset: null } })
      if (path === `${api}/linked-products/3/coverage`) return route.fulfill({ json: {
        sources: [
          { id: "1", name: "Store", start: "2025-01-01", end: "2025-02-01", invalid_dates: 0 },
          { id: "2", name: "Website", start: "2025-01-02", end: "2025-02-02", invalid_dates: 0 },
        ], suggested_range: { start: "2025-01-02", end: "2025-02-01" },
      } })
      if (path === `${api}/jobs`) {
        const definition = route.request().postDataJSON()
        preview = { ...blank, definition, period: definition.date_range, ...(definition.kind === "product_sales" ? { product_sales: { metric_name: "Units sold", currency: null, ranked_count: 1, grain: "day", warnings: [],
          sources: [{ id: "1", name: "Store" }, { id: "2", name: "Website" }],
          totals: { combined: 8, source_values: { 1: 5, 2: 3 } },
          products: [{ id: "lamp", name: "Desk lamp", total: 8, source_values: { 1: 5, 2: 3 },
            trend: [{ date: "2025-01-02", value: 5, source_values: { 1: 5 } }, { date: "2025-01-03", value: null, source_values: {} }, { date: "2025-01-04", value: 3, source_values: { 2: 3 } }],
            records: [{ source: "Store", date: "2025-01-02", row: "17", value: 5 }] }],
        } } : { status: "needs_data", headline: "It is too early to judge repeat purchases.", rows: [{ name: "Website", ready: false, waiting: 2, rate: null, issues: [] }], retention_paths: [{ first: "Website", next: "Store", count: 1 }] }) }
        return route.fulfill({ json: { job_id: "linked-preview" } })
      }
      if (path === `${api}/jobs/linked-preview`) return route.fulfill({ json: { job_id: "linked-preview", status: "succeeded", result: preview } })
      if (path === `${api}/jobs/linked-preview/save`) {
        saved = { ...preview, name: route.request().postDataJSON().name, analysis_id: "linked-saved" }
        return route.fulfill({ json: saved })
      }
      if (path === `${api}/linked-saved`) return route.fulfill({ json: saved })
      return route.fulfill({ contentType: "text/html", body: '<!doctype html><main id="root"></main><script src="/fixture.js"></script>' })
    })
    await page.goto(`${base}/business-analysis/product-sales?linked_dataset=3`)
    await page.getByLabel("Rank products by").selectOption("Units sold")
    await page.getByText("Suggested comparison: 2025-01-02 to 2025-02-01", { exact: true }).waitFor()
    assert.equal(await page.getByLabel("From", { exact: true }).inputValue(), "2025-01-02")
    assert.equal(await page.getByLabel("To", { exact: true }).inputValue(), "2025-02-01")
    await page.getByLabel("From", { exact: true }).fill("2026-01-01")
    await page.getByLabel("To", { exact: true }).fill("2026-01-03")
    await page.getByRole("checkbox", { name: /same sales measure/ }).check()
    assert.equal(await page.getByRole("button", { name: "Show results" }).isDisabled(), true)
    await page.getByText("Store has no records in these dates.", { exact: false }).waitFor()
    await page.getByRole("button", { name: "Use available dates" }).click()
    await page.getByLabel("To", { exact: true }).fill("2025-01-31")
    await page.getByRole("checkbox", { name: /same sales measure/ }).check()
    await page.getByRole("button", { name: "Show results" }).click()
    const ranking = page.getByRole("region", { name: "Product ranking table" })
    const totals = ranking.getByRole("row", { name: /^Total 8 5 3$/ })
    await totals.waitFor()
    await page.getByRole("button", { name: "Desk lamp" }).click()
    const drilldown = page.getByRole("region", { name: "Sales details for Desk lamp" })
    await drilldown.getByRole("cell", { name: "17", exact: true }).waitFor()
    const chart = drilldown.locator("svg.recharts-surface").first()
    await chart.waitFor()
    const width = Number(await chart.getAttribute("width"))
    assert.ok(width > 0 && width <= 390)
    await drilldown.getByLabel("Trend source").selectOption("2")
    await drilldown.getByText("2025-01-04: 3", { exact: true }).waitFor()
    await page.getByLabel("Report name", { exact: true }).fill("Store and website product sales")
    await page.getByRole("button", { name: "Save report" }).click()
    await page.getByText("Saved", { exact: true }).waitFor()
    await page.reload()
    await page.getByRole("button", { name: "Desk lamp" }).waitFor()
    assert.equal(saved.name, "Store and website product sales")
    assert.equal(saved.definition.source.dataset_id, 3)
    assert.deepEqual(saved.definition.date_range, { start: "2025-01-02", end: "2025-01-31" })
    // Even a truncated saved ranking has the full totals when the API
    // recorded them. Legacy snapshots cannot reconstruct unseen products.
    saved.product_sales.ranked_count = 3
    saved.product_sales.totals = { combined: 11, source_values: { 1: 8, 2: 3 } }
    await page.reload()
    await ranking.getByRole("row", { name: /^Subtotal \(shown products\) 8 5 3$/ }).waitFor()
    await ranking.getByRole("row", { name: /^Total \(all ranked products\) 11 8 3$/ }).waitFor()
    delete saved.product_sales.totals
    await page.reload()
    await ranking.getByRole("row", { name: /^Subtotal \(shown products\) 8 5 3$/ }).waitFor()
    assert.equal(await ranking.getByRole("row", { name: /Total \(all ranked products\)/ }).count(), 0)
    await page.getByRole("button", { name: "Edit report" }).click()
    await page.waitForFunction(() => document.querySelector('select:has(option[value="Units sold"])')?.value === "Units sold")
    assert.equal(await page.getByLabel("Rank products by").inputValue(), "Units sold")
    await page.getByRole("button", { name: "Use available dates" }).waitFor()
    assert.equal(await page.getByLabel("To", { exact: true }).inputValue(), "2025-01-31")
    await page.goto(`${base}/business-analysis/product-sales`)
    await page.getByRole("combobox", { name: "Linked products", exact: true }).fill("Linked products")
    await page.getByRole("option", { name: "Linked products", exact: true }).click()
    await page.getByText("Suggested comparison: 2025-01-02 to 2025-02-01", { exact: true }).waitFor()
    assert.equal(await page.getByLabel("Rank products by").inputValue(), "Units sold")
    assert.equal(await page.getByLabel("From", { exact: true }).inputValue(), "2025-01-02")
    await page.goto(`${base}/business-analysis/retention?linked_dataset=4`)
    await page.getByLabel("Purchase ID in Store").selectOption("source_1__order_id")
    await page.getByLabel("Purchase ID in Website").selectOption("source_2__purchase_id")
    await page.getByLabel("First recorded purchases from").fill("2026-01-01")
    await page.getByLabel("History through").fill("2026-04-01")
    await page.getByRole("checkbox", { name: /completed purchases/ }).check()
    await page.getByRole("button", { name: "Show results" }).click()
    const paths = page.getByRole("region", { name: "Where customers bought again" })
    await paths.getByRole("cell", { name: "Website" }).waitFor()
    assert.deepEqual(preview.definition.linked_order_columns, { 1: "source_1__order_id", 2: "source_2__purchase_id" })
    await page.getByLabel("Report name", { exact: true }).fill("Customer retention")
    assert.equal(await page.getByRole("button", { name: "Create decision" }).count(), 0)
    await page.getByRole("button", { name: "Save report", exact: true }).click()
    await page.getByText("Saved", { exact: true }).waitFor()
    assert.equal(saved.name, "Customer retention")
    assert.equal(saved.definition.kind, "retention")
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})
