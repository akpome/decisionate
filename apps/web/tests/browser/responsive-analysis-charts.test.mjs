import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"
import { chromium } from "playwright-core"

const web = fileURLToPath(new URL("../../", import.meta.url))
const base = "https://decisionate.test"

test("analysis charts mount in hidden results and resize without invalid dimension warnings", { timeout: 30_000 }, async t => {
  const bundle = await build({
    bundle: true, write: false, platform: "browser", jsx: "automatic", tsconfig: web + "tsconfig.json",
    stdin: { resolveDir: web, loader: "tsx", contents: `
      import { createRoot } from "react-dom/client";
      import { MetricTrends } from "./features/reports/report-metric-trends";
      import { ImpactChart } from "./features/reports/impact-chart";
      import { MetricBar } from "./components/charts/metric-bar";
      import { TargetGaugeDisplay } from "./features/dashboard/components/target-gauge";
      import { GrowthResults } from "./features/performance/growth-results";
      import { PerformanceResults } from "./features/performance/performance-results";
      import { RelationshipEvidence } from "./features/relationships/relationship-detail";
      import { ForecastChart } from "./features/dashboard/components/forecast-chart";
      import { makeForecastChartRows } from "./features/dashboard/lib/forecast-chart-data";
      import { OutcomeForecast } from "./features/reports/report-outcome-forecast";

      const point = [{ period: "2026-01-01", value: 10 }, { period: "2026-01-08", value: 15 }];
      const metric = { id: "1:orders", dataset_label: "Shop", metric_key: "orders", label: "Orders", unit: "count",
        aggregation: "sum", value: 25, previous_value: 20, change_percent: 25, observations: 2, expected_periods: 2, warnings: [], trend: point };
      const start = point[0].period, end = point[1].period;
      const forecast = makeForecastChartRows({
        historical: [{ date: "2026-11-09", orders: 950 }, { date: "2026-11-23", orders: 1025 },
          { date: "2026-11-30", orders: 1100 }, { date: "2026-12-07", orders: 1250 }],
        forecast: { date_column: "date", value_column: "orders", forecast: [1101.79, 1102.1, 1102.4],
          forecast_periods: ["2026-12-14", "2026-12-21", "2026-12-28"] },
      });
      createRoot(document.querySelector("#charts")).render(<>
        <div id="forecast"><ForecastChart data={forecast} weekly /></div>
        <div id="report-forecast"><OutcomeForecast forecast={{ status: "ready", grain: "weekly",
          metric: { ...metric, label: "Revenue", currency: "CAD" }, recent_average: 1081.25, forecast_average: 1102.1,
          observations: 104, validation_periods: 16, history_end: "2026-12-07",
          history: forecast.filter(row => row.historicalValue !== null).map(row => ({ period: row.period, value: row.historicalValue })),
          points: forecast.filter(row => row.forecastValue !== null).map(row => ({ period: row.period, value: row.forecastValue })) }} /></div>
        <div id="lines">
        <MetricTrends report={{ metrics: [metric] }} />
        <ImpactChart analysis={{ estimate: {}, outcome: metric, summary: "Practice", grain: "weekly",
          trend: point.map(({ period, value }) => ({ period, actual: value, without_change: value - 2, after_change: true })) }} />
        <GrowthResults result={{ definition: { kind: "cashflow", currency: "CAD", reserve: 4 },
          headline: "Cash plan", period: { start: point[0].period, end: point[1].period }, highlights: [], rows: [], limitations: [],
          generated_at: point[0].period, chart: { points: point.map(({ period, value }) => ({ name: period, value, baseline: value - 1 })) } }} />
        <RelationshipEvidence detail={{ metric_a: metric, metric_b: { ...metric, label: "Visits" }, coefficient: .6,
          window: { start: point[0].period, end: point[1].period }, lag: { periods: 0 }, warnings: [], lag_profile: [],
          evidence: point.map(({ period, value }) => ({ period, a: value, b: value * 2 })) }} onClose={() => {}} />
        </div>
        <div id="bars">
          <PerformanceResults result={{ definition: { kind: "profit", currency: "CAD", date_range: { start, end } },
            headline: "Shop profitability", limitations: [], generated_at: start,
            rows: [{ name: "Online", money_left: 10 }, { name: "In store", money_left: -5 }].map(row => ({ ...row, issues: [], ready: true })) }} />
          <GrowthResults result={{ definition: { kind: "retention" }, headline: "Returning customers", period: { start, end }, highlights: [], rows: [], limitations: [],
            generated_at: start, chart: { label: "Repeat purchases", format: "percent", points: [{ name: "January", value: 20 }] } }} />
          <div id="zero"><MetricBar value={0} max={100} color="blue" height={8} radius={4} /></div>
        </div>
        <div id="gauge">
          <TargetGaugeDisplay value={125} label="Orders reached 125% of target" status={{ text: "Target met", className: "" }} />
        </div>
      </>);
    ` },
  })
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined })
  try {
    const page = await browser.newPage({ viewport: { width: 1080, height: 850 } })
    page.setDefaultTimeout(5_000)
    const errors = [], warnings = []
    page.on("pageerror", error => { errors.push(error.message); t.diagnostic(error.stack || error.message) })
    page.on("console", message => {
      if (message.text().includes("of chart should be greater than 0")) warnings.push(message.text())
    })
    // Supply the fixed parent heights that Tailwind normally gives these chart regions.
    await page.route(`${base}/**`, route => new URL(route.request().url()).pathname === "/fixture.js"
      ? route.fulfill({ contentType: "application/javascript", body: bundle.outputFiles[0].text })
      : route.fulfill({ contentType: "text/html", body: `<!doctype html>
        <style>.h-80 { height: 320px } .h-60 { height: 240px } #charts { max-width: 900px }
          #forecast [role="img"] { height: 350px }
          .relative { position: relative } .absolute { position: absolute } .fixed { position: fixed } .inset-0 { inset: 0 }
          .flex { display: flex } .flex-col { flex-direction: column } .flex-1 { flex: 1 1 0% } .shrink-0 { flex-shrink: 0 }
          .min-h-0 { min-height: 0 } .h-full { height: 100% } .w-full { width: 100% } .z-10 { z-index: 10 }
          .top-2 { top: 8px } .right-2 { right: 8px }
          #gauge > div { width: min(100%, 208px) } #gauge .relative { aspect-ratio: 44 / 27 }
          :root { --color-gray-100: #f3f4f6; --color-gray-400: #9ca3af; --color-emerald-600: #059669; --color-rose-600: #e11d48;
            --decisionate-brand-primary: #2563eb; --decisionate-brand-accent: #0d9488; --decisionate-brand-accent-text: #115e59 }
          .bg-gray-100 { background-color: var(--color-gray-100) }</style>
        <main id="charts" hidden></main><script src="/fixture.js"></script>` }))
    await page.goto(base)
    await page.getByText("Actual and estimated results", { exact: true }).waitFor({ state: "attached" })
    assert.equal(await page.locator(".recharts-wrapper > svg.recharts-surface:visible").count(), 0)

    await page.locator("#charts").evaluate(element => { element.hidden = false })
    const waitForDrawnCharts = maxWidth => page.waitForFunction(limit => {
      const charts = Array.from(document.querySelectorAll("#lines .recharts-wrapper > svg.recharts-surface"))
      return charts.length === 4 && charts.every(chart => {
        const { width, height } = chart.getBoundingClientRect()
        return width > 200 && width <= limit && height >= 240 && Boolean(chart.querySelector("path.recharts-line-curve[d]"))
      })
    }, maxWidth)
    const waitForDrawnBars = maxWidth => page.waitForFunction(limit => {
      const charts = [...document.querySelectorAll("#bars svg.recharts-surface")]
      if (charts.length !== 4 || charts.some(chart => chart.getBoundingClientRect().width > limit)) return false
      const bars = charts.slice(0, 3).map(chart => chart.querySelector(".recharts-bar-rectangle path"))
      if (bars.some(bar => !bar)) return false
      const [gain, loss, retention] = bars.map(bar => bar.getBBox())
      const width = charts[0].getBoundingClientRect().width
      const near = (left, right) => Math.abs(left - right) < 2
      const zeroTrack = document.querySelector("#zero > div")
      return width > 200 && near(gain.x, width / 2) && near(gain.width, width / 2) && near(loss.x, width / 4)
        && near(loss.width, width / 4) && near(retention.width, width / 5)
        && !charts[3].querySelector(".recharts-bar-rectangle path") && zeroTrack?.clientHeight === 8
    }, maxWidth).catch(async error => {
      const bars = await page.locator("#bars svg.recharts-surface").evaluateAll(charts => charts.map(chart => ({
        width: chart.getBoundingClientRect().width,
        bar: chart.querySelector(".recharts-bar-rectangle")?.outerHTML,
        track: chart.querySelector(".recharts-bar-background-rectangle")?.outerHTML,
      })))
      t.diagnostic(JSON.stringify(bars))
      throw error
    })
    await waitForDrawnCharts(900)
    await waitForDrawnBars(900)
    const verifyForecast = async (forecast, expected) => {
      await forecast.getByText("Last week recorded: 2026-12-07 to 2026-12-13", { exact: true }).waitFor()
      await forecast.getByText("First week projected: 2026-12-14 to 2026-12-20", { exact: true }).waitFor()
      const actual = forecast.locator('circle.recharts-line-dot[fill="var(--decisionate-brand-primary)"]')
      const projected = forecast.locator('circle.recharts-line-dot[fill="var(--decisionate-brand-accent)"]')
      await projected.nth(2).waitFor()
      assert.equal(await actual.count(), 4)
      assert.equal(await projected.count(), 3)
      const actualCurve = forecast.locator("path.forecast-curve-historicalValue")
      const projectedCurve = forecast.locator("path.forecast-curve-forecastValue")
      await projectedCurve.waitFor({ state: "attached" })
      const boundary = await actualCurve.evaluate(path => {
        const { x, y } = path.getPointAtLength(path.getTotalLength())
        return { x, y }
      })
      const projectedStart = await projectedCurve.evaluate(path => {
        const { x, y } = path.getPointAtLength(0)
        return { x, y }
      })
      const actualCenter = Number(await actual.last().getAttribute("cx"))
      const forecastCenter = Number(await projected.first().getAttribute("cx"))
      assert.ok(boundary.x > actualCenter, "solid line covers the last recorded week")
      assert.ok(Math.abs(boundary.x - forecastCenter) < 0.1, "dashes start at the first forecast date")
      assert.ok(Math.hypot(boundary.x - projectedStart.x, boundary.y - projectedStart.y) < 0.1)
      const actualPath = await actualCurve.getAttribute("d")
      assert.match(actualPath, /C/)
      assert.equal(actualPath.match(/M/g).length, 2, "the missing week must break the curve")
      assert.equal(await actualCurve.getAttribute("stroke-dasharray"), null)
      assert.equal(await projectedCurve.getAttribute("stroke-dasharray"), "6 4")
      const ticks = await forecast.locator(".recharts-xAxis-tick-labels .recharts-cartesian-axis-tick-value").allTextContents()
      assert.ok(ticks.includes("2026-12-07") && ticks.includes("2026-12-14"), ticks.join(", "))
      assert.ok(ticks.every(tick => /^\d{4}-\d{2}-\d{2}$/.test(tick)))
      const tooltip = forecast.locator(".recharts-tooltip-wrapper")
      await actual.last().hover()
      await tooltip.getByText("2026-12-07 to 2026-12-13", { exact: true }).waitFor({ state: "visible" })
      assert.equal(await tooltip.getByText("Forecast", { exact: true }).count(), 0)
      await projected.first().hover()
      await tooltip.getByText("2026-12-14 to 2026-12-20", { exact: true }).waitFor({ state: "visible" })
      assert.equal(await tooltip.getByText("Forecast", { exact: true }).count(), 1)
      assert.equal(await tooltip.getByText("Historical", { exact: true }).count(), 0)
      await tooltip.getByText(expected, { exact: true }).waitFor({ state: "visible" })
    }
    const forecast = page.locator("#forecast")
    const reportForecast = page.locator("#report-forecast")
    await verifyForecast(forecast, "1,101.79")
    await verifyForecast(reportForecast, /^CA\$1,101\.79$/)
    await reportForecast.getByRole("button", { name: "View Revenue forecast full screen" }).click()
    const fullscreen = reportForecast.getByRole("dialog", { name: "Revenue forecast full screen chart" })
    await verifyForecast(fullscreen, /^CA\$1,101\.79$/)
    await page.keyboard.press("Escape")
    await fullscreen.waitFor({ state: "hidden" })
    const gauge = page.getByRole("img", { name: "Orders reached 125% of target" })
    assert.equal(await gauge.locator("path.recharts-sector").count(), 7)
    assert.ok(await gauge.getByText("125%", { exact: true }).isVisible())
    assert.equal(await gauge.locator("g[transform^='rotate(']").getAttribute("transform"), "rotate(90 110 112)")
    await page.setViewportSize({ width: 390, height: 844 })
    await waitForDrawnCharts(390)
    await waitForDrawnBars(390)
    assert.ok((await forecast.locator(".recharts-wrapper").boundingBox()).width <= 390)
    await reportForecast.locator("path.forecast-curve-forecastValue").waitFor({ state: "attached" })
    assert.ok((await reportForecast.locator(".recharts-wrapper").boundingBox()).width <= 390)
    // A narrow gauge (including print) scales its single static viewBox instead of cropping the dial.
    await page.locator("#gauge").evaluate(element => { element.style.width = "138px" })
    assert.equal((await gauge.locator("svg").boundingBox()).width, 138)
    assert.deepEqual(errors, [])
    assert.deepEqual(warnings, [])
  } finally {
    await browser.close()
  }
})
