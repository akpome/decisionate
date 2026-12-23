import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"
import { chromium } from "playwright-core"

const web = fileURLToPath(new URL("../../", import.meta.url))
const base = "https://decisionate.test"
const modules = {
  "next/link": "export default function Link(props) { return <a {...props} /> }",
  "next/dynamic": `import { lazy, Suspense } from "react";
    export default function dynamic(load) {
      if (!/OutcomeForecast|MetricTrends/.test(load.toString())) return () => null;
      const Component = lazy(async () => ({ default: await load() }));
      return props => <Suspense fallback={null}><Component {...props} /></Suspense>;
    }`,
  "next/navigation": "const router = {}; export const useRouter = () => router",
  "@/features/relationships/correlation-widgets": "export const CorrelationInsights = () => null",
}

function bundleReportWorkspace() {
  return build({
    bundle: true, write: false, platform: "browser", jsx: "automatic", tsconfig: web + "tsconfig.json",
    define: { "process.env": JSON.stringify({ NEXT_PUBLIC_API_URL: `${base}/api` }) },
    stdin: { resolveDir: web, loader: "tsx", contents: `
      import { createRoot } from "react-dom/client";
      import { ReportWorkspace } from "./features/reports/report-workspace";
      import SharedReportPage from "./app/share/report/page";
      createRoot(document.querySelector("#root")).render(location.pathname === "/share/report" ? <SharedReportPage />
        : <ReportWorkspace userId="owner" canManage canSave weekly={location.pathname === "/weekly-reports"} />);
    ` },
    plugins: [{ name: "report-fixtures", setup(builder) {
      builder.onResolve({ filter: /.*/ }, args => args.path in modules ? { path: args.path, namespace: "fixture" } : null)
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ contents: modules[args.path], loader: "tsx", resolveDir: web }))
    } }],
  })
}

test("New report starts a separate draft for either dataset count in the same builder and leaves saved reports intact", { timeout: 40_000 }, async () => {
  const bundle = await bundleReportWorkspace()
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined })
  try {
    for (const scope of ["multi", "single"]) {
      const page = await browser.newPage({ viewport: { width: scope === "single" ? 390 : 1280, height: 800 } })
      page.setDefaultTimeout(5_000)
      const errors = [], mutations = []
      page.on("pageerror", error => errors.push(error.message))
      const path = `/business-analysis${scope === "single" ? "/dataset" : ""}`
      const api = "/api/api/v2/business-reports"
      const window = { start: "2026-01-01", end: "2026-11-29" }
      const datasets = (scope === "multi" ? ["Orders", "Ad spend", "Email spend"] : ["Orders", "Ad spend"]).map((label, index) => ({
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
        const forecast = definition.forecast_outcome ? { grain: "daily", status: "ready",
          metric: { id: "1:value", label: "Orders", unit: "count", dataset_label: "Orders.csv" },
          history_end: "2026-11-29", observations: 35, validation_periods: 7, recent_average: 24, forecast_average: 28,
          history: [{ period: "2026-11-28", value: 23 }, { period: "2026-11-29", value: 25 }],
          points: Array.from({ length: 7 }, (_, index) => ({ period: `2026-12-0${index + 1}`, value: 25 + index })),
          regression: definition.relationship_roles ? { status: "ready", error_reduction_percent: 18.2, validation_periods: 14, observations: 80,
            spending_shift: { status: "ready", amount: 5, currency: "CAD", outcome_change: 1.5,
              decrease: { id: "3:value", before: 200, after: 195, percent: 2.5, lag: 1 },
              increase: { id: "2:value", before: 100, after: 105, percent: 5, lag: 2 } },
            inputs: [{ metric: { id: "2:value", label: "Ad spend" }, lag: 2, share: 64, scenario: { input_reference: 100, input_change: 5, outcome_change: 2 } },
              { metric: { id: "3:value", label: "Email spend" }, lag: 1, share: 36 }] } : undefined } : undefined
        const metrics = definition.metrics.map((reference, index) => {
          const { dataset_label, metrics: [selected] } = datasets.find(item => item.dataset_id === reference.dataset_id)
          const values = identity.report_id === "old" || scope === "single" ? [20, 18, 25] : [[20, 18, null], [null, null, 8], [0, 0, 0]][index]
          return { ...selected, id: `${reference.dataset_id}:value`, dataset_label, value: values.reduce((sum, value) => sum + (value ?? 0), 0),
            warnings: [], change_percent: null, previous_value: null, observations: values.filter(value => value !== null).length, expected_periods: 3,
            trend: values.map((value, index) => ({ period: `2026-11-${27 + index}`, value })) }
        })
        const metric_target_assessments = definition.metric_targets?.map(target => {
          const metric = metrics.find(item => item.dataset_id === target.dataset_id)
          const complete = metric.observations === metric.expected_periods
          const met = target.direction === "at_least" ? metric.value >= target.value : metric.value <= target.value
          return { ...target, metric_id: metric.id, label: metric.label, dataset_label: metric.dataset_label,
            status: !complete ? "not_assessed" : met ? "met" : "missed", reason: complete ? null : "incomplete_period",
            actual: complete ? metric.value : null, gap: complete ? metric.value - target.value : null,
            observed_periods: metric.observations, expected_periods: metric.expected_periods }
        })
        return { definition, ...identity, name: definition.name, business_question: definition.business_question,
          status: "ready", generated_at: "2026-12-04T15:00:00Z", grain: definition.grain,
          window, previous_window: window, history_window: window, dataset_count: definition.metrics.length,
          outcome_forecast: forecast, metrics, metric_target_assessments, decisions: [], findings: [], included_findings: [], observations: [], contrasts: [], warnings: [], recommendations: [], limitations: [] }
      }
      let submitted, documents = 0
      await page.route(`${base}/**`, route => {
        const request = route.request(), url = new URL(request.url())
        if (request.method() !== "GET") mutations.push({ method: request.method(), path: url.pathname })
        if (url.pathname === path || url.pathname === "/business-analysis" || url.pathname === "/share/report") {
          if (url.pathname !== "/share/report") documents++
          return route.fulfill({ contentType: "text/html", body: `<!doctype html><style>
            .h-80 { height: 320px; } .relative { position: relative; } .absolute { position: absolute; }
            .inset-0 { inset: 0; } .top-2 { top: 8px; } .right-2 { right: 8px; } .z-10 { z-index: 10; }
            .h-full { height: 100%; } .min-h-0 { min-height: 0; }
            figure .flex.flex-col { display: flex; flex-direction: column; } figure .flex-1 { flex: 1; }
            [role="dialog"][aria-label$="full screen chart"] { position: fixed; inset: 12px; background: white; z-index: 80; }
            [role="dialog"][aria-label$="full screen chart"] > div { display: flex; flex-direction: column; height: 100%; }
            [role="dialog"][aria-label$="full screen chart"] .flex-1 { flex: 1; }
            </style><main id="root"></main><script src="/fixture.js"></script>` })
        }
        if (url.pathname === "/fixture.js") return route.fulfill({ contentType: "application/javascript", body: bundle.outputFiles[0].text })
        if (url.pathname === "/api/organizations/me") return route.fulfill({ json: null })
        if (url.pathname === "/api/organizations/workspaces") return route.fulfill({ json: [] })
        if (/^\/api\/datasets\/\d+\/dimensions$/.test(url.pathname)) return route.fulfill({ json: {
          columns: [{ column: "branch" }], values: ["North", "South"], next_offset: null,
        } })
        if (url.pathname === api) return route.fulfill({ json: [{ report_id: "old", name: old.name, created_at: "2026-12-04" }] })
        if (url.pathname === `${api}/old`) return route.fulfill({ json: report(old, { report_id: "old" }) })
        if (url.pathname === `${api}/old/name` && request.method() === "PATCH") {
          old.name = request.postDataJSON().name
          return route.fulfill({ json: report(old, { report_id: "old" }) })
        }
        if (url.pathname === `${api}/old/share`) return route.fulfill({ json: { share_enabled: true } })
        if (url.pathname.startsWith("/api/public/reports/")) return route.fulfill({ json: { report: report(submitted, {}), branding: { name: "Practice" } } })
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
      await page.getByRole("figure", { name: "Indexed metric comparison" }).locator("path.recharts-line-curve").first().waitFor()
      await page.getByRole("button", { name: "Edit name", exact: true }).click()
      await page.getByRole("textbox", { name: "Report name", exact: true }).fill("Saved autumn analysis - reviewed")
      await page.getByRole("button", { name: "Save name", exact: true }).click()
      await page.getByRole("heading", { name: "Saved autumn analysis - reviewed", exact: true }).waitFor()
      assert.equal(new URL(page.url()).searchParams.get("report"), "old")
      assert.deepEqual(mutations, [{ method: "PATCH", path: `${api}/old/name` }])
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

      const correlation = page.getByRole("checkbox", { name: "Enable correlation analysis" })
      assert.equal(await page.getByRole("navigation", { name: "Analysis sources" }).count(), 0)
      assert.equal(await correlation.count(), 0)
      for (const dataset of datasets) {
        await page.getByRole("button", { name: "Add dataset", exact: true }).click()
        await page.getByRole("dialog").getByRole("button", { name: dataset.dataset_label }).click()
        assert.equal(await correlation.count(), 0)
        await page.getByRole("checkbox", { name: new RegExp(`^${dataset.metrics[0].label}`) }).check()
      }
      const result = page.getByRole("heading", { name: firstName, exact: true })
      const analysisSettings = page.getByRole("region", { name: "Analysis settings" })
      const roles = page.getByRole("region", { name: "Forecast and correlation metrics" })
      const relationshipSettings = roles.getByRole("region", { name: "Relationship analysis" })
      const outcome = roles.getByLabel("Outcome / revenue metric to forecast")
      const inputs = roles.getByRole("combobox", { name: "Input / expense metrics" })
      const expenseWarning = roles.locator("p").filter({ hasText: /^Only include expenses/ })
      const ordersTarget = page.getByLabel("Report target: Orders (Orders.csv)", { exact: true })
      await ordersTarget.fill("65")
      const adTarget = page.getByLabel("Report target: Ad spend (Ad spend.csv)", { exact: true })
      await adTarget.fill("100")
      assert.ok(await inputs.isDisabled())
      assert.equal(await expenseWarning.count(), 0)
      // The same forward order must work on mobile, desktop and with a keyboard.
      for (const [before, after] of [[page.getByRole("checkbox", { name: /^Orders/ }), outcome], [analysisSettings, outcome], [outcome, inputs], [inputs, preview]]) {
        assert.ok(await before.evaluate((node, next) => Boolean(node.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING), await after.elementHandle()))
      }
      if (scope === "single") {
        await page.getByRole("button", { name: "Remove dataset: Ad spend.csv" }).click()
        assert.equal(await correlation.count(), 0)
        await outcome.selectOption("1:value")
        assert.ok(await inputs.isDisabled())
        assert.equal(await expenseWarning.count(), 0)
        assert.ok(await roles.getByRole("status").getByText(/Forecast: next 7 days/).isVisible())
        await page.getByLabel("Group results by").selectOption("weekly")
        await roles.getByText(/Forecast: next 4 weeks/).waitFor()
        await page.getByLabel("Group results by").selectOption("monthly")
        await roles.getByText(/No forecast for this grouping/).waitFor()
        await page.getByLabel("Group results by").selectOption("daily")
        assert.equal(await relationshipSettings.count(), 0)
      } else {
        await adTarget.clear()
        await page.getByLabel("Report target: Email spend (Email spend.csv)", { exact: true }).fill("0")
        await page.getByLabel("Target direction: Email spend (Email spend.csv)", { exact: true }).selectOption("at_most")
        assert.equal(await analysisSettings.getByLabel("Outcome metric").count(), 0)
        assert.equal(await relationshipSettings.count(), 0)
        await outcome.selectOption("1:value")
        assert.ok(await expenseWarning.isVisible())
        assert.equal(await inputs.getAttribute("aria-describedby"), await expenseWarning.getAttribute("id"))
        assert.equal(await relationshipSettings.count(), 0)
        await preview.click()
        await result.waitFor()
        assert.equal(submitted.include_relationships, false)
        assert.equal(submitted.lag.enabled, false)
        assert.equal(submitted.relationship_roles, undefined)
        assert.deepEqual(submitted.forecast_outcome, { dataset_id: 1, metric_key: "value" })
        await page.getByRole("tab", { name: "Build analysis" }).click()
        assert.equal(await ordersTarget.inputValue(), "65")
        assert.equal(await outcome.inputValue(), "1:value")
        const choices = roles.getByRole("listbox", { name: "Input / expense metrics" })
        const spend = choices.getByRole("option", { name: "Ad spend (Ad spend.csv)" })
        const email = choices.getByRole("option", { name: "Email spend (Email spend.csv)" })
        await inputs.fill("advertising")
        assert.equal(await choices.getByRole("option").count(), 0)
        await inputs.fill("spend")
        await spend.click()
        assert.equal(await spend.getAttribute("aria-selected"), "true")
        assert.equal(await correlation.count(), 0)
        assert.ok(await relationshipSettings.getByLabel("Correlation method").isVisible())
        assert.ok(await roles.getByText(/Correlation is on/).isVisible())
        await inputs.press("Escape")
        await roles.getByRole("button", { name: "Remove metric: Ad spend (Ad spend.csv)" }).click()
        assert.equal(await relationshipSettings.count(), 0)
        await inputs.click()
        await spend.click()
        await email.click()
        assert.equal(await email.getAttribute("aria-selected"), "true")
        assert.equal(await spend.getAttribute("aria-selected"), "true")
        await inputs.press("Escape")
        assert.ok(await preview.isEnabled())
      }
      assert.ok(await page.getByRole("checkbox", { name: /^Orders/ }).isChecked())
      assert.equal(await page.getByLabel("Date column", { exact: true }).first().inputValue(), "date")
      assert.equal(await page.getByLabel("Dimension column").first().inputValue(), "")
      await preview.click()
      await result.waitFor()
      assert.deepEqual(submitted.metric_targets, [
        { dataset_id: 1, metric_key: "value", value: 65, direction: "at_least" },
        ...(scope === "multi" ? [{ dataset_id: 3, metric_key: "value", value: 0, direction: "at_most" }] : []),
      ])
      assert.equal(submitted.weekly_targets, undefined)
      const targetResults = page.getByRole("region", { name: "Metric targets", exact: true })
      assert.ok(await targetResults.getByText(scope === "multi" ? "2/3 periods with usable results" : "Target missed", { exact: true }).isVisible())
      if (scope === "multi") assert.ok(await targetResults.getByText("Target met", { exact: true }).isVisible())
      assert.equal(submitted.scope, scope)
      assert.equal(submitted.include_relationships, scope === "multi")
      assert.equal(submitted.lag.enabled, scope === "multi")
      assert.deepEqual(submitted.forecast_outcome, { dataset_id: 1, metric_key: "value" })
      const trend = page.getByRole("figure", { name: scope === "multi" ? "Actual metric comparison" : "Indexed metric comparison" })
      await trend.locator("path.recharts-line-curve").first().waitFor()
      if (scope === "multi") assert.ok(await trend.getByRole("button", { name: "Indexed", exact: true }).isDisabled())
      const chartType = trend.getByLabel("Chart type")
      await chartType.selectOption("bar")
      await trend.locator(".recharts-bar-rectangle path").first().waitFor()
      await chartType.selectOption("area")
      await trend.locator("path.recharts-area-area").first().waitFor()
      const expand = trend.getByRole("button", { name: /full screen/ })
      const inline = await trend.locator("svg.recharts-surface").boundingBox()
      await expand.click()
      const fullscreen = page.getByRole("dialog", { name: /metric comparison full screen chart/ })
      const fullArea = fullscreen.locator("path.recharts-area-area").first()
      await fullArea.waitFor()
      const expanded = await fullscreen.locator("svg.recharts-surface").boundingBox()
      assert.ok(expanded.width <= page.viewportSize().width && expanded.height > inline.height)
      assert.ok(await fullscreen.getByRole("list", { name: "Chart legend" }).isVisible())
      const closeChart = fullscreen.getByRole("button", { name: "Close full screen chart" })
      await closeChart.evaluate(node => { if (document.activeElement !== node) throw new Error("Close button was not focused") })
      await page.keyboard.press("Escape")
      await fullscreen.waitFor({ state: "detached" })
      assert.ok(await expand.evaluate(node => document.activeElement === node))
      assert.equal(await chartType.inputValue(), "area")
      await chartType.selectOption("line")
      const forecast = page.getByRole("region", { name: "Orders forecast", exact: true })
      await forecast.getByRole("heading", { name: "Orders forecast" }).waitFor()
      const takeaways = page.getByRole("region", { name: "Report takeaways" })
      assert.ok(await takeaways.getByText(/forecast for Orders is 28 per day for the 7 days/).isVisible())
      await takeaways.getByRole("button", { name: "View forecast details" }).click()
      assert.ok(await forecast.evaluate(node => document.activeElement === node))
      const chart = forecast.getByRole("figure", { name: "Orders forecast chart" })
      await chart.locator("path.forecast-curve-forecastValue[stroke-dasharray='6 4']").waitFor()
      assert.ok((await chart.getByRole("application").boundingBox()).height > 0)
      assert.ok(await chart.getByRole("button", { name: "View Orders forecast full screen" }).isVisible())
      await forecast.getByText("Forecast values", { exact: true }).click()
      assert.equal(await forecast.getByRole("row").count(), 8)
      if (scope === "multi") {
        assert.match(await takeaways.innerText(), /Ad spend: 64.0%; Email spend: 36.0%/)
        assert.match(await takeaways.getByRole("listitem").first().innerText(), /both expenses can directly affect the outcome/)
        assert.match(await takeaways.getByRole("listitem").first().innerText(), /reduce Email spend by 2.5%.*increase Ad spend by 5.0%/)
        const attribution = forecast.getByRole("region", { name: "Modeled input contributions" })
        await attribution.getByText("64.0%", { exact: true }).waitFor()
        assert.ok(await attribution.getByRole("heading", { name: "Same-budget spending test" }).isVisible())
        assert.deepEqual(submitted.relationship_roles, { outcome: { dataset_id: 1, metric_key: "value" }, inputs: [
          { dataset_id: 2, metric_key: "value" }, { dataset_id: 3, metric_key: "value" },
        ] })
        assert.deepEqual(submitted.pair_directions, [])
        assert.equal(submitted.lag.minimum, 1)
      } else assert.equal(submitted.relationship_roles, undefined)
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
      if (scope === "multi") {
        await page.goto(`${base}/share/report?token=${"test".repeat(8)}`)
        const sharedTrend = page.getByRole("figure", { name: "Actual metric comparison" })
        await sharedTrend.locator("path.recharts-line-curve").first().waitFor()
        await sharedTrend.getByLabel("Chart type").selectOption("bar")
        await sharedTrend.locator(".recharts-bar-rectangle path").first().waitFor()
        assert.ok(await targetResults.getByText("Target met", { exact: true }).isVisible())
        assert.match(await takeaways.innerText(), /Ad spend: 64.0%; Email spend: 36.0%/)
        assert.match(await takeaways.getByRole("listitem").first().innerText(), /reduce Email spend by 2.5%.*increase Ad spend by 5.0%/)
        assert.ok(await sharedTrend.getByRole("button", { name: "Actual", exact: true }).isVisible())
      }
      assert.deepEqual(mutations, [{ method: "PATCH", path: `${api}/old/name` }, ...Array.from({ length: scope === "multi" ? 2 : 1 }, () => ({ method: "POST", path: `${api}/jobs` }))])
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally {
    await browser.close()
  }
})

test("Weekly Reports can run saved analyses independently of Performance Insights", { timeout: 40_000 }, async () => {
  const bundle = await bundleReportWorkspace()
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined })
  try {
    const api = "/api/api/v2/business-reports"
    const window = { start: "2026-11-23", end: "2026-11-29" }
    const page = await browser.newPage({ viewport: { width: 390, height: 850 } })
    page.setDefaultTimeout(5000)
    let submitted
    const errors = []
    page.on("pageerror", error => errors.push(error.message))
    await page.route(base + "/**", route => {
      const request = route.request(), url = new URL(request.url())
      if (url.pathname === "/weekly-reports") return route.fulfill({ contentType: "text/html", body: '<!doctype html><main id="root"></main><script src="/fixture.js"></script>' })
      if (url.pathname === "/fixture.js") return route.fulfill({ contentType: "application/javascript", body: bundle.outputFiles[0].text })
      if (url.pathname === "/api/organizations/me") return route.fulfill({ json: null })
      if (url.pathname === "/api/organizations/workspaces" || url.pathname === api) return route.fulfill({ json: [] })
      if (url.pathname === api + "/weekly-settings") return route.fulfill({ json: { definition: submitted || null, enabled: true,
        reporting_timezone: submitted?.reporting_timezone || "UTC", window, history_window: window,
        available_timezones: ["UTC", "America/Halifax", "America/Toronto", "America/Moncton", "America/St_Johns", "Asia/Kolkata", "Etc/GMT+4"],
        timezone_week_ends: { "America/Toronto": "2026-11-22" } } })
      if (url.pathname === "/api/api/v2/performance-analyses") return route.fulfill({ json: {
        analyses: [{ analysis_id: "saved-1", name: "Shop", created_at: "2026-11-15T12:00:00Z" }], next_offset: null,
      } })
      if (url.pathname === api + "/weekly-preview-jobs") {
        submitted = request.postDataJSON()
        return route.fulfill({ json: { job_id: "tools", kind: "weekly_preview", status: "queued", definition: submitted } })
      }
      if (url.pathname === api + "/jobs/tools") return route.fulfill({ json: {
        job_id: "tools", kind: "weekly_preview", status: "succeeded", definition: submitted,
        result: { definition: submitted, analysis_job_id: "tools", weekly_report: true, name: submitted.name,
          status: "ready", generated_at: "2026-11-30T12:00:00Z", window, previous_window: window, grain: "daily", analysis_grain: "weekly",
          dataset_count: 1, metrics: [], decisions: [], findings: [], observations: [], contrasts: [], recommendations: [], limitations: [],
          intelligence: { summary: "1 of 1 selected analyses have results.", reporting_timezone: "UTC" }, tools_only: true,
          weekly_results: [{ kind: "profit", ready: true, title: "Profitability", headline: "Recorded results",
            values: [{ label: "Shop", current: "CAD 105 left", previous: "CAD 90 left" }], action: "Review costs.", notes: [] }],
        },
      } })
      return route.fulfill({ status: 404, json: {} })
    })
    await page.goto(base + "/weekly-reports")
    const check = name => page.getByRole("checkbox", { name, exact: true })
    const preview = page.getByRole("button", { name: "Preview report" })
    await check("Performance Insights").waitFor()
    assert.equal(await page.getByRole("region", { name: "Weekly analyses" }).getByRole("checkbox").count(), 7)
    assert.equal(await check("Spending Tests").count(), 0)
    assert.equal(await check("Business impact").count(), 0)
    const performance = page.getByRole("combobox", { name: "Performance Insights saved report" })
    await performance.locator("option").filter({ hasText: "No saved reports" }).waitFor({ state: "attached" })
    assert.equal(await performance.locator("option:checked").textContent(), "No saved reports")
    assert.ok(await performance.isDisabled())
    await check("Performance Insights").uncheck()
    assert.equal(await preview.isEnabled(), false)
    await check("Profitability").check()
    assert.equal(await preview.isEnabled(), false)
    const setup = page.getByRole("combobox", { name: "Profitability saved report" })
    await setup.selectOption("saved-1")
    const timezone = page.getByRole("combobox", { name: "Reporting timezone" })
    await timezone.selectOption({ label: "India Standard Time (Kolkata)" })
    assert.equal(await timezone.inputValue(), "Asia/Kolkata")
    assert.equal(await timezone.locator("option[value='Asia/Calcutta']").count(), 0)
    await timezone.selectOption({ label: "Fredericton, NB - Atlantic Time" })
    assert.equal(await timezone.locator("option:checked").textContent(), "Fredericton, NB - Atlantic Time")
    await timezone.selectOption({ label: "Ottawa, ON - Eastern Time" })
    assert.equal(await timezone.locator("option:checked").textContent(), "Ottawa, ON - Eastern Time")
    await page.getByText("2026-11-16 to 2026-11-22 / Monday-Sunday", { exact: true }).waitFor()
    await preview.click()
    await page.getByText("CAD 105 left", { exact: true }).waitFor()
    assert.deepEqual(submitted.weekly_tools, [{ kind: "profit", setup_id: "saved-1" }])
    assert.deepEqual(submitted.metrics, [])
    assert.equal(submitted.reporting_timezone, "America/Toronto")
    assert.equal("compareMetrics" in submitted, false)
    assert.equal(await page.getByText("What deserves attention").count(), 0)
    await page.setViewportSize({ width: 1350, height: 800 })
    await page.goto(base + "/weekly-reports")
    await setup.waitFor()
    await page.waitForFunction(() => document.getElementById("weekly-profit")?.value === "saved-1")
    assert.equal(await check("Performance Insights").isChecked(), false)
    await check("Performance Insights").check()
    await page.getByRole("button", { name: "Add dataset" }).waitFor()
    assert.equal(await timezone.inputValue(), "America/Toronto")
    assert.equal(await preview.isEnabled(), false)
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})

test("Weekly Reports restores metrics and targets, and previews a four-week forecast with input roles", { timeout: 40_000 }, async () => {
  const bundle = await bundleReportWorkspace()
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(5_000)
    const api = "/api/api/v2/business-reports"
    const window = { start: "2026-11-23", end: "2026-11-29" }
    const history = { start: "2023-11-30", end: window.end }
    const datasets = ["Orders", "Ad spend", "Other"].map((label, index) => ({
      dataset_id: index + 1, dataset_label: `${label}.csv`, connector: "csv", date_columns: ["date", "alternate_date"],
      availability: { date: history, alternate_date: history },
      metrics: [{ dataset_id: index + 1, metric_key: "value", label, unit: "count", aggregation: "sum" }],
    }))
    let savedDefinition = null, submitted = null
    const importedMetrics = datasets.slice(0, 2).map(item => ({ dataset_id: item.dataset_id, metric_key: "value", date_column: "alternate_date", aggregation: "sum" }))
    const savedPerformance = { report_id: "saved-performance", name: "November performance", created_at: "2026-11-20T12:00:00Z",
      definition: { name: "November performance", grain: "daily", scope: "multi", metrics: importedMetrics,
        date_range: { start: "2026-11-01", end: "2026-11-20" }, include_relationships: true,
        metric_targets: [{ dataset_id: 1, metric_key: "value", value: 1000, direction: "at_least" }],
        relationship_roles: { outcome: { dataset_id: 1, metric_key: "value" }, inputs: [{ dataset_id: 2, metric_key: "value" }] },
      } }
    const catalogReads = [], mutations = [], errors = []
    page.on("pageerror", error => errors.push(error.message))
    await page.route(`${base}/**`, route => {
      const request = route.request(), url = new URL(request.url())
      if (request.method() !== "GET") mutations.push(request.method())
      if (url.pathname === "/weekly-reports") return route.fulfill({ contentType: "text/html", body: '<!doctype html><main id="root"></main><script src="/fixture.js"></script>' })
      if (url.pathname === "/fixture.js") return route.fulfill({ contentType: "application/javascript", body: bundle.outputFiles[0].text })
      if (url.pathname === "/api/organizations/me") return route.fulfill({ json: null })
      if (url.pathname === api && url.searchParams.get("analysis_type") === "metrics") return route.fulfill({ json: [savedPerformance] })
      if (url.pathname === api + "/saved-performance") return route.fulfill({ json: savedPerformance })
      if (url.pathname === "/api/organizations/workspaces" || url.pathname === api) return route.fulfill({ json: [] })
      if (url.pathname === `${api}/weekly-settings`) return route.fulfill({ json: { definition: savedDefinition, enabled: true, reporting_timezone: "UTC", window, history_window: history } })
      if (url.pathname === `${api}/weekly-preview-jobs` && request.method() === "POST") {
        submitted = request.postDataJSON()
        return route.fulfill({ json: { job_id: "weekly-forecast", kind: "weekly_preview", status: "queued", definition: submitted } })
      }
      if (url.pathname === `${api}/jobs/weekly-forecast`) return route.fulfill({ json: {
        job_id: "weekly-forecast", kind: "weekly_preview", status: "succeeded", definition: submitted,
        result: { definition: submitted, analysis_job_id: "weekly-forecast", weekly_report: true, name: submitted.name,
          status: "ready", generated_at: "2026-11-30T12:00:00Z", window, previous_window: window, grain: "daily", analysis_grain: "weekly",
          dataset_count: 2, metrics: [], decisions: [], findings: [], observations: [], contrasts: [], recommendations: [], limitations: [],
          intelligence: { summary: "Completed week", findings: [], recommendations: [], investigations: [], decisions: [], sources: [],
            quality: [], default_finding_count: 5, as_of: "2026-11-30T12:00:00Z", reporting_timezone: "UTC" },
          outcome_forecast: { status: "ready", grain: "weekly", metric: { id: "1:value", label: "Orders", dataset_label: "Orders.csv" },
            recent_average: 250, forecast_average: 270, history_end: "2026-11-23", history: [{ period: "2026-11-23", value: 250 }],
            points: ["2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21"].map(period => ({ period, value: 270 })) },
          weekly_target_assessments: [{ ...submitted.weekly_targets[0], metric_id: "1:value", label: "Orders", dataset_label: "Orders.csv",
            currency: null, actual: 270, status: "met", observed_days: 7, gap: 20, reason: null }],
        },
      } })
      if (/^\/api\/datasets\/\d+\/dimensions$/.test(url.pathname)) return route.fulfill({ json: { columns: [], values: [], next_offset: null } })
      if (url.pathname === `${api}/catalog`) {
        const id = url.searchParams.get("dataset_id"), search = url.searchParams.get("search") || ""
        catalogReads.push(id || "list")
        return route.fulfill({ json: { datasets: datasets.filter(item => id ? item.dataset_id === Number(id) : item.dataset_label.toLowerCase().includes(search.toLowerCase())), next_offset: null } })
      }
      return route.fulfill({ status: 404, json: { detail: "No fixture for this request" } })
    })

    await page.goto(`${base}/weekly-reports`)
    await page.getByText("No datasets added yet.", { exact: true }).waitFor()
    assert.deepEqual(catalogReads, [])
    const addDataset = page.getByRole("button", { name: "Add dataset", exact: true })
    await addDataset.click()
    const picker = page.getByRole("dialog", { name: "Add dataset" })
    await picker.getByRole("searchbox", { name: "Search datasets" }).fill("Orders")
    await picker.getByRole("button", { name: /Orders\.csv/ }).click()
    await page.getByRole("checkbox", { name: /^Orders/ }).check()
    await page.getByRole("spinbutton", { name: "Weekly target: Orders (Orders.csv)" }).fill("300")
    assert.equal(await page.getByRole("button", { name: "Preview report" }).isEnabled(), true)
    assert.equal(await page.getByRole("region", { name: "Relationship analysis" }).count(), 0)
    assert.deepEqual(catalogReads.filter(id => id !== "list"), ["1"])
    assert.equal(await page.getByRole("button", { name: /Remove dataset: Ad spend/ }).count(), 0)
    await page.getByRole("button", { name: "Remove dataset: Orders.csv" }).click()
    await page.getByText("No datasets added yet.", { exact: true }).waitFor()
    assert.equal(await page.getByRole("spinbutton", { name: "Weekly target: Orders (Orders.csv)" }).count(), 0)

    savedDefinition = { name: "Weekly business review", date_range: history, grain: "weekly", scope: "multi", include_relationships: false,
      metrics: datasets.slice(0, 2).map(item => ({ dataset_id: item.dataset_id, metric_key: "value", date_column: "alternate_date", aggregation: "sum" })),
      weekly_targets: [{ dataset_id: 1, metric_key: "value", value: 250, direction: "at_least" }],
    }
    catalogReads.length = 0
    await page.reload()
    const target = page.getByRole("spinbutton", { name: "Weekly target: Orders (Orders.csv)" })
    await target.waitFor()
    await page.getByRole("checkbox", { name: /^Ad spend/ }).waitFor()
    assert.equal(await target.inputValue(), "250")
    assert.equal(await page.locator("#report-date-column-1").inputValue(), "alternate_date")
    assert.deepEqual(catalogReads, ["1", "2"])
    assert.equal(await page.getByRole("button", { name: "Remove dataset: Other.csv" }).count(), 0)
    await addDataset.click()
    assert.equal(await picker.getByRole("button", { name: /Orders\.csv/ }).isDisabled(), true)
    await picker.getByRole("button", { name: "Close", exact: true }).click()
    const relationshipSettings = page.getByRole("region", { name: "Relationship analysis" })
    assert.equal(await relationshipSettings.count(), 0)
    const savedSelector = page.getByRole("combobox", { name: "Performance Insights saved report" })
    await savedSelector.locator("option").filter({ hasText: "Choose saved report" }).waitFor({ state: "attached" })
    assert.equal(await savedSelector.locator("option:checked").textContent(), "Choose saved report")
    await savedSelector.selectOption("saved-performance")
    await page.getByText(/Performance Insights imported/).waitFor()
    assert.equal(await savedSelector.inputValue(), "saved-performance")
    assert.equal(await target.inputValue(), "250")
    assert.equal(await page.locator("#report-date-column-1").inputValue(), "alternate_date")
    assert.equal(await page.getByRole("heading", { name: "Saved reports", exact: true }).count(), 1)
    const roles = page.getByRole("region", { name: "Forecast and correlation metrics" })
    assert.equal(await roles.getByLabel("Outcome / revenue metric to forecast").inputValue(), "1:value")
    assert.ok(await roles.getByText("Forecast: next 4 weeks.", { exact: false }).isVisible())
    await relationshipSettings.waitFor()
    assert.equal(await page.getByLabel("Enable correlation analysis").count(), 0)
    await relationshipSettings.getByLabel("Maximum delay (weeks)").fill("4")
    await page.getByRole("button", { name: "Preview report" }).click()
    const outlook = page.getByRole("region", { name: "Four-week outlook" })
    await outlook.getByText(/forecast for Orders is 270 per week/).waitFor()
    assert.ok(await page.getByRole("region", { name: "Weekly targets" }).getByText("Target met").isVisible())
    assert.deepEqual(submitted.forecast_outcome, { dataset_id: 1, metric_key: "value" })
    assert.equal(submitted.weekly_performance_report_id, "saved-performance")
    assert.deepEqual(submitted.date_range, history)
    assert.equal("metric_targets" in submitted, false)
    assert.deepEqual(submitted.relationship_roles, { outcome: submitted.forecast_outcome, inputs: [{ dataset_id: 2, metric_key: "value" }] })
    assert.deepEqual(submitted.lag, { enabled: true, minimum: 1, maximum: 4, direction: "a_leads_b" })
    const details = page.getByRole("region", { name: "Orders forecast" })
    await details.waitFor()
    await outlook.getByRole("button", { name: "View forecast details" }).click()
    assert.ok(await details.evaluate(node => document.activeElement === node))
    savedDefinition = submitted
    await page.goto(`${base}/weekly-reports`)
    await page.waitForFunction(() => document.getElementById("weekly-metrics")?.value === "saved-performance")
    await page.getByRole("button", { name: "Remove dataset: Ad spend.csv" }).waitFor()
    await page.getByRole("button", { name: "Remove dataset: Ad spend.csv" }).click()
    assert.equal(await relationshipSettings.count(), 0)
    assert.equal(await target.inputValue(), "250")
    assert.ok(await page.getByRole("button", { name: "Preview report" }).isEnabled())
    assert.deepEqual(mutations, ["POST"])
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
})
