import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"
import { chromium } from "playwright-core"

const web = fileURLToPath(new URL("../../", import.meta.url))
const base = "https://decisionate.test"

test("analysis charts mount in hidden results and resize without invalid dimension warnings", { timeout: 30_000 }, async () => {
  const bundle = await build({
    bundle: true, write: false, platform: "browser", jsx: "automatic", tsconfig: web + "tsconfig.json",
    stdin: { resolveDir: web, loader: "tsx", contents: `
      import { createRoot } from "react-dom/client";
      import { MetricTrends } from "./features/reports/report-metric-trends";
      import { ImpactChart } from "./features/reports/impact-chart";
      import { GrowthResults } from "./features/performance/growth-results";
      import { RelationshipEvidence } from "./features/relationships/relationship-detail";

      const point = [{ period: "2026-01-01", value: 10 }, { period: "2026-01-08", value: 15 }];
      const metric = { id: "1:orders", dataset_label: "Shop", metric_key: "orders", label: "Orders", unit: "count",
        aggregation: "sum", value: 25, previous_value: 20, change_percent: 25, observations: 2, expected_periods: 2, warnings: [], trend: point };
      createRoot(document.querySelector("#charts")).render(<>
        <MetricTrends report={{ metrics: [metric] }} />
        <ImpactChart analysis={{ estimate: {}, outcome: metric, summary: "Practice", grain: "weekly",
          trend: point.map(({ period, value }) => ({ period, actual: value, without_change: value - 2, after_change: true })) }} />
        <GrowthResults result={{ definition: { kind: "cashflow", currency: "CAD", reserve: 4 },
          headline: "Cash plan", period: { start: point[0].period, end: point[1].period }, highlights: [], rows: [], limitations: [],
          generated_at: point[0].period, chart: { points: point.map(({ period, value }) => ({ name: period, value, baseline: value - 1 })) } }} />
        <RelationshipEvidence detail={{ metric_a: metric, metric_b: { ...metric, label: "Visits" }, coefficient: .6,
          window: { start: point[0].period, end: point[1].period }, lag: { periods: 0 }, warnings: [], lag_profile: [],
          evidence: point.map(({ period, value }) => ({ period, a: value, b: value * 2 })) }} onClose={() => {}} />
      </>);
    ` },
  })
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined })
  try {
    const page = await browser.newPage({ viewport: { width: 1080, height: 850 } })
    page.setDefaultTimeout(5_000)
    const errors = [], warnings = []
    page.on("pageerror", error => errors.push(error.message))
    page.on("console", message => {
      if (message.text().includes("of chart should be greater than 0")) warnings.push(message.text())
    })
    // Supply the fixed parent heights that Tailwind normally gives these chart regions.
    await page.route(`${base}/**`, route => new URL(route.request().url()).pathname === "/fixture.js"
      ? route.fulfill({ contentType: "application/javascript", body: bundle.outputFiles[0].text })
      : route.fulfill({ contentType: "text/html", body: `<!doctype html>
        <style>.h-80 { height: 320px } .h-60 { height: 240px } #charts { max-width: 900px }</style>
        <main id="charts" hidden></main><script src="/fixture.js"></script>` }))
    await page.goto(base)
    await page.getByText("Actual and estimated results", { exact: true }).waitFor({ state: "attached" })
    assert.equal(await page.locator(".recharts-wrapper > svg.recharts-surface:visible").count(), 0)

    await page.locator("#charts").evaluate(element => { element.hidden = false })
    const waitForDrawnCharts = maxWidth => page.waitForFunction(limit => {
      const charts = Array.from(document.querySelectorAll(".recharts-wrapper > svg.recharts-surface"))
      return charts.length === 4 && charts.every(chart => {
        const { width, height } = chart.getBoundingClientRect()
        return width > 200 && width <= limit && height >= 240 && Boolean(chart.querySelector("path.recharts-line-curve[d]"))
      })
    }, maxWidth)
    await waitForDrawnCharts(900)
    await page.setViewportSize({ width: 390, height: 844 })
    await waitForDrawnCharts(390)
    assert.deepEqual(errors, [])
    assert.deepEqual(warnings, [])
  } finally {
    await browser.close()
  }
})
