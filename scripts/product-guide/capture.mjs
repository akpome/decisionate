// Capture real workspace components with isolated practice fixtures. No network
// traffic leaves the browser: no Clerk accounts, connector calls or email sends.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdir, readFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { fileURLToPath } from "node:url"

const web = fileURLToPath(new URL("../../apps/web/", import.meta.url))
const require = createRequire(web + "package.json")
const { build } = require("esbuild")
const { chromium } = require("playwright-core")
const postcss = require("postcss")
const tailwind = require("@tailwindcss/postcss")
const { parse } = require("papaparse")
const origin = "https://practice.test"
const output = fileURLToPath(new URL("./screens/", import.meta.url))
const apiRoot = fileURLToPath(new URL("../../apps/api/", import.meta.url))
const python = process.env.GUIDE_PYTHON || apiRoot + ".venv/bin/python"
const library = require(web + "features/support/practice-library.generated.json")
const registry = require("../../docs/knowledge-base/connector-catalog.json")
const owner = { country: "Canada", owner_user_id: "practice-owner", organization_name: "Decisionate Practice", role: "owner" }
const windowDates = { start: "2026-11-23", end: "2026-11-29" }
const practiceWeek = `Monday-${windowDates.start}`
const dates = { start: "2024-01-01", end: windowDates.end }
const files = [
  ["square-store-daily.csv", "date", ["orders", "net_sales"], ["branch"]],
  ["search-console-daily.csv", "date", ["clicks"], []],
  ["google-analytics-daily.csv", "date", ["sessions"], []],
  ["sales-by-channel.csv", "date", ["net_sales", "spend"], ["channel"]],
  ["quickbooks-product-margin.csv", "date", ["net_sales", "inventory_cost", "fulfillment_cost"], ["product"]],
  ["square-customer-purchases.csv", "date", ["net_sales"], ["customer_id", "order_id"]],
  ["hubspot-enquiry-cohorts.csv", "date", ["enquiry_leads", "quoted_leads", "closed_orders"], ["lead_source"]],
  ["xero-cash-schedule.csv", "expected_payment_date", ["expected_revenue", "expected_expenses"], []],
  ["square-product-lines.csv", "date", ["quantity", "net_sales"], ["sku", "product_name", "currency"]],
  ["shopify-product-lines.csv", "date", ["quantity", "net_sales"], ["sku", "product_name", "currency"]],
  [`weekly-shop-targets-${practiceWeek}.csv`, "date", ["orders", "net_sales"], []],
  [`service-budget-allocation-weekly-${practiceWeek}.csv`, "date", ["service_orders", "workshop_spend", "partner_spend"], []],
  [`repair-shop-overtime-weekly-${practiceWeek}.csv`, "date", ["service_orders", "overtime_spend"], []],
  ["service-tickets.csv", "date", ["tickets_quantity"], ["team"]],
  ["north-shop-door-counts.csv", "date", ["store_visits"], []],
  ["lightspeed-x-north-orders.csv", "date", ["orders"], []],
  ["north-shop-staff-hours.csv", "date", ["staff_hours_quantity"], []],
  ["north-shop-staffing-orders.csv", "date", ["orders"], []],
  ["lightspeed-r-lake-orders.csv", "date", ["orders"], []],
  ["shopify-daily.csv", "date", ["orders", "net_sales"], []],
  ["shopify-product-sku-aliases.csv", "date", ["quantity", "net_sales"], ["sku", "product_name", "currency"]],
  ["paid-social-sales.csv", "date", ["net_sales"], []],
  ["paid-search-sales.csv", "date", ["net_sales"], []],
  ["meta-ads-daily.csv", "date_start", ["spend"], []],
  ["google-ads-daily.csv", "date", ["cost"], []],
  [`weekly-shop-economics-history-${practiceWeek}.csv`, "date", ["orders", "net_sales", "inventory_cost", "ad_spend", "enquiry_leads"], []],
  [`attribution-sales-${practiceWeek}.csv`, "date", ["net_sales"], []],
  [`attribution-spend-${practiceWeek}.csv`, "date", ["search_spend", "social_spend"], []],
  [`weekly-shop-forecast-${practiceWeek}.csv`, "date", ["orders", "net_sales"], []],
  ["new-shop-purchases.csv", "date", ["orders"], ["customer_id", "order_id"]],
]
const packs = new Map(library.guides.flatMap(guide => (guide.files ?? []).map(file => [file, guide.id])))
const sampleFilename = filename => filename.replace(`-${practiceWeek}.csv`, ".csv")
const records = new Map(await Promise.all(files.map(async ([filename, date], index) => {
  const raw = await readFile(web + "public" + library.assetBase + sampleFilename(filename), "utf8")
  const { data, meta } = parse(raw, { header: true, skipEmptyLines: true })
  const observed = data.map(row => row[date]).sort()
  assert.ok(observed[0] && observed.at(-1), filename)
  return [index + 1, { data, columns: meta.fields, range: { start: observed[0], end: observed.at(-1) } }]
})))
const metric = (metric_key, dataset_id) => ({
  dataset_id, metric_key, label: metric_key.replaceAll("_", " "), aggregation: "sum",
  unit: /sales|spend|cost|revenue|expenses/.test(metric_key) ? "currency" : "count",
  currency: /sales|spend|cost|revenue|expenses/.test(metric_key) ? "CAD" : null,
})
const catalog = files.map(([dataset_label, date, columns, dimensions], index) => ({
  dataset_id: index + 1, dataset_label, connector: "csv",
  date_columns: [date], default_date_column: date, availability: { [date]: records.get(index + 1).range },
  numeric_columns: columns, dimension_columns: dimensions, columns: records.get(index + 1).columns,
  metrics: columns.map(column => metric(column, index + 1)),
}))
const datasets = catalog.map(item => ({
  id: item.dataset_id, file_name: item.dataset_label, source_type: "csv", row_count: records.get(item.dataset_id).data.length,
  column_count: item.columns.length, columns: item.columns, numeric_columns: item.numeric_columns,
  created_at: "2026-11-29T00:00:00Z",
}))
const squareRows = records.get(1).data.map(row => ({ ...row, orders: Number(row.orders), net_sales: Number(row.net_sales) }))
function calculate(kind, definition, datasetsForRun) {
  return JSON.parse(execFileSync(python, ["-B", fileURLToPath(new URL("capture_result.py", import.meta.url))], {
    input: JSON.stringify({ definition, kind, datasets: datasetsForRun }), env: { ...process.env, PYTHONPATH: apiRoot, AI_PROVIDER: "" },
    maxBuffer: 12 * 1024 * 1024, timeout: 60_000,
  }))
}
const stubs = {
  "@clerk/nextjs": `
    const user = { id: "practice-owner", fullName: "Practice Owner", primaryEmailAddress: { emailAddress: "practice@example.test" } }
    export const useAuth = () => ({ isLoaded: true, isSignedIn: true, userId: user.id })
    export const useUser = () => ({ isLoaded: true, isSignedIn: true, user })
    export const useClerk = () => ({})
    export const UserButton = () => null
  `,
  "next/dynamic": `
    import { lazy, Suspense } from "react"
    export default function dynamic(load) {
      const View = lazy(async () => {
        const module = await load()
        return { default: module.default ?? module }
      })
      return function DynamicView(props) { return <Suspense fallback={null}><View {...props} /></Suspense> }
    }
  `,
  "next/link": "export default function Link(props) { return <a {...props} /> }",
  "next/image": "export default function Image(props) { return <img {...props} /> }",
  "next/navigation": `
    const router = { push: path => location.assign(path), replace: path => {
      if (["/datasets/merge", "/datasets/join", "/datasets/entity-matching"].includes(location.pathname)) location.replace(path)
      else history.replaceState(null, "", path)
    } }
    export const useRouter = () => router
    export const usePathname = () => location.pathname
    export const useSearchParams = () => new URLSearchParams(location.search)
    export const useParams = () => ({ id: location.pathname.split("/").at(-1) })
  `,
}
const bundle = await build({
  bundle: true, write: false, outdir: output, platform: "browser", jsx: "automatic", tsconfig: web + "tsconfig.json",
  define: { "process.env": JSON.stringify({ NEXT_PUBLIC_API_URL: origin + "/fixture-api" }) },
  stdin: { resolveDir: web, loader: "tsx", contents: `
    import { createRoot } from "react-dom/client"
    import { ReportWorkspace } from "./features/reports/report-workspace"
    import { PerformanceWorkspace } from "./features/performance/performance-workspace"
    import { BudgetPlanner } from "./features/budget-planner/budget-planner"
    import { WeeklyEmailSettings } from "./features/alerts/weekly-email-settings"
    import { SampleDatasets } from "./features/datasets/components/sample-datasets"
    import Relationships from "./app/dashboard/relationships/page"
    import EntityMatching from "./app/dashboard/datasets/entity-matching/page"
    import DatasetDetails from "./app/dashboard/datasets/[id]/page"
    import { DatasetJoinWorkspace } from "./features/datasets/components/dataset-join-workspace"
    import Connections from "./app/dashboard/connections/page"
    import Dashboards from "./app/dashboard/dashboards/page"
    import Dashboard from "./app/dashboard/page"
    import Forecasts from "./app/dashboard/reports/forecasts/page"
    import Decisions from "./app/dashboard/decisions/page"
    import Help from "./app/dashboard/help/page"
    const props = { defaultCurrency: "CAD", userId: "practice-owner", canManage: true, canSave: true, canDecide: true, canEditDecisions: true }
    const path = location.pathname
    const standalone = {
      "/datasets": <SampleDatasets datasets={[]} canAdd onAdd={() => {}} />,
      "/dashboards": <Dashboards />,
      "/dashboard": <Dashboard />,
      "/relationships": <Relationships />,
      "/datasets/entity-matching": <EntityMatching />,
      "/datasets/join": <DatasetJoinWorkspace fromId={Number(new URLSearchParams(location.search).get("from")) || undefined} />,
      "/datasets/merge": <DatasetJoinWorkspace mode="merge" fromId={Number(new URLSearchParams(location.search).get("from")) || undefined} />,
      "/datasets/99": <DatasetDetails />,
      "/datasets/98": <DatasetDetails />,
      "/datasets/97": <DatasetDetails />,
      "/connections": <Connections />,
      "/decisions": <Decisions />,
      "/help": <Help />,
      "/business-analysis/forecasts": <Forecasts />,
      "/budget-planner": <BudgetPlanner {...props} />,
      "/weekly-reports": <ReportWorkspace {...props} weekly />,
      "/alerts": <WeeklyEmailSettings {...props} />,
      "/business-analysis": <ReportWorkspace {...props} />,
      "/business-impact": <ReportWorkspace {...props} impactPage />,
    }
    const kinds = { returns: "return", profitability: "profit", "cash-flow": "cashflow", "product-sales": "product_sales", retention: "retention", conversion: "conversion" }
    createRoot(document.querySelector("#root")).render(standalone[path] ??
      <PerformanceWorkspace {...props} kind={kinds[path.split("/").at(-1)]} />)
  ` },
  plugins: [{ name: "guide-fixtures", setup(builder) {
    builder.onResolve({ filter: /.*/ }, args => Object.hasOwn(stubs, args.path) ? { path: args.path, namespace: "fixture" } : null)
    builder.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ contents: stubs[args.path], loader: "tsx", resolveDir: web }))
  } }],
})
const script = bundle.outputFiles.find(file => file.path.endsWith(".js"))
const bundleCss = bundle.outputFiles.find(file => file.path.endsWith(".css"))
const cssFile = web + "app/globals.css"
const css = (await postcss([tailwind({ base: web })]).process(await readFile(cssFile, "utf8"), { from: cssFile })).css
const chrome = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined })
await mkdir(output, { recursive: true })
const page = await chrome.newPage({ viewport: { width: 1200, height: 680 }, colorScheme: "light" })
const pageErrors = []
const jobResults = new Map()
const savedPerformanceReports = new Map()
const forecastPreviews = new Map()
let savedForecast
const mergedDatasets = new Map()
let linkedDashboard
let joinedDataset
let businessFixture
let practiceConnection
const reference = (dataset_id, metric_key) => ({ dataset_id, metric_key, date_column: "date", aggregation: "sum" })
const reviewDecision = { id: 7, title: "Add staff at North Shop", action: "Add staff at North Shop", status: "planned", recommendation_context: "{}" }
const outcome = reference(18, "orders")
const readiness = { status: "ready", reason: "Review the date, comparison and matching records before assessing impact." }
page.on("pageerror", error => pageErrors.push(error.message))
page.setDefaultTimeout(20_000)
await page.clock.setFixedTime(new Date("2026-11-30T12:00:00Z"))
await page.route("**/*", async route => {
  const url = new URL(route.request().url())
  if (url.origin !== origin) return route.abort()
  const path = url.pathname
  if (path === "/fixture.js") return route.fulfill({ contentType: "application/javascript", body: script.text })
  if (path === "/fixture.css") return route.fulfill({ contentType: "text/css", body: css + (bundleCss?.text ?? "") })
  if (!path.startsWith("/fixture-api/")) {
    if (/\.(?:png|svg|webp)$/.test(path)) return route.fulfill({ path: resolve(web + "public", "." + path) }).catch(() => route.fulfill({ status: 404 }))
    return route.fulfill({ contentType: "text/html", body: '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/fixture.css"><main id="root" class="p-6"></main><script src="/fixture.js"></script>' })
  }
  const api = path.slice("/fixture-api".length)
  const json = value => route.fulfill({ json: value })
  // Business-pack jobs are calculated by the API services from the same
  // synthetic histories as the download. Each case has its own IDs/catalog.
  if (businessFixture) {
    const sources = businessFixture.catalog
    if (api === "/datasets/") return json(sources.map(item => ({
      id: item.dataset_id, file_name: item.dataset_label, source_type: "csv", row_count: item.row_count,
      column_count: item.columns.length, columns: item.columns, numeric_columns: item.numeric_columns,
      created_at: "2026-12-18T16:00:00Z",
    })))
    if (api.endsWith("/catalog")) {
      const id = Number(url.searchParams.get("dataset_id"))
      return json({ datasets: sources.filter(item => !id || item.dataset_id === id), next_offset: null })
    }
    const [, id, type] = api.match(/^\/datasets\/(\d+)\/(dimensions|metrics)$/) ?? []
    if (id) {
      const item = sources.find(s => s.dataset_id === Number(id))
      assert.ok(item, api)
      return json(type === "metrics" ? { ...item, metrics: item.metrics.map(m => ({ ...m, column: m.metric_key })) } : {
        columns: item.dimension_columns.map(column => ({ column, label: column })),
        values: item.values[url.searchParams.get("column")] ?? [], next_offset: null,
      })
    }
  }
  if (api === "/organizations/workspaces") return json([owner])
  if (api === "/organizations/me") return json(owner)
  if (api === "/organizations/preferences/dashboard") return json({ selected_dashboard: "general-business" })
  if (api === "/organizations/preferences/dataset") return json(linkedDashboard ? {
    selected_dataset_id: linkedDashboard.id,
    dashboard_preferences: { [linkedDashboard.id]: { startDate: "2025-11-30", endDate: "2026-11-30", selectedMetrics: linkedDashboard.selected_metric_columns } },
  } : {
    selected_dataset_id: 1, dashboard_preferences: { 1: { startDate: dates.start, endDate: dates.end } },
  })
  if (api === "/datasets/98/details" && linkedDashboard) return json(linkedDashboard)
  if (api === "/datasets/join/cache") return json(null)
  if (api === "/datasets/join/save" || api === "/datasets/97/join") {
    assert.equal(route.request().method(), api === "/datasets/join/save" ? "POST" : "PUT")
    const definition = route.request().postDataJSON()
    const { result, details } = calculate("join", definition, definition.selections.map(({ dataset_id: id }) => ({
      id, file: catalog[id - 1].dataset_label, pack: "customers",
    })))
    joinedDataset = details
    return json(result)
  }
  if (api === "/datasets/97/details" && joinedDataset) return json(joinedDataset)
  const mergeEdit = /^\/datasets\/(\d+)\/merge$/.exec(api)
  if (api === "/datasets/merge" || mergeEdit) {
    assert.equal(route.request().method(), mergeEdit ? "PUT" : "POST")
    const definition = route.request().postDataJSON()
    const sources = [definition.left, definition.right].map(({ dataset_id: id }) => ({
      file: catalog[id - 1].dataset_label, id, pack: "customers",
    }))
    const id = mergeEdit ? Number(mergeEdit[1]) : 99 + mergedDatasets.size
    const result = {
      ...calculate("merge", definition, sources), id, source_type: "merged",
      file_name: `${definition.dataset_name || "merged-square-product-lines-shopify-product-sku-aliases"}.parquet`,
      created_at: "2026-11-30T00:00:00Z",
      source_config: JSON.stringify({ stored_file_format: "parquet", merge_definition: {
        ...definition, columns: definition.columns.map(({ value_dictionary, ...pair }) => ({ ...pair, value_mappings: value_dictionary || [] })),
      } }),
    }
    mergedDatasets.set(id, result)
    return json(result)
  }
  const mergedDetails = /^\/datasets\/(99)\/details$/.exec(api)
  if (mergedDetails) return json(mergedDatasets.get(Number(mergedDetails[1])))
  if (api === "/datasets/1/share/status") return json({ enabled: false })
  if (api.endsWith("/share-emails/links")) return json({ items: [], next_offset: null })
  if (api === "/datasets/1/anomalies") return json({ metrics: [] })
  if (api === "/datasets/1/details") return json({
    ...datasets[0], row_count: squareRows.length, preview: squareRows.slice(0, 8), all_rows: squareRows, date_columns: ["date"],
    chart: { x_key: "date", y_key: "orders", data: squareRows },
    metrics: ["orders", "net_sales"].map(column => ({ column, total: squareRows.reduce((sum, row) => sum + row[column], 0) })),
  })
  if (api === "/datasets/1/dashboard-groups") {
    const query = route.request().postDataJSON()
    const series = query.filter.values.map(value => {
      const totals = new Map()
      for (const row of squareRows) {
        if (row.branch !== value || row.date < query.start_date || row.date > query.end_date) continue
        const date = new Date(row.date)
        date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7)
        const period = query.aggregation === "weekly" ? date.toISOString().slice(0, 10) : row.date
        totals.set(period, (totals.get(period) ?? 0) + row[query.metric])
      }
      return { value, points: [...totals].map(([period, amount]) => ({ period, amount })) }
    })
    return json({ series, has_summarized_data: false, metric_aggregation: "sum", dimension_label: "Branch" })
  }
  if (api === "/datasets/") return json([...datasets, ...mergedDatasets.values(), ...(linkedDashboard ? [linkedDashboard] : []), ...(joinedDataset ? [joinedDataset] : [])])
  if (api === "/datasets/sources") return json({ sources: registry.sources.map(source => ({
    ...source, status: source.declared_status, environment_configured: true,
  })) })
  if (api === "/datasets/source-connections") {
    if (route.request().method() === "POST") {
      const payload = route.request().postDataJSON()
      practiceConnection = { id: 71, source_type: payload.source_type, display_name: payload.display_name,
        configured_config_keys: registry.sources.find(source => source.type === payload.source_type).required_config_keys,
        source_label: payload.display_name, status: "connected", has_config: true, sync_enabled: true,
        sync_timezone: payload.sync_timezone, sync_timezone_configured: true, sync_time_of_day: "00:00", sync_interval_hours: 24 }
      return json(practiceConnection)
    }
    return json(practiceConnection ? [practiceConnection] : [])
  }
  if (api === "/datasets/source-connections/71/schedule") {
    const schedule = route.request().postDataJSON()
    practiceConnection = { ...practiceConnection, sync_timezone: schedule.timezone, sync_time_of_day: schedule.time_of_day }
    return json(practiceConnection)
  }
  if (api === "/datasets/join/metadata") return json({
    datasets: url.searchParams.getAll("dataset_ids").map(Number).map(id => ({ ...catalog[id - 1], file_name: catalog[id - 1].dataset_label,
      date_range: records.get(id).range })),
  })
  if (api === "/datasets/relationships/preview") {
    const definition = route.request().postDataJSON()
    const inputs = [definition.left, definition.right].map(({ dataset_id: id }) => {
      const file = sampleFilename(catalog[id - 1].dataset_label)
      return { file, id, pack: packs.get(file) ?? null }
    })
    return json(calculate("relationship", definition, inputs))
  }
  if (api === "/datasets/entity-matching/metadata") return json({
    datasets: url.searchParams.getAll("dataset_ids").map(Number).map(id => ({
      ...catalog[id - 1], default_key_columns: catalog[id - 1].columns.includes("sku") ? ["sku"] : [],
      default_metric_columns: catalog[id - 1].numeric_columns,
      date_ranges: { date: records.get(id).range },
    })),
  })
  if (api === "/datasets/entity-matching/run" || api === "/datasets/98/entity-matching") {
    assert.equal(route.request().method(), api === "/datasets/entity-matching/run" ? "POST" : "PUT")
    const definition = route.request().postDataJSON()
    assert.deepEqual([...definition.dataset_ids].sort((a, b) => a - b), [9, 10])
    assert.ok(definition.confirm_distinct_records)
    assert.deepEqual(definition.key_columns, { 9: ["sku"], 10: ["sku"] })
    assert.deepEqual(definition.metric_totals, [
      { name: "Units sold", columns: { 9: "quantity", 10: "quantity" } },
      { name: "Net sales", columns: { 9: "net_sales", 10: "net_sales" } },
    ])
    linkedDashboard = calculate("linked-dashboard", { start_date: definition.start_date, end_date: definition.end_date, dataset_name: definition.dataset_name },
      definition.dataset_ids.map(id => ({ id, file: catalog[id - 1].dataset_label, pack: "customers" })))
    return json({ unified_dataset_id: linkedDashboard.id, unified_dataset_name: linkedDashboard.file_name })
  }
  if (api.startsWith("/alerts/weekly-report")) {
    if (api.endsWith("delivery-config")) return json({ email_delivery_configured: true, scheduler_configured: true })
    if (api.endsWith("delivery-history")) return json([])
    return json({ enabled: true, delivery_day: "monday", recipient_emails: [], weekly_settings_configured: true,
      metric_focus: ["orders", "net_sales"], relationship_focus: [] })
  }
  if (api === "/billing/access") return json({ access_allowed: true, plan: "professional" })
  if (api.endsWith("/business-reports/weekly-settings")) return json({
    enabled: false, workspace_timezone: "UTC", reporting_timezone: "UTC", window: windowDates, history_window: dates,
  })
  if (api.endsWith("/business-reports") && url.searchParams.get("analysis_type") === "metrics") {
    return json([...savedPerformanceReports.values()].map(report => ({
      report_id: report.report_id, name: report.name, created_at: report.generated_at,
    })))
  }
  const reportSave = api.match(/\/business-reports\/jobs\/([^/]+)\/save$/)
  if (reportSave && route.request().method() === "POST") {
    const result = jobResults.get(reportSave[1])?.result
    assert.ok(result, "Save must refer to a calculated practice report.")
    const report = { ...result, report_id: "practice-metrics-" + reportSave[1] }
    savedPerformanceReports.set(report.report_id, report)
    return json(report)
  }
  const reportId = api.match(/\/business-reports\/(practice-metrics-[^/]+)$/)?.[1]
  if (reportId && savedPerformanceReports.has(reportId)) return json(savedPerformanceReports.get(reportId))
  if (api.endsWith("/business-reports/review-decisions")) return json({ decisions: [{ ...reviewDecision, readiness }], next_offset: null })
  if (api.endsWith("/business-reports/review-decisions/7")) {
    return json({
      decision: reviewDecision, decision_revision: "practice", outcome, readiness, available_through: windowDates.end,
      decision_period: { start: dates.start, end: "2026-03-01" }, outcome_date_column: "date", decision_grain: "weekly",
      timing_evidence: {
        status: "supported", message: "The same timing stood out in changes across two separate historical periods.",
        lag: 1, grain: "weekly", driver_label: "north-shop-staff-hours.csv / staff hours quantity",
        driver: { dataset_id: 17, metric_key: "staff_hours_quantity" }, outcome, history_window: { start: dates.start, end: "2026-03-01" },
        outcome_date_column: "date", outcome_aggregation: "sum", reporting_timezone: "UTC", choices: [],
      },
    })
  }
  if (api.endsWith("/catalog")) {
    const id = Number(url.searchParams.get("dataset_id"))
    const search = url.searchParams.get("search")?.toLowerCase() || ""
    return json({ datasets: catalog.filter(item => id ? item.dataset_id === id : item.dataset_label.toLowerCase().includes(search)), next_offset: null })
  }
  const [, datasetId, subresource] = api.match(/^\/datasets\/(\d+)\/(dimensions|metrics)$/) ?? []
  if (datasetId) {
    if (Number(datasetId) === linkedDashboard?.id) {
      return json(subresource === "metrics" ? linkedDashboard : {
        columns: (linkedDashboard.metric_profile?.dimension_columns ?? []).map(column => ({ column, label: column })),
        values: [], next_offset: null,
      })
    }
    const item = catalog[Number(datasetId) - 1]
    const column = url.searchParams.get("column")
    const paired = records.get(Number(url.searchParams.get("paired_dataset_id")))
    const shared = new Set(paired?.data.map(row => row[url.searchParams.get("paired_column")]))
    const search = url.searchParams.get("search")?.toLowerCase() ?? ""
    const values = item.dimension_columns.includes(column)
      ? [...new Set(records.get(Number(datasetId)).data.map(row => row[column]))]
        .filter(value => !shared.has(value) && value.toLowerCase().includes(search)).slice(0, 100)
      : []
    return json(subresource === "dimensions" ? {
      columns: item.dimension_columns.map(column => ({ column, label: column.replaceAll("_", " ") })),
      values, next_offset: null,
    } : { columns: item.columns, date_columns: item.date_columns, metrics: item.metrics.map(row => ({ ...row, column: row.metric_key })), numeric_columns: item.numeric_columns })
  }
  const analysisSave = api.match(/\/performance-analyses\/jobs\/([^/]+)\/save$/)
  if (analysisSave && route.request().method() === "POST") {
    const result = jobResults.get(analysisSave[1])?.result
    assert.ok(result, "Save must refer to a calculated practice analysis.")
    return json({ ...result, name: route.request().postDataJSON().name, analysis_id: "practice-" + analysisSave[1] })
  }
  if (api.endsWith("/performance-analyses")) {
    const kind = url.searchParams.get("kind")
    const tool = { profit: "Profitability", return: "Return on spend", conversion: "Sales conversion",
      retention: "Customer retention", cashflow: "Cash flow planning" }[kind]
    const range = kind === "cashflow" ? "2026-12-07 to 2027-01-03" : kind === "retention" ? "2026-10-05 to 2026-11-29"
      : windowDates.start + " to " + windowDates.end
    const analyses = tool && new URL(page.url()).pathname === "/weekly-reports"
      ? [{ analysis_id: "practice-" + kind, name: tool + ": " + range,
        created_at: "2026-11-30T12:00:00Z" }] : []
    return json({ analyses, next_offset: null })
  }
  if (api.endsWith("/performance-analyses/linked-products/98/coverage") && linkedDashboard) return json(linkedDashboard.product_date_coverage)
  if (api.endsWith("/budget-plans")) return json({ plans: [], next_offset: null })
  if (["/forecasting/1", "/forecasting/29", "/forecasting/13"].includes(api)) {
    const id = Number(api.split("/").at(-1))
    const item = catalog[id - 1]
    const dimension_filter = route.request().method() === "POST" ? route.request().postDataJSON() : null
    const setup = { aggregation: url.searchParams.get("aggregation") ?? "monthly",
      aggregation_type: url.searchParams.get("aggregation_type") ?? "sum", period_filter: url.searchParams.get("period_filter") ?? "all",
      start_date: url.searchParams.get("start_date"), seasonal_business: url.searchParams.get("seasonal_business") === "true" }
    const definition = { ...setup, metric: url.searchParams.get("metric") ?? item.numeric_columns[0],
      date_column: url.searchParams.get("date_column") ?? "date", dimension_filter }
    const token = JSON.stringify({ id, definition })
    if (!forecastPreviews.has(token)) {
      const result = calculate("forecast", definition, [{ id, file: sampleFilename(item.dataset_label), pack: packs.get(item.dataset_label) ?? null }])
      forecastPreviews.set(token, { forecast: { ...result, file_name: item.dataset_label }, setup })
    }
    return json({ ...forecastPreviews.get(token).forecast, save_token: token })
  }
  if (api.endsWith("/saved-forecasts")) {
    if (route.request().method() === "POST") {
      const { name, preview_token, spending_job_id } = route.request().postDataJSON()
      const preview = forecastPreviews.get(preview_token)
      const spending = jobResults.get(spending_job_id)?.result
      if (!preview || (spending_job_id && !spending)) return route.fulfill({ status: 409, json: { detail: "Complete the practice spending test first." } })
      const entry = { forecast_id: name === "Shop orders" ? "orders" : "repair-shop-outlook", name, created_at: "2026-11-30T12:00:00Z" }
      savedForecast = { ...entry, ...preview, spending_test: spending, source_names: { 13: catalog[12].dataset_label } }
      return json(entry)
    }
    const forecasts = savedForecast ? [{ forecast_id: savedForecast.forecast_id, name: savedForecast.name, created_at: savedForecast.created_at }] : []
    return json({ forecasts, next_offset: null })
  }
  if (api.endsWith("/saved-forecasts/repair-shop-outlook") && savedForecast) return json(savedForecast)
  if (api.endsWith("/budget-plans/date-window")) return json({ first_monday: "2026-12-07", last_monday: "2026-12-28", timezone: "UTC" })
  const match = api.match(/\/(business-reports|performance-analyses|budget-plans)\/(jobs|weekly-preview-jobs)(?:\/([^/]+))?$/)
  if (match) {
    const [, service, operation, id] = match
    if (id) return json(jobResults.get(id))
    const definition = route.request().postDataJSON()
    if (operation === "weekly-preview-jobs") definition.date_range = windowDates
    const kind = { "business-reports": operation === "weekly-preview-jobs" ? "weekly" : "report",
      "performance-analyses": "performance", "budget-plans": "budget" }[service]
    const selected = new Set()
    const findDatasets = value => {
      if (typeof value !== "object" || !value) return
      if ("dataset_id" in value && value.metric_key && value.date_column) selected.add(value.dataset_id)
      Object.values(value).forEach(findDatasets)
    }
    findDatasets(definition)
    // Cash schedules and retention store the metric selection outside source.
    if (definition.source?.dataset_id) selected.add(definition.source.dataset_id)
    const linkedProducts = definition.kind === "product_sales" && definition.source.dataset_id === 98 && linkedDashboard
    const inputs = (linkedProducts ? [9, 10] : [...selected]).map(id => {
      const file = sampleFilename(catalog[id - 1].dataset_label)
      return { file, id, pack: packs.get(file) ?? null }
    })
    const job_id = crypto.randomUUID()
    try {
      const forecastOnly = kind === "weekly" && !definition.metrics.length && definition.weekly_tools?.some(item => item.kind === "forecast")
      const result = forecastOnly ? calculate("weekly-forecast", {
        dataset_id: 29, metric: "orders", date_column: "date", aggregation: "weekly", aggregation_type: "sum",
        start_date: null, period_filter: "all", seasonal_business: false, dimension_filter: null,
      }, [{ id: 29, file: "weekly-shop-forecast.csv", pack: null }])
        : calculate(linkedProducts ? "linked-dashboard" : kind, definition, inputs)
      if (forecastOnly) {
        assert.ok(result.weekly_results[0].ready, JSON.stringify(result.weekly_results))
        result.definition = definition
        result.generated_at = "2026-11-30T12:00:00Z"
      }
      if (service === "business-reports") result.analysis_job_id = job_id
      jobResults.set(job_id, { job_id, status: "succeeded", kind: kind === "weekly" ? "weekly_preview" : kind, phase: "completed", result })
      return json({ job_id, status: "queued", kind })
    } catch (error) {
      pageErrors.push(String(error.stderr || error.message))
      return route.fulfill({ status: 500, json: { detail: "Local practice calculation failed" } })
    }
  }
  return json([])
})

const role = (type, name) => page.getByRole(type, { name, exact: typeof name === "string" })
const field = name => page.getByLabel(name, { exact: typeof name === "string" })
const labelPrefix = name => new RegExp("^" + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
const select = async (name, value) => page.getByLabel(labelPrefix(name)).selectOption(value)
const fill = async (name, value) => field(name).fill(value)
const goto = async path => {
  pageErrors.length = 0
  await page.goto(origin + path)
}
async function choose(name, dataset) {
  await role("combobox", name).click()
  await role("option", dataset).click()
}
async function shot(name, anchor, position = "center", offset = 0) {
  try {
    if (anchor) {
      await anchor.waitFor()
      await anchor.evaluate((node, block) => node.scrollIntoView({ block, inline: "nearest" }), position)
      if (offset) await page.evaluate(pixels => window.scrollBy(0, pixels), offset)
    }
    assert.deepEqual(pageErrors, [], name)
    const alerts = await page.getByRole("alert").allTextContents()
    assert.ok(!alerts.some(alert => /cannot read properties|failed to load|could not be loaded|unavailable\. please retry/i.test(alert)), alerts.join("; "))
    await page.evaluate(() => document.fonts.ready)
    await page.mouse.move(1, 1)
    await page.screenshot({ path: resolve(output, name + ".png"), animations: "disabled" })
    process.stdout.write(name + "\n")
  } catch (error) {
    throw new Error(name + ": " + pageErrors.join("; ") + "\n" + (await page.locator("body").innerText()).slice(0, 2100), { cause: error })
  }
}
async function addDataset(name) {
  await role("button", "Add dataset").click()
  await page.getByRole("dialog").getByRole("button", { name }).click()
}

const failures = []
async function capture(group, work) {
  if (process.argv.length > 2 && !process.argv.slice(2).includes(group)) return
  try { await work() } catch (error) {
    console.error(group, error.message, error.cause?.message ?? "", pageErrors, (await page.locator("body").innerText()).slice(0, 1500))
    failures.push(group)
  }
}

try {
  await capture("business-packs", async () => {
    // Load precomputed service responses, then resume each job in the real UI.
    // No fake charts or provider accounts are used for the worked examples.
    const selected = (process.env.GUIDE_BUSINESS_CASES || "").split(",").filter(Boolean)
    const fixtures = JSON.parse(execFileSync(python, ["-B", fileURLToPath(new URL("business_results.py", import.meta.url)), "--fixtures", ...selected], {
      env: { ...process.env, PYTHONPATH: apiRoot, AI_PROVIDER: "" }, maxBuffer: 24 * 1024 * 1024, timeout: 180_000,
    }))
    for (const fixture of fixtures) {
      businessFixture = fixture
      const id = "practice-" + fixture.id
      const report = fixture.route === "/business-analysis"
      jobResults.set(id, { job_id: id, status: "succeeded", kind: report ? "report" : "performance", phase: "completed", result: fixture.result })
      await goto(fixture.route + "?job=" + id)
      const kind = fixture.result.definition.kind
      const forecast = fixture.result.input_analysis
      const anchor = forecast ? page.locator("#report-outcome-forecast h3")
        : kind === "profit" ? page.getByText("Money left after selected costs", { exact: true })
        : kind === "return" ? page.getByText("Revenue for each 1 CAD spent", { exact: true })
        : kind === "cashflow" ? page.getByText("Closing cash by week", { exact: true })
        : kind === "retention" ? page.getByText("Customers with enough follow-up", { exact: true })
        : page.getByText("Indexed metric comparison", { exact: true }).first()
      await shot(fixture.id, anchor, report ? "start" : "center", report && !forecast ? -200 : 0)
      if (fixture.id === "maple-forecast") {
        await page.getByText("Predictive strength and timing", { exact: true }).click()
        await shot("maple-forecast-inputs", page.getByText("Predictive shares:", { exact: true }), "start")
        await shot("maple-forecast-revenue-breakdown", page.getByRole("heading", { name: "Modeled revenue breakdown", exact: true }), "start")
        const desktop = page.viewportSize()
        await page.setViewportSize({ width: 390, height: 844 })
        const breakdown = page.getByRole("region", { name: "Modeled revenue breakdown" })
        await breakdown.scrollIntoViewIfNeeded()
        assert.ok(await breakdown.evaluate(node => node.scrollWidth <= node.clientWidth + 1), "Revenue breakdown overflowed its mobile section")
        await page.setViewportSize(desktop)
      }
      if (fixture.id === "maple-blended") {
        await shot("maple-blended-revenue-breakdown", page.getByRole("heading", { name: "Modeled revenue breakdown", exact: true }), "start")
      }
      if (["maple-profit", "harbour-cash"].includes(fixture.id)) {
        await role("button", "Edit report").click()
        if (fixture.id === "harbour-cash") {
          await page.getByText("Cash buffer and what-if changes", { exact: true }).click()
          await shot(fixture.id + "-setup", page.getByText("Cash buffer and what-if changes", { exact: true }))
        } else {
          await page.setViewportSize({ width: 1440, height: 850 })
          await shot(fixture.id + "-setup", page.getByText("Cost sources", { exact: true }), "start", -100)
          await page.setViewportSize({ width: 1200, height: 680 })
        }
      }
      if (fixture.id === "cedar-forecast") {
        await role("tab", "Build analysis").click()
        await shot("cedar-forecast-setup", page.getByText("Outcome and input metrics", { exact: true }))
      }
    }
    businessFixture = undefined
  })
  for (const chapter of library.guides.filter(guide => guide.id !== "start-here")) {
    const group = "sample-" + chapter.id
    await capture(process.argv.includes(group) ? group : "library", async () => {
      await goto("/datasets")
      await page.getByText("Sample datasets", { exact: true }).click()
      await page.getByText(chapter.title, { exact: true }).click()
      if (chapter.id === "planning") {
        await page.setViewportSize({ width: 1200, height: 900 })
        await shot("sample-planning", page.getByText(chapter.title, { exact: true }), "start", -30)
        await page.setViewportSize({ width: 1200, height: 680 })
      } else await shot("sample-" + chapter.id, role("button", "Add to workspace " + chapter.files[0]))
    })
  }
  await capture("dashboard", async () => {
  await goto("/dashboards")
  await shot("dashboard-library", page.getByText("General Business Overview", { exact: true }).first())
  await goto("/dashboard")
  await role("button", "Filters").click()
  await select("Date column", "date")
  await shot("dashboard-filters", field("Date column"))
  await role("button", "Filters").click()
  await role("button", "Edit dashboard").click()
  await role("tab", "Compare Groups").click()
  const groups = role("tabpanel", "Compare Groups")
  await groups.getByLabel("Metric to compare").selectOption("orders")
  await groups.getByLabel("Dimension column").selectOption("branch")
  await groups.getByText("North Shop", { exact: true }).click()
  await groups.getByText("Lake Shop", { exact: true }).click()
  await shot("dashboard-groups", groups.getByText("North Shop", { exact: true }).first())
  await role("button", "Done editing").click()
  await select("Group by", "weekly")
  await fill("Start date", "2026-01-01")
  await fill("End date", "2026-11-29")
  await page.waitForFunction(() => {
    const paths = [...document.querySelectorAll('[aria-label="Group comparison"] path.recharts-line-curve')]
    return paths.length === 2 && paths.every(path => {
      const length = path.getTotalLength()
      const stroke = path.getAttribute("stroke-dasharray")
      return length > 100 && (!stroke || parseFloat(stroke) >= length * .98)
    })
  })
  await shot("dashboard-chart", page.getByText("North Shop", { exact: true }).last())
  await role("button", "Email group comparison link").click()
  await field("Recipients").fill("practice@example.test")
  const send = role("button", "Send email")
  await send.waitFor()
  await shot("dashboard-share", send)
  await role("button", "Cancel").click()
  })
  await capture("dashboard-target", async () => {
  await goto("/dashboard")
  await role("button", "Filters").click()
  await select("Date column", "date")
  await role("button", "Filters").click()
  await role("button", "Edit dashboard").click()
  await role("tab", "Select Metrics").click()
  const metrics = role("tabpanel", "Select Metrics")
  await metrics.getByLabel("Target metric", { exact: true }).selectOption("orders")
  await metrics.getByLabel("Metric target", { exact: true }).fill("800")
  await role("button", "Done editing").click()
  await select("Group by", "weekly")
  await select("Aggregate", "sum")
  await fill("Start date", "2026-01-01")
  await fill("End date", "2026-11-29")
  await field("End date").blur()
  const gauge = page.getByRole("img", { name: /Target progress 105 percent.*Current value 839; target 800/ })
  await gauge.locator(".recharts-sector").first().waitFor()
  const viewport = page.viewportSize()
  try {
    await page.setViewportSize({ ...viewport, height: 855 })
    await page.waitForFunction(() => {
      const line = document.querySelector("#dashboard-evidence path.recharts-line-curve")
      if (!line || line.getTotalLength() < 100) return false
      const stroke = line.getAttribute("stroke-dasharray")
      return !stroke || parseFloat(stroke) >= line.getTotalLength() * .98
    })
    await shot("dashboard-target", gauge)
  } finally {
    await page.setViewportSize(viewport)
  }
  })
  await capture("reports", async () => {
  await goto("/business-analysis")
  await role("button", "Add dataset").click()
  await page.getByRole("dialog").getByRole("button", { name: "search-console-daily.csv" }).click()
  await page.getByRole("checkbox", { name: /^clicks/ }).check()
  await addDataset("google-analytics-daily.csv")
  await page.getByRole("checkbox", { name: /^sessions/ }).check()
  await fill("Report name", "Search clicks and site visits")
  await fill("Start", "2026-01-01")
  await fill("End", "2026-11-29")
  await select("Group results by", "weekly")
  const roles = role("region", "Outcome and input metrics")
  await roles.getByLabel("Outcome / revenue metric").selectOption({ label: "sessions (google-analytics-daily.csv)" })
  const inputs = roles.getByRole("combobox", { name: "Input / expense metrics" })
  await inputs.click()
  await roles.getByRole("listbox", { name: "Input / expense metrics" }).getByRole("option", { name: "clicks (search-console-daily.csv)" }).click()
  await inputs.press("Escape")
  await shot("report-pair", roles.getByLabel("Outcome / revenue metric"))
  await role("button", "Preview analysis").click({ timeout: 30_000 })
  await shot("report-outlook", role("region", "Report takeaways").getByText("Input contributions:", { exact: true }))
  await role("button", "View input details").click()
  await shot("report-forecast", role("region", "sessions: input analysis"))
  for (const [file, metricLabel, first, last, group, name] of [
    ["service-tickets.csv", "tickets quantity", "2024-01-01", "2024-01-07", "daily", "file-format-report"],
    ["shopify-daily.csv", "orders", "2026-01-01", "2026-11-29", "weekly", "sales-report"],
  ]) {
    await goto("/business-analysis")
    await addDataset(file)
    await page.getByRole("checkbox", { name: new RegExp("^" + metricLabel) }).check()
    if (name === "sales-report") await page.getByRole("checkbox", { name: /^net sales/ }).check()
    await fill("Start", first)
    await fill("End", last)
    await select("Group results by", group)
    await shot(name, field("Start"))
    await role("button", "Preview analysis").click({ timeout: 30_000 })
    const takeaways = role("region", "Report takeaways")
    await takeaways.waitFor({ timeout: 30_000 })
    await shot(name === "sales-report" ? "sales-report-result" : "file-format-result", takeaways)
  }
  })
  await capture("report-result", async () => {
    await goto("/business-analysis")
    await role("button", "Add dataset").click()
    const doorCount = page.getByRole("dialog").getByRole("button", { name: "north-shop-door-counts.csv" })
    await shot("report-picker", doorCount)
    await doorCount.click()
    await page.getByRole("checkbox", { name: /^store visits/ }).check()
    await field(/report target.*store visits/i).fill("1000")
    await fill("Report name", "North Shop visits")
    await fill("Start", "2026-11-23")
    await fill("End", "2026-11-29")
    await select("Group results by", "weekly")
    await shot("report-visits-setup", field("Start"))
    await role("button", "Preview analysis").click()
    await shot("report-visits", page.getByText("1,200", { exact: true }).first())
    const targets = role("region", "Metric targets")
    assert.equal(await targets.getByText("Target met", { exact: true }).count(), 1)
    await shot("report-visits-target", targets.getByText("Target met"))
    await role("tab", "Build analysis").click()
    await addDataset("lightspeed-x-north-orders.csv")
    await page.getByRole("checkbox", { name: /^orders/ }).check()
    await role("button", "Preview analysis").click()
    await page.getByText("442", { exact: true }).first().waitFor()
    await shot("report-traffic-orders", page.getByText("442", { exact: true }).first())
  })
  await capture("impact", async () => {
  await goto("/business-impact")
  await role("combobox", "Decision to review").click()
  await shot("impact", role("option", /Add staff at North Shop/))
  await role("option", /Add staff at North Shop/).click()
  await fill("When did you implement the change?", "2026-03-02")
  await select("Comparison dataset", "19")
  await select("Comparison metric", "orders")
  await fill("Why was this comparison not affected?", "Lake Shop kept the same staffing policy.")
  await select("Did anything else major change at the same time?", "none_known")
  await page.getByRole("checkbox", { name: /comparison was unaffected/ }).check()
  await shot("impact-comparison", page.getByLabel(/^Why was this comparison not affected/))
  })
  await capture("relationships", async () => {
  await goto("/relationships")
  await role("group", "Dataset A").getByLabel("Dataset", { exact: true }).selectOption("2")
  await role("group", "Dataset B").getByLabel("Dataset", { exact: true }).selectOption("3")
  await select("Group by", "weekly")
  const preview = role("button", "Preview relationship")
  const leftOutcome = role("group", "Dataset A").getByRole("button", { name: "Use as outcome" })
  const rightOutcome = role("group", "Dataset B").getByRole("button", { name: "Use as outcome" })
  assert.ok(await preview.isDisabled())
  await leftOutcome.click()
  assert.equal(await leftOutcome.getAttribute("aria-pressed"), "true")
  await rightOutcome.click()
  assert.equal(await rightOutcome.getAttribute("aria-pressed"), "true")
  assert.equal(await leftOutcome.getAttribute("aria-pressed"), "false")
  assert.ok(await preview.isEnabled())
  await shot("relationships", rightOutcome)
  await preview.click()
  const evidence = role("region", "Relationship evidence")
  await evidence.getByText("google-analytics-daily.csv · sessions", { exact: true }).waitFor()
  const first = role("group", "Dataset A").getByLabel("Dataset", { exact: true })
  const second = role("group", "Dataset B").getByLabel("Dataset", { exact: true })
  await leftOutcome.click()
  await evidence.locator("dl dd").last().filter({ hasText: "search-console-daily.csv · clicks" }).waitFor()
  assert.equal(await first.inputValue(), "2")
  assert.equal(await second.inputValue(), "3")
  })
  await capture("weekly-tools", async () => {
    await goto("/weekly-reports")
    await role("checkbox", "Profitability").waitFor()
    assert.equal(await role("region", "Weekly analyses").locator("input:checked").count(), 0)
    assert.equal(await role("button", "Add dataset").count(), 0)
    assert.equal(await role("button", "Preview report").count(), 0)
    await shot("weekly-blank", role("heading", "Weekly Reports"), "start", -12)

    for (const [tool, kind] of [["Profitability", "profit"], ["Return on spend", "return"]]) {
      await role("checkbox", tool).check()
      await role("combobox", tool + " saved report").selectOption("practice-" + kind)
    }
    await page.getByText("Time zone: UTC").first().waitFor()
    await shot("weekly-tools", role("heading", "Analyses to include"), "start", -12)
    await role("button", "Preview report").click()
    await page.getByText(/CAD 3,450.00 left/, { exact: false }).last().waitFor()
    await page.setViewportSize({ width: 1200, height: 655 })
    await shot("weekly-tool-results", role("heading", "Profitability"), "start")
    await goto("/weekly-reports")
    for (const [tool, kind] of [["Sales conversion", "conversion"], ["Customer retention", "retention"], ["Cash flow planning", "cashflow"]]) {
      await role("checkbox", tool).check()
      await role("combobox", tool + " saved report").selectOption("practice-" + kind)
    }
    await page.getByText("Time zone: UTC").first().waitFor()
    await role("button", "Preview report").click()
    await page.getByText("28 of 70 (40.0%)", { exact: true }).waitFor()
    await page.setViewportSize({ width: 1250, height: 640 })
    await shot("weekly-customers", role("heading", "Sales conversion"), "start", -12)
    await page.setViewportSize({ width: 1250, height: 425 })
    await shot("weekly-cash", role("heading", "Cash flow planning"), "start")
    await page.setViewportSize({ width: 1200, height: 680 })
  })
  await capture("weekly", async () => {
  await goto("/business-analysis")
  await addDataset(`weekly-shop-targets-${practiceWeek}.csv`)
  await page.getByRole("checkbox", { name: /^orders/ }).check()
  await page.getByRole("checkbox", { name: /^net sales/ }).check()
  await field(/weekly target:.*orders/i).fill("300")
  await field(/weekly target:.*net sales/i).fill("9300")
  await shot("weekly", page.getByText("Weekly target (optional)", { exact: true }).first())
  await fill("Report name", "Weekly shop performance")
  await fill("Start", "2026-11-02")
  await fill("End", windowDates.end)
  await role("button", "Preview analysis").click()
  await role("button", "Save report").click()
  await role("button", "Saved report").waitFor()
  await goto("/weekly-reports")
  await role("checkbox", "Performance Insights").check()
  const savedMetrics = role("combobox", "Performance Insights saved report")
  await savedMetrics.selectOption({ label: await savedMetrics.locator("option").filter({ hasText: "Weekly shop performance" }).textContent() })
  await page.getByText(/Performance Insights imported/).waitFor()
  await page.getByText("Time zone: UTC").first().waitFor()
  await shot("weekly-import", role("heading", "Analyses to include"), "start", -12)
  await role("button", "Preview report").click()
  await shot("weekly-preview", role("heading", "Weekly targets"))
  const orderFinding = page.getByRole("article").filter({ has: role("heading", "Unusual daily changes in orders") })
  await orderFinding.getByText(/Recorded 78.*23\.81 to 70\.44.*7\.56 above the upper end/).waitFor()
  await orderFinding.getByText("Supporting evidence", { exact: true }).click()
  await shot("weekly-anomaly", orderFinding)
  await goto("/alerts")
  await shot("weekly-email", field("Delivery day"))
  savedPerformanceReports.clear()
  })
  await capture("weekly-combined", async () => {
    await goto("/business-analysis")
    await addDataset(`weekly-shop-economics-history-${practiceWeek}.csv`)
    await page.getByRole("checkbox", { name: /^orders/ }).check()
    await page.getByRole("checkbox", { name: /^net sales/ }).check()
    await field(/weekly target:.*orders/i).fill("300")
    await field(/weekly target:.*net sales/i).fill("9300")
    await fill("Report name", "Shop performance - last 4 weeks")
    await fill("Start", "2026-11-02")
    await fill("End", windowDates.end)
    await select("Group results by", "weekly")
    await role("button", "Preview analysis").click()
    await page.getByText("1,410", { exact: true }).first().waitFor()
    await page.getByText("CA$43,710.00", { exact: true }).first().waitFor()
    await page.setViewportSize({ width: 1200, height: 440 })
    await shot("weekly-combined-source", role("heading", "Decisions and outcomes"), "start", -16)
    await page.setViewportSize({ width: 1200, height: 680 })
    await role("button", "Save report").click()
    await role("button", "Saved report").waitFor()
    await goto("/weekly-reports")
    await role("checkbox", "Performance Insights").check()
    const savedMetrics = role("combobox", "Performance Insights saved report")
    await savedMetrics.selectOption({ label: await savedMetrics.locator("option").filter({ hasText: "Shop performance - last 4 weeks" }).textContent() })
    await page.getByText(/Performance Insights imported/).waitFor()
    for (const [tool, kind] of [["Profitability", "profit"], ["Return on spend", "return"]]) {
      await role("checkbox", tool).check()
      await role("combobox", tool + " saved report").selectOption("practice-" + kind)
    }
    await page.getByText("Time zone: UTC").first().waitFor()
    await shot("weekly-combined-selection", role("heading", "Analyses to include"), "start", -12)
    await role("button", "Preview report").click()
    const week = page.getByText(/2026-11-23 to 2026-11-29 \/ 3 selected analyses/)
    await week.waitFor()
    await role("region", "Weekly targets").getByText("Actual: 380", { exact: true }).waitFor()
    await shot("weekly-combined-results", week, "start", -155)
    await page.getByText(/CAD 3,450.00 left/, { exact: false }).last().waitFor()
    await shot("weekly-combined-money", role("heading", "Profitability"), "start")
    savedPerformanceReports.clear()
  })
  await capture("weekly-outlook", async () => {
    await goto("/business-analysis/forecasts?dataset=29")
    await role("combobox", "Select forecast metric").selectOption("orders", { timeout: 30_000 })
    await select("Group by", "weekly")
    await role("heading", "Forecast Trend").waitFor({ timeout: 30_000 })
    const saver = role("region", "Save forecast")
    await saver.getByRole("button", { name: "Save forecast", exact: true }).click()
    await fill("Forecast name", "Shop orders")
    await shot("weekly-forecast-save", field("Forecast name"))
    await saver.getByRole("button", { name: "Save forecast only", exact: true }).click()
    await saver.getByText("Forecast saved.").waitFor()
    assert.equal(savedForecast.forecast.dataset_id, 29)
    await goto("/weekly-reports")

    await role("checkbox", "Forecasts").check()
    await role("combobox", "Forecasts saved report").selectOption("orders")
    await page.getByText("Time zone: UTC").first().waitFor()
    await shot("weekly-forecast-selection", role("heading", "Analyses to include"), "start", -18)
    await role("button", "Preview report").click()
    const forecast = role("region", "Forecasts")
    await forecast.locator("svg.recharts-surface").first().waitFor()
    assert.equal(await forecast.getByRole("row").count(), 5)
    const viewport = page.viewportSize()
    try {
      await page.setViewportSize({ ...viewport, height: 740 })
      await shot("weekly-outlook", forecast, "start", -15)
    } finally {
      await page.setViewportSize(viewport)
    }
  })

  for (const [path, label, dataset, name] of [
    ["returns", "Dataset", "sales-by-channel.csv", "returns"],
    ["profitability", "Dataset", "quickbooks-product-margin.csv", "profit"],
    ["retention", "Purchase dataset", "square-customer-purchases.csv", "retention"],
    ["conversion", "Sales process dataset", "hubspot-enquiry-cohorts.csv", "conversion"],
    ["cash-flow", "Payment schedule dataset", "xero-cash-schedule.csv", "cash"],
    ["product-sales", null, null, "product-sales"],
  ]) {
    await capture(name, async () => {
      if (name === "product-sales") {
        linkedDashboard = calculate("linked-dashboard", {}, [9, 10].map(id => ({ id, file: catalog[id - 1].dataset_label, pack: "customers" })))
        const viewport = page.viewportSize()
        try {
          await page.setViewportSize({ ...viewport, height: 800 })
          await goto("/business-analysis/product-sales?linked_dataset=98")
          await select("Rank products by", "Units sold")
          await page.getByText("Suggested comparison: 2025-01-02 to 2025-02-01", { exact: true }).waitFor()
          assert.equal(await field("From").inputValue(), "2025-01-02")
          assert.equal(await field("To").inputValue(), "2025-02-01")
          await shot(name, page.getByText("Recorded dates by source", { exact: true }))
          await page.getByRole("checkbox", { name: /same sales measure/ }).check()
          await role("button", "Show results").click()
          const ranking = role("region", "Product ranking table")
          await ranking.getByRole("row", { name: "Total 186 110 76", exact: true }).waitFor({ timeout: 30_000 })
          assert.equal(await ranking.getByRole("row").count(), 8)
          await shot("product-sales-results", ranking)
        } finally {
          linkedDashboard = undefined
          await page.setViewportSize(viewport)
        }
        return
      }
      await goto("/business-analysis/" + path)
      if (name === "returns") await page.getByText("Return by channel", { exact: true }).click()
      if (label) await choose(label, dataset)
      if (name === "returns" || name === "profit") {
        await fill("From", "2026-01-01")
        await fill("To", "2026-11-29")
        await select("Revenue column", "net_sales")
        await select(name === "returns" ? "Spending column" : "Cost column", name === "returns" ? "spend" : "inventory_cost")
        await select("Show separate results for", name === "returns" ? "channel" : "product")
        if (name === "returns") await role("checkbox", "Each sale is credited to one channel using the same tracking method.").check()
        if (name === "profit") {
          await role("button", "Add another cost").click()
          await select("Cost column 2", "fulfillment_cost")
        }
      }
      if (name === "retention") {
        await fill("First recorded purchases from", "2025-01-01")
        await fill("History through", "2026-11-29")
        await select("Time to buy again", "60")
        await select("Customer ID column", "customer_id")
        await select("Purchase ID column", "order_id")
      }
      if (name === "conversion") {
        await fill("From", "2026-08-01")
        await fill("To", "2026-09-30")
        await select("Records contain", "daily")
        await select("Show separate results for", "lead_source")
        await fill("Step 1", "Enquiries")
        await select("Count for step 1", "enquiry_leads")
        await fill("Step 2", "Quotes")
        await select("Count for step 2", "quoted_leads")
        await role("button", "Add step").click()
        await fill("Step 3", "Sales")
        await select("Count for step 3", "closed_orders")
      }
      if (name === "cash") {
        await fill("Plan starts", "2026-11-30")
        await select("Plan length", "8")
        await fill("Cash available at the start", "2000")
        await select("Expected money in", "expected_revenue")
        await select("Expected money out", "expected_expenses")
        await page.getByText("Cash buffer and what-if changes", { exact: true }).click()
        await fill("Minimum cash to keep", "1000")
        await fill("Money out adjustment (%)", "20")
        await fill("Receipts arrive later (days)", "7")
      }
      const anchor = name === "cash" ? field("Minimum cash to keep") : name === "conversion" ? field("Step 2")
        : label ? role("combobox", label) : page.getByText("Product sales", { exact: true }).last()
      await shot(name, anchor)
      if (["returns", "profit", "retention", "conversion", "cash"].includes(name)) {
        await page.getByRole("checkbox").last().check()
        await role("button", name === "cash" ? "Preview cash plan" : "Show results").click({ timeout: 30_000 })
        const figure = page.getByRole("figure").first()
        if (name !== "cash") await figure.locator(".recharts-bar-rectangle path").first().waitFor({ state: "attached", timeout: 30_000 })
        if (name === "conversion") {
          await page.getByText(/previous period .*2026-06-01 to 2026-07-31/).waitFor()
          await shot("conversion-comparison", role("heading", /previous period/), "start", -52)
        }
        await shot(name + "-results", name === "cash" ? role("button", "Edit report") : figure.locator("figcaption"))
      }
    })
  }

  await capture("retention-follow-up", async () => {
    await goto("/business-analysis/retention")
    await choose("Purchase dataset", "new-shop-purchases.csv")
    await select("Customer ID column", "customer_id")
    await select("Purchase ID column", "order_id")
    await fill("First recorded purchases from", "2026-09-01")
    await fill("History through", "2026-09-10")
    await select("Time to buy again", "30")
    await page.getByRole("checkbox").last().check()
    await role("button", "Show results").click()
    await fill("Report name", "New shop repeat buyers")
    const save = role("button", "Save report")
    assert.ok(await save.isEnabled())
    await shot("retention-waiting", save)
    await save.click()
    await page.getByText("Saved", { exact: true }).waitFor()
    await role("button", "Edit report").click()
    await fill("History through", "2026-10-11")
    await page.getByRole("checkbox").last().check()
    await role("button", "Show results").click()
    await page.getByText("5 of 10 customers bought again within 30 days.", { exact: true }).waitFor()
    const update = role("button", "Save changes")
    assert.ok(await update.isEnabled())
    const viewport = page.viewportSize()
    try {
      await page.setViewportSize({ ...viewport, height: 840 })
      await shot("retention-follow-up", update)
    } finally {
      await page.setViewportSize(viewport)
    }
  })

  await capture("weekly-conversion", async () => {
    await goto("/business-analysis/conversion")
    await choose("Sales process dataset", `weekly-shop-economics-history-${practiceWeek}.csv`)
    await fill("From", windowDates.start)
    await fill("To", windowDates.end)
    await select("Records contain", "daily")
    await fill("Step 1", "Enquiries")
    await select("Count for step 1", "enquiry_leads")
    await fill("Step 2", "Orders")
    await select("Count for step 2", "orders")
    await page.getByRole("checkbox").last().check()
    await role("button", "Show results").click()
    const headline = role("heading", /previous period/)
    await headline.waitFor()
    assert.match(await headline.innerText(), /380 of 1,400.*2026-11-16 to 2026-11-22.*351 of 1,260/s)
    const viewport = page.viewportSize()
    try {
      await page.setViewportSize({ ...viewport, height: 880 })
      await shot("weekly-conversion", role("button", "Save report"))
    } finally {
      await page.setViewportSize(viewport)
    }
  })

  await capture("attribution", async () => {
    for (const [label, result] of Object.entries(calculate("attribution", {}, []))) {
      const id = "attribution-" + label.toLowerCase()
      jobResults.set(id, { job_id: id, status: "succeeded", kind: "performance", phase: "completed", result })
      await goto("/business-analysis/returns?job=" + id)
      await page.setViewportSize({ width: 1200, height: label === "Recorded" ? 730 : 622 })
      await shot(id, role("heading", label + " revenue breakdown"), "start", -24)
    }
    await page.setViewportSize({ width: 1200, height: 680 })
  })
  await capture("attribution-weekly", async () => {
    await goto("/business-analysis")
    await addDataset(`attribution-sales-${practiceWeek}.csv`)
    await page.getByRole("checkbox", { name: /^net sales/ }).check()
    await addDataset(`attribution-spend-${practiceWeek}.csv`)
    await page.getByRole("checkbox", { name: /^search spend/ }).check()
    await page.getByRole("checkbox", { name: /^social spend/ }).check()
    await fill("Report name", "Shop revenue")
    await fill("Start", "2026-11-02")
    await fill("End", windowDates.end)
    await select("Group results by", "weekly")
    const roles = role("region", "Outcome and input metrics")
    await roles.getByLabel("Outcome / revenue metric").selectOption({ label: `net sales (attribution-sales-${practiceWeek}.csv)` })
    const inputs = roles.getByRole("combobox", { name: "Input / expense metrics" })
    await inputs.click()
    for (const label of ["search spend", "social spend"]) {
      await roles.getByRole("listbox", { name: "Input / expense metrics" }).getByRole("option", { name: label + ` (attribution-spend-${practiceWeek}.csv)` }).click()
    }
    await inputs.press("Escape")
    await fill(/^Maximum delay/, "4")
    await role("button", "Preview analysis").click()
    await role("button", "View input details").click()
    await shot("attribution-performance", role("region", "Modeled revenue breakdown"), "start")
    await role("button", "Save report").click()
    await role("button", "Saved report").waitFor()
    await goto("/weekly-reports")
    await role("checkbox", "Performance Insights").check()
    await role("combobox", "Performance Insights saved report").selectOption({ label: await role("combobox", "Performance Insights saved report").locator("option").filter({ hasText: "Shop revenue" }).textContent() })
    await page.getByText(/Performance Insights imported/).waitFor()
    await page.getByText("Time zone: UTC").first().waitFor()
    await role("button", "Preview report").click()
    await role("region", "Input analysis").getByRole("button", { name: "View input details" }).click()
    await shot("attribution-weekly", role("region", "Modeled revenue breakdown"), "start")
    savedPerformanceReports.clear()
  })
  await capture("returns-channel-pairs", async () => {
    await goto("/business-analysis/returns")
    await page.getByText("Return by channel", { exact: true }).click()
    await select("Where are your revenue and spending figures stored?", "separate")
    await fill("From", "2026-01-01")
    await fill("To", "2026-11-29")
    const comparisons = role("region", "Named comparisons")
    for (const [index, [name, spending, column, sales]] of [
      ["Meta Ads", "meta-ads-daily.csv", "spend", "paid-social-sales.csv"],
      ["Google Ads", "google-ads-daily.csv", "cost", "paid-search-sales.csv"],
    ].entries()) {
      if (index) await role("button", "Add channel").click()
      const pair = comparisons.locator(":scope > details").nth(index)
      await pair.getByLabel("Channel name", { exact: true }).fill(name)
      for (const [label, file, amount] of [["Spending", spending, column], ["Revenue", sales, "net_sales"]]) {
        await pair.getByRole("combobox", { name: `${label} dataset`, exact: true }).click()
        await role("option", file).click()
        await pair.getByRole("combobox", { name: `${label} column`, exact: true }).selectOption(amount)
      }
    }
    await role("checkbox", "Each sale is credited to one channel using the same tracking method.").check()
    assert.equal(await role("button", "Add spending source").count(), 0)
    await role("button", "Add business-wide revenue total").click()
    await choose("Business-wide revenue dataset", "sales-by-channel.csv")
    await select("Business-wide revenue column", "net_sales")
    const viewport = page.viewportSize()
    try {
      // At desktop width each pair shows revenue and spending side by side.
      await page.setViewportSize({ width: 1360, height: 820 })
      await shot("returns-channel-pairs", comparisons)
      await role("checkbox", "I have checked the following:").check()
      await role("button", "Show results").click()
      const result = role("region", "All comparison amounts")
      const google = result.getByRole("row", { name: /^Google Ads/ })
      const meta = result.getByRole("row", { name: /^Meta Ads/ })
      await google.getByText("CA$4.42", { exact: true }).waitFor()
      await meta.getByText("CA$3.23", { exact: true }).waitFor()
      await shot("returns-channel-results", result)
      await shot("returns-recorded-breakdown", page.getByRole("heading", { name: "Recorded revenue breakdown", exact: true }), "start")
    } finally {
      await page.setViewportSize(viewport)
    }
  })

  await capture("returns-combined", async () => {
    await goto("/business-analysis/returns")
    assert.ok(await role("radio", "Combined return").isChecked())
    await select("Where are your revenue and spending figures stored?", "separate")
    await fill("From", "2026-01-01")
    await fill("To", "2026-11-29")
    for (const [side, names, columns] of [
      ["Revenue", ["paid-social-sales.csv", "paid-search-sales.csv"], ["net_sales", "net_sales"]],
      ["Spending", ["meta-ads-daily.csv", "google-ads-daily.csv"], ["spend", "cost"]],
    ]) {
      await choose(`${side} dataset`, names[0])
      await select(`${side} column`, columns[0])
      await role("button", `Add ${side.toLowerCase()} source`).click()
      await choose(`${side} dataset 2`, names[1])
      await select(`${side} column 2`, columns[1])
    }
    await page.getByRole("checkbox").last().check()
    await role("button", "Show results").click()
    const headline = role("heading", "Combined sales per dollar spent")
    await headline.waitFor()
    assert.equal(await page.getByRole("table").getByRole("row").count(), 2)
    await shot("returns-combined", headline)
  })

  await capture("merge", async () => {
    const setup = async shopify => {
      await goto("/datasets/merge")
      await choose("First dataset", "square-product-lines.csv")
      await choose("Second dataset", shopify)
    }
    const addPair = async (number, column) => {
      if (number > 1) await role("button", "Add column pair").click()
      const pair = role("group", "Pair " + number)
      for (const label of ["First dataset column", "Second dataset column"]) {
        await pair.getByRole("combobox", { name: label, exact: true }).click()
        await page.getByRole("listbox").getByRole("option", { name: column, exact: true }).click()
      }
      return pair
    }
    await setup("shopify-product-lines.csv")
    assert.equal(await field("Date range").inputValue(), "all")
    await select("Date range", "custom")
    await fill("Start date", "2025-01-02")
    await fill("End date", "2025-02-01")
    await shot("merge-custom-dates", field("Date range"), "start", -175)
    await select("Date range", "all")
    const plainSku = await addPair(1, "sku")
    await addPair(2, "product_name")
    await addPair(3, "quantity")
    await addPair(4, "net_sales")
    assert.ok(await plainSku.getByRole("radio", { name: "Keep original values" }).isChecked())
    await shot("merge-keep-values", role("group", "Pair 3").getByRole("combobox", { name: "First dataset column" }))
    await setup("shopify-product-sku-aliases.csv")
    const sku = await addPair(1, "sku")
    await sku.getByRole("radio", { name: "Map values", exact: true }).check()
    await sku.getByText("P-01", { exact: true }).click()
    await sku.getByText("WEB-01", { exact: true }).click()
    const mappingName = field("Mapped value name (optional)")
    assert.equal(await mappingName.inputValue(), "P-01_WEB-01")
    assert.equal(await sku.getByText("P-02", { exact: true }).count(), 0)
    await mappingName.fill("P-01")
    await shot("merge-map-sku", mappingName)
    await addPair(2, "product_name")
    await addPair(3, "quantity")
    await addPair(4, "net_sales")
    assert.equal(await field("Dataset name").inputValue(), "square-product-lines + shopify-product-sku-aliases")
    await fill("Dataset name", "Store and online sales by SKU")
    await role("button", "Create merged dataset").click()
    await page.waitForURL("**/datasets/99")
    await role("heading", "Store and online sales by SKU.parquet").waitFor()
    const shopifyRow = role("row", /Kitchen item 1 \(web\)/).first()
    await shopifyRow.getByRole("cell", { name: "P-01", exact: true }).waitFor()
    assert.equal(await role("cell", "WEB-01").count(), 0)
    assert.equal(await role("link", "Edit merge").getAttribute("href"), "/datasets/merge?from=99")
    const viewport = page.viewportSize()
    try {
      await page.setViewportSize({ width: 1360, height: 880 })
      await shot("merge-records", page.getByRole("table", { name: "Preview rows for Store and online sales by SKU.parquet" }))
    } finally {
      await page.setViewportSize(viewport)
    }
    await role("link", "Edit merge").click()
    await role("heading", "Edit merge").waitFor()
    await role("button", "Save changes").waitFor()
    const name = field("Dataset name")
    assert.equal(await name.inputValue(), "Store and online sales by SKU")
    assert.ok(await role("group", "Pair 1").getByRole("radio", { name: "Map values", exact: true }).isChecked())
    await name.fill("Store and online sales by SKU - revised")
    await shot("merge-edit-name", name)
    await role("button", "Save changes").click()
    await page.waitForURL("**/datasets/99")
    await role("heading", "Store and online sales by SKU - revised.parquet").waitFor()
    assert.equal(mergedDatasets.size, 1)
  })
  await capture("matching", async () => {
  await goto("/datasets/join")
  await choose("Source datasets", "square-product-lines.csv")
  await role("combobox", "Source datasets").press("Escape")
  await choose("Source datasets", "shopify-product-lines.csv")
  await role("combobox", "Source datasets").press("Escape")
  for (const source of ["square-product-lines.csv", "shopify-product-lines.csv"]) {
    const group = role("group", source)
    await group.getByRole("button", { name: "Unselect all" }).click()
    await group.getByRole("checkbox", { name: "net_sales", exact: true }).check()
  }
  await fill("Dataset name", "Monthly store and online sales")
  assert.equal(await field("Date range").inputValue(), "all")
  await field("Date range").selectOption("custom")
  await fill("Start date", "2025-01-02")
  await fill("End date", "2025-01-02")
  await field("Join by").selectOption("daily")
  await shot("join-custom-dates", field("Date range"), "start", -160)
  await field("Date range").selectOption("all")
  await field("Join by").selectOption("monthly")
  await shot("join-datasets", role("button", "Create joined dataset"))
  await role("button", "Create joined dataset").click()
  await page.waitForURL("**/datasets/97")
  await role("heading", "Monthly store and online sales.parquet").waitFor()
  await shot("join-dataset", role("link", "Edit join"))
  await role("link", "Edit join").click()
  await role("heading", "Edit join").waitFor()
  assert.equal(await field("Dataset name").inputValue(), "Monthly store and online sales")
  await field("Match on").selectOption("columns")
  await field("Records to keep").selectOption("outer")
  for (const source of ["square-product-lines.csv", "shopify-product-lines.csv"]) {
    await role("group", source).getByLabel("Match column 1").selectOption("sku")
  }
  await fill("Dataset name", "Sales by SKU")
  await shot("join-sku-setup", field("Match on"), "start", -100)
  await role("button", "Save changes").click()
  await page.waitForURL("**/datasets/97")
  await role("heading", "Sales by SKU.parquet").waitFor()
  await shot("join-sku-result", role("link", "Edit join"), "start", -45)
  await role("link", "Edit join").click()
  await role("heading", "Edit join").waitFor()
  assert.equal(await field("Match on").inputValue(), "columns")
  await field("Match on").selectOption("date")
  await field("Join by").selectOption("monthly")
  await field("Records to keep").selectOption("inner")
  await fill("Dataset name", "Monthly store and online sales - revised")
  const joinViewport = page.viewportSize()
  try {
    await page.setViewportSize({ ...joinViewport, height: 920 })
    await shot("join-edit-name", role("button", "Save changes"))
  } finally { await page.setViewportSize(joinViewport) }
  await role("button", "Save changes").click()
  await page.waitForURL("**/datasets/97")
  await role("heading", "Monthly store and online sales - revised.parquet").waitFor()
  joinedDataset = undefined
  await goto("/datasets/entity-matching")
  await select("Entity type", "product")
  await role("button", "Remove dataset: square-store-daily.csv").click()
  await role("button", "Remove dataset: search-console-daily.csv").click()
  await choose("Datasets", "square-product-lines.csv")
  await choose("Datasets", "shopify-product-lines.csv")
  assert.equal(await field("Date range").inputValue(), "all")
  await select("Date range", "custom")
  await role("button", "Use shared dates").click()
  assert.equal(await field("Start date").inputValue(), "2025-01-02")
  assert.equal(await field("End date").inputValue(), "2025-02-01")
  await select("Date range", "all")
  const matchingViewport = page.viewportSize()
  await page.setViewportSize({ ...matchingViewport, height: 880 })
  try { await shot("entity-matching", role("heading", "Identity columns by dataset")) }
  finally { await page.setViewportSize(matchingViewport) }
  const firstTotal = page.getByRole("group", { name: "Combined total 1" })
  await firstTotal.getByLabel("Total name").fill("Units sold")
  for (const name of ["square-product-lines.csv", "shopify-product-lines.csv"]) await firstTotal.getByLabel(labelPrefix(name)).selectOption("quantity")
  await role("button", "Add another total").click()
  const secondTotal = page.getByRole("group", { name: "Combined total 2" })
  await secondTotal.getByLabel("Total name").fill("Net sales")
  for (const name of ["square-product-lines.csv", "shopify-product-lines.csv"]) await secondTotal.getByLabel(labelPrefix(name)).selectOption("net_sales")
  await page.getByRole("checkbox", { name: /These columns measure the same thing/ }).check()
  await shot("entity-totals", secondTotal.getByLabel("Total name"))
  await role("button", "Create matched dataset").click()
  await page.waitForURL("**/datasets/98")
  await role("heading", "Dataset Preview").waitFor()
  linkedDashboard = undefined
  })
  await capture("linked-dashboard", async () => {
    linkedDashboard = calculate("linked-dashboard", {}, [9, 10].map(id => ({ id, file: catalog[id - 1].dataset_label, pack: "customers" })))
    const viewport = page.viewportSize()
    try {
      assert.equal(linkedDashboard.row_count, 64)
      assert.deepEqual(linkedDashboard.columns, ["record_date", "identity", "source_dataset", "match_status", "Units sold", "Net sales"])
      await page.setViewportSize({ width: 1360, height: 880 })
      await goto("/datasets/98")
      const table = page.getByRole("table", { name: "Preview rows for linked-products-9-10.parquet" })
      await table.waitFor()
      assert.deepEqual(await table.getByRole("columnheader").allTextContents(), ["Date", "Identity", "Source", "Match status", "Units sold", "Net sales"])
      await shot("linked-dataset", table)
      await page.getByText("Match summary", { exact: true }).click()
      await shot("linked-summary", page.getByRole("heading", { name: "Combined totals by match" }))
      await page.getByRole("link", { name: "Edit match", exact: true }).click()
      await page.waitForURL("**/datasets/entity-matching?from=98")
      await role("heading", "Edit match").waitFor()
      await page.getByRole("group", { name: "Combined total 2" }).waitFor()
      assert.equal(await field("Dataset name").inputValue(), "linked-products-9-10")
      await field("Dataset name").fill("Store and online products - revised")
      await shot("linked-edit-name", field("Dataset name"))
      await select("Date range", "custom")
      await role("button", "Use shared dates").click()
      assert.equal(await field("Start date").inputValue(), "2025-01-02")
      assert.equal(await field("End date").inputValue(), "2025-02-01")
      await page.getByRole("checkbox", { name: /These columns measure the same thing/ }).check()
      await shot("linked-shared-dates", field("Start date"))
      await role("button", "Save changes").click()
      await page.waitForURL("**/datasets/98")
      await role("heading", "Store and online products - revised.parquet").waitFor()
      assert.equal(linkedDashboard.row_count, 62)
      await shot("linked-shared-result", page.getByText("Matching dates", { exact: true }))
      await role("link", "Edit match").click()
      await select("Date range", "all")
      await page.getByRole("checkbox", { name: /These columns measure the same thing/ }).check()
      await role("button", "Save changes").click()
      await page.waitForURL("**/datasets/98")
      await role("heading", "Store and online products - revised.parquet").waitFor()
      assert.equal(linkedDashboard.row_count, 64)
      await goto("/dashboard?dataset=98")
      await page.getByText("2025-01-01", { exact: true }).first().waitFor()
      assert.equal(await field("Start date").inputValue(), "2025-01-01")
      assert.equal(await field("End date").inputValue(), "2025-02-02")
      const line = page.locator("#dashboard-evidence path.recharts-line-curve").first()
      await line.waitFor({ state: "visible" })
      assert.ok((await line.getAttribute("d"))?.includes("M"))
      await page.waitForFunction(() => {
        const lines = [...document.querySelectorAll("#dashboard-evidence path.recharts-line-curve")]
        return lines.length === 2 && lines.every(line => {
          const stroke = line.getAttribute("stroke-dasharray")
          return line.getTotalLength() > 0 && (!stroke || parseFloat(stroke) >= line.getTotalLength() * .98)
        })
      })
      await shot("linked-dashboard", page.locator("#dashboard-evidence"))
    } finally {
      linkedDashboard = undefined
      await page.setViewportSize(viewport)
    }
  })
  await capture("forecast", async () => {
  await goto("/business-analysis/forecasts?dataset=1")
  await role("combobox", "Select forecast metric").selectOption("orders")
  await role("heading", "Forecast Trend").waitFor({ timeout: 30_000 })
  await select("Group by", "weekly")
  await select("Dimension column", "branch")
  await page.getByText("Unique values", { exact: true }).waitFor()
  await page.getByRole("combobox", { name: "Unique values" }).selectOption({ label: "North Shop" })
  await page.getByRole("checkbox", { name: "Business has seasonal activity" }).check({ timeout: 30_000 })
  await role("heading", "Forecast Trend").waitFor({ timeout: 30_000 })
  await shot("forecast-setup", page.getByText("Forecast setup", { exact: true }).first(), "start", -12)
  await shot("store-forecast-chart", role("heading", "Forecast Trend"), "start", -12)
  await goto("/business-analysis/forecasts?dataset=13")
  await role("combobox", "Select forecast metric").selectOption("service_orders", { timeout: 30_000 })
  await select("Group by", "weekly")
  await role("heading", "Forecast Trend").waitFor({ timeout: 30_000 })
  await role("link", "Forecasts").and(page.locator('[aria-current="page"]')).waitFor()
  await shot("forecast-navigation", role("heading", "Business Analysis"), "start", -14)
  await shot("repair-forecast-setup", page.getByText("Forecast setup", { exact: true }).first(), "start", -12)
  await shot("repair-forecast-summary", page.getByText("Current Value", { exact: true }).first(), "center")
  await shot("forecast-chart-link", role("link", "View forecast chart"), "start", -24)
  await role("link", "View forecast chart").click()
  assert.equal(new URL(page.url()).hash, "#forecast-trend")
  await shot("repair-forecast-chart", role("heading", "Forecast Trend"), "start", -12)
  await shot("forecast-recommendation", role("region", "Forecast recommendation"))
  await select("Week starting", "2026-12-07")
  await fill("Weekly goal for service orders (optional)", "108")
  await shot("forecast-actions", role("button", "Test extra spending"))
  await role("button", "Test extra spending").click()
  await fill("Plan name", "Repair shop overtime")
  await role("combobox", "Records contain").selectOption("weekly")
  await shot("forecast-test-setup", field("Plan name"), "start", -90)
  await fill("Option 1 name", "Overtime")
  await choose("Overtime dataset", `repair-shop-overtime-weekly-${practiceWeek}.csv`)
  await select("Spending metric", "overtime_spend")
  await shot("forecast-expense", page.getByLabel(/^Spending metric/))
  await page.getByRole("checkbox", { name: /^These spending options/ }).check()
  await page.getByRole("checkbox", { name: /^I have considered/ }).check()
  await role("button", "Preview budget").click({ timeout: 30_000 })
  await page.getByRole("row").filter({ hasText: "17.51%" }).getByText("Suggested test", { exact: true }).waitFor()
  await shot("overtime-results", page.getByText("Spending test to consider", { exact: true }), "start", -20)
  await page.getByText("Detailed expense breakdown", { exact: true }).click()
  assert.match(await page.getByLabel("Compare expense breakdown for").locator("option:checked").innerText(), /17\.51%/)
  await shot("overtime-revenue-breakdown", role("region", "Modeled spending result breakdown"), "start")
  await page.getByText("Detailed expense breakdown", { exact: true }).click()
  assert.match(await role("region", "Spending test recommendation").innerText(), /17\.51%/)
  await shot("forecast-spending-recommendation", role("region", "Spending test recommendation"))
  const saveForecast = role("region", "Save forecast")
  await saveForecast.getByRole("button", { name: "Save forecast with spending test" }).click()
  await fill("Forecast name", "Repair shop overtime outlook")
  await shot("forecast-save", field("Forecast name"))
  await saveForecast.getByRole("button", { name: "Save forecast and spending test" }).click()
  await saveForecast.getByText("Forecast and spending test saved.").waitFor()
  await goto("/business-analysis/forecasts")
  await choose("Saved forecasts", /Repair shop overtime outlook/)
  await role("region", "Saved spending test").waitFor()
  await shot("forecast-reopen", role("heading", "Repair shop overtime outlook"))
  })
  await capture("budget", async () => {
  await goto("/budget-planner")
  const budgetFile = `service-budget-allocation-weekly-${practiceWeek}.csv`
  await fill("Plan name", "Workshop test")
  await fill("Total budget", "8000")
  await fill("Starts on Monday", "2026-12-07")
  await fill("Planning weeks", "4")
  await choose("Outcome dataset", budgetFile)
  await select("Result metric", "service_orders")
  await role("combobox", "Records contain").selectOption("weekly")
  await shot("budget", field("Starts on Monday"))
  for (const [index, name, key] of [[1, "Workshops", "workshop_spend"], [2, "Partnerships", "partner_spend"]]) {
    await fill("Option " + index + " name", name)
    await choose(name + " dataset", budgetFile)
    await page.getByLabel(/^Spending metric/).nth(index - 1).selectOption(key)
  }
  await page.getByRole("checkbox", { name: /^These spending options/ }).check()
  await page.getByRole("checkbox", { name: /^I have considered/ }).check()
  await role("button", "Preview budget").click()
  await page.setViewportSize({ width: 1200, height: 550 })
  await shot("budget-results", role("region", "Recommended spending test"), "start", -20)
  await page.setViewportSize({ width: 1200, height: 680 })
  await page.getByText("Detailed expense breakdown", { exact: true }).click()
  await shot("budget-result-breakdown", role("region", "Modeled spending result breakdown"), "start", -20)
  })
  await capture("decisions", async () => {
  await goto("/decisions")
  await shot("decisions", page.getByText("Your decisions", { exact: true }).first())
  })
  await capture("connections", async () => {
    const client = await page.context().newCDPSession(page)
    try {
      await client.send("Emulation.setTimezoneOverride", { timezoneId: "America/Halifax" })
      await goto("/connections")
      await shot("connections", role("button", /Add/).first())
      await role("button", "Add PostgreSQL").click()
      await page.getByText("Automatic sync", { exact: false }).first().click()
      const zone = page.getByText("Sync time zone: America/Halifax")
      await zone.waitFor()
      assert.equal(practiceConnection.sync_timezone, "America/Halifax")
      await zone.locator('a[href="/settings#regional-settings"]').waitFor()
      await fill("At local time", "08:00")
      await field("At local time").blur()
      await shot("connection-timezone", zone)
      const save = page.waitForRequest(request => request.url().endsWith("/71/schedule"))
      await role("button", "Save schedule").click()
      const payload = (await save).postDataJSON()
      assert.equal(payload.timezone, "America/Halifax")
      assert.equal(payload.time_of_day, "08:00")
      await client.send("Emulation.setTimezoneOverride", { timezoneId: "America/Vancouver" })
      await page.reload()
      await page.getByText("Automatic sync", { exact: false }).first().click()
      await zone.locator('a[href="/settings#regional-settings"]').waitFor()
      assert.equal(await field("At local time").inputValue(), "08:00")
    } finally {
      await client.detach()
      practiceConnection = undefined
    }
  })
  await capture("help", async () => {
  await goto("/help")
  await page.getByText("Browse chapter guides", { exact: true }).click()
  await shot("help", page.getByRole("heading", { name: "Step-by-step product guides", exact: true }))
  })
} finally {
  await chrome.close()
}
assert.deepEqual(failures, [], "Guide capture groups that failed")
