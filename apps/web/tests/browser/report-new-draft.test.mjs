import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"
import { chromium } from "playwright-core"

const web = fileURLToPath(new URL("../../", import.meta.url))
const base = "https://decisionate.test"
const modules = {
  "next/link": "export default function Link(props) { return <a {...props} /> }",
  "next/dynamic": "export default function dynamic() { return () => null }",
  "next/navigation": "const router = {}; export const useRouter = () => router",
  "@/features/relationships/correlation-widgets": "export const CorrelationInsights = () => null",
}

test("New report starts a separate draft in both report tabs and leaves saved reports intact", { timeout: 40_000 }, async () => {
  const bundle = await build({
    bundle: true, write: false, platform: "browser", jsx: "automatic", tsconfig: web + "tsconfig.json",
    define: { "process.env": JSON.stringify({ NEXT_PUBLIC_API_URL: `${base}/api` }) },
    stdin: { resolveDir: web, loader: "tsx", contents: `
      import { createRoot } from "react-dom/client";
      import { ReportWorkspace } from "./features/reports/report-workspace";
      createRoot(document.querySelector("#root")).render(<ReportWorkspace userId="owner" canManage canSave
        initialScope={location.pathname.endsWith("/dataset") ? "single" : "multi"} />);
    ` },
    plugins: [{ name: "report-fixtures", setup(builder) {
      builder.onResolve({ filter: /.*/ }, args => args.path in modules ? { path: args.path, namespace: "fixture" } : null)
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ contents: modules[args.path], loader: "tsx", resolveDir: web }))
    } }],
  })
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined })
  try {
    for (const scope of ["multi", "single"]) {
      const page = await browser.newPage()
      page.setDefaultTimeout(5_000)
      const errors = [], mutations = []
      page.on("pageerror", error => errors.push(error.message))
      const path = `/business-analysis${scope === "single" ? "/dataset" : ""}`
      const api = "/api/api/v2/business-reports"
      const window = { start: "2026-01-01", end: "2026-11-29" }
      const datasets = ["Orders", "Ad spend"].map((label, index) => ({
        dataset_id: index + 1, dataset_label: `${label}.csv`, connector: "csv", date_columns: ["date", "alternate_date"],
        availability: { date: window, alternate_date: window },
        metrics: [{ dataset_id: index + 1, metric_key: "value", label, unit: "count", aggregation: "sum" }],
      }))
      const old = {
        scope, name: "Saved autumn analysis", business_question: "How did orders change?", grain: "weekly",
        include_relationships: false, include_anomalies: false, seasonal_business: true, date_range: window,
        metrics: datasets.slice(0, scope === "multi" ? 2 : 1).map(item => ({
          dataset_id: item.dataset_id, metric_key: "value", date_column: "alternate_date", aggregation: "sum",
        })),
        dimension_filters: [{ dataset_id: 1, column: "branch", values: ["North"] }],
      }
      function report(definition, identity) {
        return { definition, ...identity, name: definition.name, business_question: definition.business_question,
          status: "ready", generated_at: "2026-12-04T15:00:00Z", grain: definition.grain,
          window, previous_window: window, history_window: window, dataset_count: definition.metrics.length,
          metrics: [], decisions: [], findings: [], included_findings: [], observations: [], contrasts: [], warnings: [], recommendations: [], limitations: [] }
      }
      let submitted, documents = 0
      await page.route(`${base}/**`, route => {
        const request = route.request(), url = new URL(request.url())
        if (request.method() !== "GET") mutations.push({ method: request.method(), path: url.pathname })
        if (url.pathname === path) {
          documents++
          return route.fulfill({ contentType: "text/html", body: '<!doctype html><main id="root"></main><script src="/fixture.js"></script>' })
        }
        if (url.pathname === "/fixture.js") return route.fulfill({ contentType: "application/javascript", body: bundle.outputFiles[0].text })
        if (url.pathname === "/api/organizations/me") return route.fulfill({ json: null })
        if (url.pathname === "/api/organizations/workspaces") return route.fulfill({ json: [] })
        if (/^\/api\/datasets\/\d+\/dimensions$/.test(url.pathname)) return route.fulfill({ json: {
          columns: [{ column: "branch" }], values: ["North", "South"], next_offset: null,
        } })
        if (url.pathname === api) return route.fulfill({ json: [{ report_id: "old", name: old.name, created_at: "2026-12-04" }] })
        if (url.pathname === `${api}/old`) return route.fulfill({ json: report(old, { report_id: "old" }) })
        if (url.pathname === `${api}/old/share`) return route.fulfill({ json: { share_enabled: true } })
        if (url.pathname === `${api}/catalog`) return route.fulfill({ json: {
          datasets: datasets.filter(item => !url.searchParams.has("dataset_id") || item.dataset_id === Number(url.searchParams.get("dataset_id"))), next_offset: null,
        } })
        if (url.pathname === `${api}/jobs` && request.method() === "POST") {
          submitted = request.postDataJSON()
          return route.fulfill({ json: { job_id: "fresh-job", kind: "report", status: "queued" } })
        }
        if (url.pathname === `${api}/jobs/fresh-job`) return route.fulfill({ json: {
          job_id: "fresh-job", kind: "report", status: "succeeded", result: report(submitted, { analysis_job_id: "fresh-job" }),
        } })
        return route.fulfill({ status: 404, json: { detail: "No fixture for this request" } })
      })

      await page.goto(`${base}${path}?report=old`)
      const newReport = page.getByRole("button", { name: "New report", exact: true })
      const name = page.getByLabel("Report name", { exact: true })
      const question = page.getByLabel("Business question (optional)")
      const history = page.getByLabel("Saved reports", { exact: true })
      const preview = page.getByRole("button", { name: "Preview analysis", exact: true })
      await page.getByRole("heading", { name: old.name, exact: true }).waitFor()
      await newReport.click()
      await name.waitFor()
      const firstName = await name.inputValue()
      assert.match(firstName, /^Report \([\da-f-]{36}\)$/)
      assert.equal(await question.inputValue(), "")
      assert.equal(await page.getByLabel("Start", { exact: true }).inputValue(), "")
      assert.equal(await page.getByLabel("End", { exact: true }).inputValue(), "")
      assert.equal(await page.getByLabel("Group results by").inputValue(), "daily")
      assert.ok(await page.getByRole("checkbox", { name: "Detect unusual changes" }).isChecked())
      assert.ok(!(await page.getByRole("checkbox", { name: "Business has seasonal activity" }).isChecked()))
      assert.equal(await history.inputValue(), "")
      assert.equal(await history.getByRole("option", { name: /Saved autumn analysis/ }).count(), 1)
      assert.ok(await preview.isDisabled())
      assert.deepEqual([...new URL(page.url()).searchParams.keys()], ["draft"])
      assert.equal(documents, 1)

      if (scope === "single") {
        const dataset = page.getByRole("combobox", { name: "Dataset", exact: true })
        assert.equal(await dataset.inputValue(), "")
        await dataset.click()
        await page.getByRole("option", { name: /Orders\.csv/ }).click()
      } else {
        assert.equal(await page.getByRole("button", { name: /Remove dataset:/ }).count(), 0)
        assert.ok(await page.getByRole("checkbox", { name: "Enable correlation analysis" }).isChecked())
        for (const dataset of datasets) {
          await page.getByRole("button", { name: "Add dataset", exact: true }).click()
          await page.getByRole("dialog").getByRole("button", { name: dataset.dataset_label }).click()
        }
        await page.getByRole("checkbox", { name: /^Ad spend/ }).check()
      }
      assert.equal(await page.getByLabel("Date column", { exact: true }).first().inputValue(), "date")
      assert.equal(await page.getByLabel("Dimension column").first().inputValue(), "")
      await page.getByRole("checkbox", { name: /^Orders/ }).check()
      await preview.click()
      const result = page.getByRole("heading", { name: firstName, exact: true })
      await result.waitFor()
      assert.equal(submitted.scope, scope)
      assert.deepEqual(submitted.dimension_filters, [])
      assert.ok(submitted.metrics.every(metric => metric.date_column === "date"))
      assert.equal(new URL(page.url()).searchParams.get("job"), "fresh-job")

      page.once("dialog", dialog => dialog.dismiss())
      await newReport.click()
      assert.ok(await result.isVisible())
      page.once("dialog", dialog => dialog.accept())
      await newReport.click()
      await name.waitFor()
      const secondName = await name.inputValue()
      assert.notEqual(secondName, firstName)
      assert.deepEqual([...new URL(page.url()).searchParams.keys()], ["draft"])
      await page.reload()
      assert.equal(await name.inputValue(), secondName)
      await history.selectOption("old")
      await page.getByRole("heading", { name: old.name, exact: true }).waitFor()
      assert.deepEqual(mutations, [{ method: "POST", path: `${api}/jobs` }])
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally {
    await browser.close()
  }
})
