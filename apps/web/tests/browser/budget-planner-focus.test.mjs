import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"
import { chromium } from "playwright-core"

const web = fileURLToPath(new URL("../../", import.meta.url))
const fixtureModules = {
  "@clerk/nextjs": `
    const user = { id: "owner", primaryEmailAddress: { emailAddress: "owner@example.test" } }
    export const useAuth = () => ({ userId: "owner", isLoaded: true, isSignedIn: true })
    export const useUser = () => ({ user, isLoaded: true })`,
  "next/link": "export default function Link(props) { return <a {...props} /> }",
  "next/navigation": "export const useRouter = () => ({push: url => window.location.assign(url)})",
  "./planner.module.css": "export default {}",
  "@/features/datasets/components/dimension-filter": `
    export const DatasetDimensionFilter = () => null
    export const dimensionFilterLabel = d => d.column + ": " + d.values.join(", ")`,
  "@/app/use-decisionate-language": "export const useDecisionateText = () => ({ t: text => text })",
  "@/lib/api": `
    export class ApiError extends Error {}
    export const getDatasetJoinMetadata = async () => ({ datasets: [] })
    export const getDatasetDimensions = async () => ({ columns: [] })
    export const getDatasetDetails = async () => ({})
    export const getDatasets = async () => [{ id: 1, file_name: "Shop sales", row_count: 150, source_type: "csv" }]
    export const getDatasetMetrics = async () => ({ metrics: [{column: "revenue"}], date_columns: ["date"] })
    export async function getForecast(dataset, user, metric, workspace, options) {
      return (await fetch("/fixture/forecast?save=" + options.includeSaveToken)).json()
    }
    export async function createDecision(body, user, workspace, key) {
      return (await fetch("/fixture/decisions", { method: "POST", body: JSON.stringify(body), headers: { "Idempotency-Key": key } })).json()
    }
    export async function getOrganizationWorkspaces() { return (await fetch("/fixture/workspaces")).json() }
    export async function correlationRequest(user, path, init) {
      if (["/budget-plans", "/saved-forecasts"].some(prefix => path.startsWith(prefix))) return (await fetch("/fixture" + path, init)).json()
      return { datasets: [{ dataset_id: 1, dataset_label: "Shop sales", date_columns: ["date"],
        metrics: ["revenue", "spend", "other_spend", "promotions"].map(key => ({ metric_key: key, label: key, unit: "currency", aggregation: "sum" })) }], next_offset: null }
    }`,
}

test("Forecast interventions, saved forecasts, and spending-test workspace isolation", { timeout: 55_000 }, async () => {
  const bundle = await build({
    bundle: true, write: false, platform: "browser", jsx: "automatic", tsconfig: web + "tsconfig.json",
    stdin: { resolveDir: web, loader: "tsx", contents: `
      import { createRoot } from "react-dom/client";
      import { useState } from "react";
      import BudgetPlannerPage from "./app/dashboard/budget-planner/page";
      import ForecastsPage from "./app/dashboard/reports/forecasts/page";
      import { ForecastNextStep } from "./features/dashboard/components/forecast-next-step";
      import { RecommendationCard } from "./features/dashboard/components/recommendation-card";
      import { spendingTestRecommendation } from "./features/budget-planner/spending-test-recommendation";
      import { setActiveWorkspaceId } from "./lib/workspace-context";
      window.switchWorkspace = () => setActiveWorkspaceId("owner", "other-workspace");
      const forecast = { dataset_id: 1, file_name: "Shop sales", dimension_filter: {column: "store", values: ["North", "South"]},
        forecast: { value_column: "revenue", date_column: "date", forecast_periods: ["2026-12-21", "2026-12-28"], forecast: [1102.1, 1110] } };
      const readOnly = new URLSearchParams(location.search).has("readonly");
      if (readOnly) forecast.forecast.value_column = "inventory";
      function ForecastFixture() {
        const [result, setResult] = useState(null);
        return <><section aria-label="Recommendation">
          {result ? <RecommendationCard {...spendingTestRecommendation(result)} source="Spending test estimate" /> : <p>Forecast only</p>}
          </section><ForecastNextStep data={forecast} grouping="weekly" aggregation="sum" userId="owner" workspaceId="owner"
            canDecide={!readOnly} canManage={!readOnly} useWeeklyTotals={()=>{}} completedSpendingTest={result} onSpendingTestResult={setResult} /></>;
      }
      createRoot(document.querySelector("#root")).render(location.pathname === "/forecast-actions" ? <ForecastFixture /> : location.pathname === "/business-analysis/forecasts" ? <ForecastsPage /> : <BudgetPlannerPage />);
    ` },
    plugins: [{ name: "budget-fixtures", setup(builder) {
      builder.onResolve({ filter: /.*/ }, args => args.path in fixtureModules ? { path: args.path, namespace: "fixture" } : null)
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ contents: fixtureModules[args.path], loader: "tsx", resolveDir: web }))
    } }],
  })
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined })
  let releaseAccess
  try {
    const page = await browser.newPage({ timezoneId: "America/Halifax" })
    await page.clock.setFixedTime(new Date("2026-12-15T02:21:00Z"))
    page.setDefaultTimeout(5_000)
    const errors = []
    page.on("pageerror", error => errors.push(error.message))
    let accessGate, planLoads = 0, budgetJobs = 0
    let dateWindow = { first_monday: "2026-12-21", last_monday: "2027-01-11", timezone: "UTC" }
    let decision, spendingPreview, spendingDecision, mixedPlan
    let savedForecast, forecastRuns = 0
    const forecastNextStep = "When the week of Dec 21 to 27, 2026 ends, compare the actual revenue with the forecast of 1,102.1."
    const forecastResponse = { dataset_id: 1, file_name: "Shop sales", historical: [{ date: "2026-12-07", revenue: 1000 }],
      forecast: { value_column: "revenue", date_column: "date", forecast_periods: ["2026-12-21"], forecast: [1102.1],
        recommendation: { title: "Forecast only", reason: forecastNextStep, confidence: "low" },
        ai_analysis: { source: "rules", summary: "The last forecast is higher than the latest actual.", confidence: "low", risks: [], recommendations: [forecastNextStep] } } }
    const base = "https://decisionate.test"
    const holdAccess = () => { accessGate = new Promise(resolve => { releaseAccess = resolve }) }
    await page.route(`${base}/**`, async route => {
      switch (new URL(route.request().url()).pathname) {
        case "/fixture.js": return route.fulfill({ contentType: "application/javascript", body: bundle.outputFiles[0].text })
        case "/fixture/workspaces":
          await accessGate
          return route.fulfill({ json: [{ owner_user_id: "owner", role: "owner" }, { owner_user_id: "other-workspace", role: "member" }] })
        case "/fixture/forecast":
          forecastRuns++
          assert.equal(new URL(route.request().url()).searchParams.get("save"), "true")
          return route.fulfill({ json: { ...forecastResponse, save_token: "forecast-preview" } })
        case "/fixture/saved-forecasts":
          if (route.request().method() === "POST") {
            const body = route.request().postDataJSON()
            assert.deepEqual(body, { name: "December revenue outlook", preview_token: "forecast-preview", spending_job_id: "budget-job" })
            const entry = { forecast_id: "saved-december", name: body.name, created_at: "2026-12-16T20:45:00Z" }
            savedForecast = { ...entry, forecast: forecastResponse, spending_test: spendingPreview,
              setup: { aggregation: "weekly", aggregation_type: "sum", period_filter: "all", start_date: null, seasonal_business: false } }
            return route.fulfill({ json: entry })
          }
          return route.fulfill({ json: { forecasts: savedForecast ? [savedForecast] : [], next_offset: null } })
        case "/fixture/saved-forecasts/saved-december":
          return route.fulfill({ json: savedForecast })
        case "/fixture/budget-plans":
          planLoads++
          return route.fulfill({ json: { plans: mixedPlan ? [{ plan_id: "mixed", name: "Mixed records", created_at: "2026-12-15" }] : [], next_offset: null } })
        case "/fixture/budget-plans/mixed":
          return route.fulfill({ json: mixedPlan })
        case "/fixture/budget-plans/date-window":
          return route.fulfill({ json: dateWindow })
        case "/fixture/budget-plans/jobs": {
          budgetJobs++
          const definition = route.request().postDataJSON()
          const firstSpend = Math.floor((definition.budget ?? 0) * 50) / 100
          const secondSpend = Math.round(((definition.budget ?? 0) - firstSpend) * 100) / 100
          spendingPreview = { status: "ready", definition, outcome: { label: "revenue" }, checks: [], limitations: [],
            allocations: [{name: definition.options[0].name, current: firstSpend, suggested: firstSpend + 100},
              {name: definition.options[1]?.name, current: secondSpend, suggested: secondSpend - 100}], estimate: { additional_result: 195.3, lower: 190, upper: 200, usual_result: 1104.7, suggested_result: 1300 } }
          if (definition.mode === "extra_spending") Object.assign(spendingPreview, { allocations: [], usual_result: 1104.7, recommended_option: "Workshops", recommended_increase_pct: 5,
            scenarios: [
              { name: "Workshops", increase_pct: 5, current: 160, extra: 8, suggested: 168, suggested_result: 1200, additional_result: 95.3, lower: 94, upper: 97, reason: null, contribution_after_cost: null },
              { name: "Workshops", increase_pct: 10, current: 160, extra: 16, suggested: 176, suggested_result: 1280, additional_result: 175.3, lower: 174, upper: 177, reason: null, contribution_after_cost: null },
              { name: "Workshops", increase_pct: 20, current: 160, extra: 32, suggested: 192, suggested_result: null, additional_result: null, lower: null, upper: null, reason: "Not supported: above the highest observed weekly spend.", contribution_after_cost: null },
            ] })
          if (definition.mode === "extra_spending") {
            const projection = (total, spend) => ({ total, unallocated: { amount: 800, percent: 800 / total * 100 },
              expenses: [{ name: "Workshops", spend, amount: total - 800, percent: (total - 800) / total * 100 }] })
            spendingPreview.result_breakdown = { status: "ready", basis: "modeled_components", weeks: 1,
              usual: projection(1104.7, 160), suggested: projection(1200, 168), additional_result: 95.3,
              scenario_projections: [
                { name: "Workshops", increase_pct: 5, projection: projection(1200, 168) },
                { name: "Workshops", increase_pct: 10, projection: projection(1280, 176) },
              ] }
          }
          return route.fulfill({ json: { job_id: "budget-job" } })
        }
        case "/fixture/budget-plans/jobs/budget-job":
          return route.fulfill({ json: { status: "succeeded", result: spendingPreview } })
        case "/fixture/budget-plans/jobs/budget-job/save":
          return route.fulfill({ json: { ...spendingPreview, plan_id: "budget-plan" } })
        case "/fixture/budget-plans/budget-plan/decision":
          spendingDecision = route.request().postDataJSON()
          return route.fulfill({ json: { decision_id: 43 } })
        case "/fixture/decisions":
          decision = route.request().postDataJSON()
          assert.ok(route.request().headers()["idempotency-key"])
          return route.fulfill({ json: { id: 42 } })
        default: return route.fulfill({ contentType: "text/html", body: '<!doctype html><main id="root"></main><script src="/fixture.js"></script>' })
      }
    })
    await page.goto(`${base}/forecast-actions?dataset=1`)
    await page.getByLabel("Weekly goal for revenue").fill("2000")
    await page.getByText(/You need 897\.9 more to reach your goal of 2,000/).waitFor()
    await page.getByRole("button", { name: "Create a decision from this forecast" }).click()
    const action = page.getByRole("form", { name: "Decision action" })
    assert.match(await action.getByLabel("What result do you want?").inputValue(), /2,000/)
    await action.getByLabel("What will you change?").fill("Offer Saturday pickup.")
    await action.getByRole("button", { name: "Create decision" }).click()
    await page.getByRole("link", { name: "Open decision" }).waitFor()
    assert.equal(await page.getByRole("link", { name: "Open decision" }).getAttribute("href"), "/decisions/42")
    assert.equal(decision.dataset_id, 1)
    assert.equal(decision.metric_column, "revenue")
    assert.match(decision.recommendation_text, /store: North, South/)
    assert.ok(decision.review_date > decision.planned_start_date)
    const removedTests = page.getByRole("button", { name: /test a cash scenario|test a different split/i })
    assert.equal(await removedTests.count(), 0)
    const budget = page.getByRole("region", { name: "Spending test", exact: true })
    const recommendation = page.getByRole("region", { name: "Recommendation" })
    await page.getByLabel("Weekly goal for revenue").fill("1200")
    await page.getByRole("button", { name: "Test extra spending" }).click()
    assert.equal(await budget.getByLabel(/result goal|maximum extra spend/i).count(), 0)
    const latestGap = page.getByText(/You need 97\.9 more to reach your goal of 1,200/)
    await latestGap.waitFor()
    assert.equal(await budget.getByLabel("Planning weeks").inputValue(), "1")
    await budget.getByLabel("Planning weeks").fill("2")
    await latestGap.waitFor({ state: "hidden" })
    await budget.getByLabel("Planning weeks").fill("1")
    await budget.getByLabel("Starts on Monday").fill("2026-12-28")
    await page.getByText(/2026-12-28: 1,110\. You need 90 more to reach your goal of 1,200/).waitFor()
    await budget.getByLabel("Starts on Monday").fill("2026-12-21")
    await latestGap.waitFor()
    const records = budget.getByRole("combobox", { name: "Records contain", exact: true })
    assert.equal(await budget.getByRole("combobox", { name: /records contain/i }).count(), 1)
    assert.deepEqual(await records.locator("option").allTextContents(), ["Daily totals", "Complete weekly totals (Monday dates)"])
    await records.selectOption("weekly")
    await budget.getByLabel("Option 1 name").fill("Workshops")
    await budget.getByRole("combobox", { name: "Workshops dataset" }).click()
    await budget.getByRole("option", { name: "Shop sales" }).click()
    await budget.getByLabel("Spending metric").selectOption("spend")
    assert.equal(await budget.getByRole("combobox", { name: /records contain/i }).count(), 1)
    await budget.getByRole("checkbox", { name: /spending options do not overlap/ }).check()
    await budget.getByRole("checkbox", { name: /considered other influences/ }).check()
    await budget.getByRole("button", { name: "Preview budget" }).click()
    await budget.getByText(/Test an extra .*8.00 on Workshops/).waitFor()
    for (const pct of [5, 10, 20]) await budget.getByRole("cell", { name: `${pct}%`, exact: true }).waitFor()
    assert.equal(await budget.getByRole("row").filter({ has: page.getByRole("cell", { name: "20%", exact: true }) }).getByText("Not estimated", { exact: true }).count(), 3)
    await recommendation.getByRole("heading", { name: /Test an extra .*8.00 on Workshops/ }).waitFor()
    assert.match(await recommendation.innerText(), /1,200 revenue.*1,104\.7 revenue/)
    assert.ok(await latestGap.isVisible())
    assert.equal(spendingPreview.definition.outcome_goal, 1200)
    assert.deepEqual(spendingPreview.definition.outcome.dimension_filter.values, ["North", "South"])
    assert.equal(spendingPreview.definition.mode, "extra_spending")
    assert.equal(spendingPreview.definition.options.length, 1)
    assert.equal(spendingPreview.definition.budget, undefined)
    assert.equal(spendingPreview.definition.outcome.data_grain, "weekly")
    assert.equal(spendingPreview.definition.options[0].data_grain, "weekly")
    mixedPlan = { ...spendingPreview, plan_id: "mixed", definition: { ...spendingPreview.definition,
      start_date: "2026-12-28", outcome: { ...spendingPreview.definition.outcome, data_grain: "daily" } } }
    await budget.getByRole("button", { name: "Create Decision" }).click()
    await budget.getByRole("form", { name: "Spending test decision" }).getByRole("button", { name: "Create Decision" }).click()
    await budget.getByRole("link", { name: "Open decision" }).waitFor()
    assert.match(spendingDecision.action, /Increase Workshops by .*8\.00 to .*168\.00/)
    assert.match(spendingDecision.expected_outcome, /modeled result of 1,200/)
    await budget.getByRole("button", { name: "Edit setup" }).click()
    await budget.getByLabel("Planning weeks").fill("2")
    await recommendation.getByText("Forecast only").waitFor()
    await page.goto(`${base}/forecast-actions?readonly`)
    await recommendation.getByText("Forecast only").waitFor()
    assert.equal(await page.getByRole("region", { name: "Plan your next move" }).count(), 0)

    await page.goto(`${base}/business-analysis/forecasts`)
    await page.getByRole("heading", { name: "Forecast setup" }).waitFor()
    assert.equal(await page.getByRole("link", { name: "View forecast chart" }).count(), 0)
    await page.goto(`${base}/business-analysis/forecasts?dataset=1`)
    await page.locator('nav a[aria-current="page"][href="/business-analysis/forecasts"]').waitFor({ state: "attached" })
    await page.getByRole("button", { name: "Use weekly totals to test a goal" }).click()
    const forecastOnly = page.getByRole("region", { name: "Forecast recommendation" })
    const testRecommendation = page.getByRole("region", { name: "Spending test recommendation" })
    const chartHeading = page.getByRole("heading", { name: "Forecast Trend" })
    const chartLink = page.getByRole("link", { name: "View forecast chart" })
    await chartLink.click()
    assert.equal(new URL(page.url()).hash, "#forecast-trend")
    assert.equal(await page.locator("#forecast-trend").evaluate(node => document.activeElement === node), true)
    const assertBelow = async (below, above) => {
      await below.waitFor()
      const lower = await below.boundingBox(), upper = await above.boundingBox()
      assert.ok(lower && upper && lower.y >= upper.y + upper.height)
    }
    await assertBelow(forecastOnly, chartHeading)
    await assertBelow(forecastOnly, page.getByRole("region", { name: "Plan your next move" }))
    const history = page.getByRole("region", { name: "Forecast history" })
    const save = page.getByRole("region", { name: "Save forecast", exact: true })
    await assertBelow(save, forecastOnly)
    assert.equal(await history.getByRole("button", { name: /Save forecast/ }).count(), 0)
    await save.getByRole("button", { name: "Save forecast", exact: true }).click()
    await save.getByLabel("Forecast name").waitFor()
    await save.getByRole("button", { name: "Cancel" }).click()
    await page.getByText("Next step:", { exact: true }).waitFor()
    assert.equal(await page.getByText(forecastNextStep).count(), 1)
    await page.getByText("Revenue: the latest actual was 1,000. The last forecast period is estimated at 1,102.1 (10.2% higher).").waitFor()
    assert.equal(await testRecommendation.count(), 0)
    await page.getByLabel("Weekly goal for revenue").waitFor()
    assert.equal(await removedTests.count(), 0)
    await page.getByRole("button", { name: "Test extra spending" }).click()
    assert.equal(await budget.getByLabel(/result goal|maximum extra spend/i).count(), 0)
    await budget.getByLabel("Option 1 name").fill("Workshops")
    await budget.getByRole("combobox", { name: "Workshops dataset" }).click()
    await budget.getByRole("option", { name: "Shop sales" }).click()
    await budget.getByLabel("Spending metric").selectOption("spend")
    await budget.getByRole("checkbox", { name: /spending options do not overlap/ }).check()
    await budget.getByRole("checkbox", { name: /considered other influences/ }).check()
    await budget.getByRole("button", { name: "Preview budget" }).click()
    await testRecommendation.getByRole("heading", { name: /Test an extra .*8.00 on Workshops/ }).waitFor()
    assert.equal(spendingPreview.definition.outcome_goal, undefined)
    await assertBelow(testRecommendation, budget)
    assert.equal(await forecastOnly.count(), 0)
    const breakdown = budget.getByRole("region", { name: "Modeled spending result breakdown" })
    assert.equal(await breakdown.count(), 0)
    await budget.getByText("Detailed expense breakdown", { exact: true }).click()
    await breakdown.getByText("800 (66.7%)", { exact: true }).waitFor()
    assert.ok(await breakdown.getByText("Not attributed to selected expenses", { exact: true }).isVisible())
    assert.equal(await breakdown.getByText("Reference spend", { exact: true }).count(), 0)
    await breakdown.getByLabel("Compare expense breakdown for").selectOption({ label: "Workshops +10%" })
    await breakdown.getByText("800 (62.5%)", { exact: true }).waitFor()
    assert.doesNotMatch(await testRecommendation.innerText(), /unallocated result|66\.7%/)
    await budget.getByRole("button", { name: "Close spending test" }).click()
    await page.getByText("Review completed spending test", { exact: true }).click()
    await page.getByText("Detailed expense breakdown", { exact: true }).click()
    await page.getByRole("region", { name: "Modeled spending result breakdown" }).getByText("800 (66.7%)", { exact: true }).waitFor()
    await assertBelow(save, testRecommendation)
    await save.getByRole("button", { name: "Save forecast with spending test" }).click()
    await save.getByLabel("Forecast name").fill("December revenue outlook")
    await save.getByRole("button", { name: "Save forecast and spending test" }).click()
    await save.getByText("Forecast and spending test saved.").waitFor()
    await history.getByRole("combobox", { name: "Saved forecasts" }).click()
    await history.getByRole("option", { name: /December revenue outlook/ }).waitFor()
    const runsBeforeOpen = forecastRuns
    await page.goto(`${base}/business-analysis/forecasts`)
    await history.getByRole("combobox", { name: "Saved forecasts" }).click()
    await history.getByRole("option", { name: /December revenue outlook/ }).click()
    await page.getByRole("heading", { name: "December revenue outlook" }).waitFor()
    await page.getByRole("heading", { name: "Forecast Trend" }).waitFor()
    await chartLink.click()
    assert.equal(new URL(page.url()).hash, "#forecast-trend")
    const savedTest = page.getByRole("region", { name: "Saved spending test" })
    await savedTest.getByText("Spending test to consider").waitFor()
    const savedBreakdown = savedTest.getByRole("region", { name: "Modeled spending result breakdown" })
    await savedTest.getByText("Detailed expense breakdown", { exact: true }).click()
    await savedBreakdown.getByLabel("Compare expense breakdown for").selectOption({ label: "Workshops +10%" })
    await savedBreakdown.getByText("800 (62.5%)", { exact: true }).waitFor()
    await assertBelow(testRecommendation, savedTest)
    assert.equal(await save.count(), 0)
    assert.equal(forecastRuns, runsBeforeOpen, "opening saved history must not rerun a forecast")
    await history.getByRole("button", { name: "Back to forecast setup" }).click()
    await page.getByRole("heading", { name: "Forecast setup" }).waitFor()

    await page.goto(`${base}/budget-planner`)
    await page.getByLabel("Plan name").fill("Holiday test")
    await page.waitForFunction(() => document.querySelector('input[type="date"]')?.value === "2026-12-21")
    assert.equal(await page.getByLabel("Starts on Monday").getAttribute("min"), "2026-12-21")
    await page.getByLabel("Total budget").fill("8792.53")
    await page.getByLabel("Currency").selectOption("USD")
    await page.getByLabel("Planning weeks").fill("6")
    await page.getByLabel("Option 1 name").fill("Search ads")
    await page.getByText("Spending limits for Search ads (optional)", { exact: true }).click()
    await page.getByLabel("Minimum spending for Search ads", { exact: true }).fill("3000")
    await page.getByLabel("Maximum spending for Search ads", { exact: true }).fill("5000")
    await page.getByText("Spending limits for Option 2 (optional)", { exact: true }).click()
    assert.equal(await page.getByLabel("Minimum spending for Option 2", { exact: true }).inputValue(), "")
    assert.equal(await page.getByLabel("Maximum spending for Option 2", { exact: true }).inputValue(), "")
    await page.getByRole("combobox", { name: "Outcome dataset" }).click()
    await page.getByRole("option", { name: "Shop sales" }).click()
    await page.getByLabel("Result metric").selectOption("revenue")
    const confirmation = page.getByRole("checkbox", { name: "These spending options do not overlap.", exact: true })
    await confirmation.check()

    holdAccess()
    await Promise.all([page.waitForRequest(`${base}/fixture/workspaces`), page.evaluate(() => window.dispatchEvent(new Event("focus")))])
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.equal(await page.getByText("Loading workspace...", { exact: true }).count(), 0)
    assert.equal(await page.getByLabel("Plan name").inputValue(), "Holiday test")
    assert.equal(await page.getByLabel("Total budget").inputValue(), "8792.53")
    assert.equal(await page.getByLabel("Currency").inputValue(), "USD")
    assert.equal(await page.getByLabel("Planning weeks").inputValue(), "6")
    assert.equal(await page.getByLabel("Option 1 name").inputValue(), "Search ads")
    assert.equal(await page.getByLabel("Result metric").inputValue(), "revenue")
    assert.ok(await confirmation.isChecked())
    await Promise.all([page.waitForResponse(`${base}/fixture/workspaces`), releaseAccess()])
    assert.equal(await page.getByLabel("Plan name").inputValue(), "Holiday test")
    assert.equal(planLoads, 1)

    for (const name of ["Search ads", "Option 2"]) {
      await page.getByRole("combobox", { name: `${name} dataset` }).click()
      await page.getByRole("option", { name: "Shop sales" }).click()
    }
    await page.getByLabel("Spending metric").nth(0).selectOption("spend")
    await page.getByLabel("Spending metric").nth(1).selectOption("other_spend")
    const preview = page.getByRole("button", { name: "Preview budget" })
    const influences = page.getByRole("checkbox", { name: /considered other influences/ })
    const previousJobs = budgetJobs
    assert.ok(await preview.isDisabled())
    await confirmation.uncheck()
    assert.ok(await preview.isDisabled())
    await influences.check()
    assert.ok(await preview.isDisabled())
    await confirmation.check()
    assert.ok(await preview.isEnabled())
    assert.equal(budgetJobs, previousJobs)
    dateWindow = { ...dateWindow, first_monday: "2026-12-28", last_monday: "2027-01-18" }
    await page.getByRole("button", { name: "Preview budget" }).click()
    await page.getByText("Choose a Monday from 2026-12-28 through 2027-01-18 (UTC).").waitFor()
    assert.equal(budgetJobs, previousJobs)
    assert.equal(await page.getByLabel("Starts on Monday").inputValue(), "2026-12-21")
    assert.equal(await page.getByLabel("Total budget").inputValue(), "8792.53")
    await page.getByLabel("Starts on Monday").fill("2026-12-28")
    await page.getByRole("button", { name: "Preview budget" }).click()
    await page.getByText("Estimated additional revenue").waitFor()
    await page.getByRole("region", { name: "Recommended spending test" }).getByText(/Move .*100.00 from Option 2 to Search ads/).waitFor()
    assert.equal(await page.getByRole("region", { name: "Modeled spending result breakdown" }).count(), 0)
    assert.equal(spendingPreview.definition.start_date, "2026-12-28")
    assert.equal(spendingPreview.definition.options[0].minimum, 3000)
    assert.equal(spendingPreview.definition.options[0].maximum, 5000)
    assert.equal(spendingPreview.definition.options[1].minimum, undefined)
    await page.getByRole("combobox", { name: "Saved plans" }).click()
    await page.getByRole("option", { name: /Mixed records/ }).click()
    await page.getByText(/Test an extra .*8.00 on Workshops/).waitFor()
    await page.getByRole("button", { name: "1. Set up budget" }).click()
    const savedFormat = page.getByRole("combobox", { name: "Records contain", exact: true })
    assert.equal(await savedFormat.inputValue(), "")
    assert.equal(await page.getByRole("combobox", { name: /records contain/i }).count(), 1)
    await page.getByText("Choose one record format for all sources before previewing.").waitFor()
    assert.ok(await page.getByRole("button", { name: "Refresh preview" }).isDisabled())
    await savedFormat.selectOption("weekly")
    await preview.click()
    await page.getByText(/Test an extra .*8.00 on Workshops/).waitFor()
    assert.equal(spendingPreview.definition.outcome.data_grain, "weekly")
    assert.equal(spendingPreview.definition.options[0].data_grain, "weekly")

    holdAccess()
    await page.evaluate(() => window.switchWorkspace())
    await page.getByRole("status").filter({ hasText: "Loading workspace..." }).waitFor()
    assert.equal(await page.getByLabel("Plan name").count(), 0)
    releaseAccess()
    await page.getByLabel("Plan name").waitFor()
    assert.equal(await page.getByLabel("Total budget").inputValue(), "")
    assert.equal(await page.getByLabel("Currency").inputValue(), "CAD")
    assert.ok(!(await confirmation.isChecked()))
    assert.deepEqual(errors, [])
  } finally {
    releaseAccess?.()
    await browser.close()
  }
})
