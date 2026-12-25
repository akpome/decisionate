import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import vm from "node:vm"
import test from "node:test"

const require = createRequire(import.meta.url), ts = require("typescript"), React = require("react")
const { renderToStaticMarkup } = require("react-dom/server")
const read = path => readFileSync(new URL(path, import.meta.url), "utf8")
function load(path, imports = {}) {
  const loaded = { exports: {} }
  vm.runInNewContext(ts.transpileModule(read(path), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText,
    { module: loaded, exports: loaded.exports, require: key => imports[key] || require(key), Intl, Date })
  return loaded.exports
}
const { WeeklyIntelligenceReport } = load("../features/reports/weekly-intelligence.tsx", {
  "@/features/dashboard/components/forecast-chart": { ForecastChart: () => null },
  "next/link": ({ children, ...props }) => React.createElement("a", props, children),
  "./types": { formatReportValue: value => value === null ? "Unavailable" : new Intl.NumberFormat("en", { maximumFractionDigits: 2 }).format(value) },
  "@/features/datasets/components/dimension-filter": { dimensionFilterLabel: value => `${value.column}: ${value.values.join(", ")}` },
  "./report-anomalies": { ...load("../features/reports/report-anomalies.tsx", { "./types": {} }),
    ReportAnomalies: ({ title }) => React.createElement("h4", null, title) },
})
const { intelligenceDraft } = load("../features/decisions/lib/intelligence-draft.ts")
const zones = load("../components/timezone-select.tsx", {
  "./canadian-timezones": load("../components/canadian-timezones.ts"),
})
const { timezoneGroups } = zones
const { completedWeek, initialReportingTimezone, reportingWeek, WeeklyTimezone } = load("../features/reports/weekly-timezone.tsx", {
  "@/components/timezone-select": zones,
})
const window = { start: "2026-11-02", end: "2026-11-08" }
function report() {
  return { status: "ready", definition: { dimension_filters: [] }, decisions: [], limitations: ["No causation claim."], metrics: [{ id: "1:sales", dataset_id: 1, label: "Sales", dataset_label: "Store", aggregation: "sum" }],
    intelligence: { version: "weekly_intelligence.v1", as_of: "2026-11-09T09:00:00+00:00", reporting_timezone: "UTC", summary: "Sales changed; investigate the source.", narrative_source: "rules", default_finding_count: 5,
      prioritization: "Unusual complete weeks first.", findings: [{ id: "finding-1", title: "Sales changed", observation: "Sales fell by 10%.", metric_ids: ["1:sales"], window, previous_window: window,
        continuity: "Reported last week", relevance: "Check the records.", rank_basis: "Unusual week", limitations: ["No attribution."], related_decision_id: null,
        evidence: { current: 90, previous: 100, change: -10, change_percent: -10, coverage: [7, 7], unusual_periods: [] } }],
      investigations: [], recommendations: [{ id: "action-1", finding_id: "finding-1", action: "Review the store records.", success_metric_id: "1:sales", expected_direction: "Determine a response.", priority: "Review first", limitations: ["Not a causal estimate."], related_decision_id: null }],
      decisions: [], quality: ["Missing observations are not zero."], forecast_status: "No forecast was calculated.", sources: [] } }
}
const render = (value, onReview) => renderToStaticMarkup(React.createElement(WeeklyIntelligenceReport, { report: value, snapshot: React.createElement("div", null, "KPI totals"), busy: false, onReview }))

test("weekly report places findings and their actions before the charts without changing frozen evidence", () => {
  const value = report(), before = JSON.stringify(value), html = render(value, () => {})
  let position = -1
  for (const label of ["This week at a glance", "What deserves attention", "Next step", "Business performance", "Connections worth investigating", "Decisions and outcomes", "Data quality and coverage"]) {
    const next = html.indexOf(label); assert.ok(next > position); position = next
  }
  assert.match(html, /Supporting evidence/); assert.match(html, /Create decision/)
  assert.match(html, /Sales fell by 10%/)
  assert.equal(html.split("Review the store records.").length - 1, 1)
  assert.match(html, /Result to track: Sales/)
  assert.match(html, /Daily and whole-week anomaly checks/)
  assert.match(html, /Whole-week anomaly detection/); assert.match(html, /Daily anomaly detection/)
  assert.match(html, /2026-11-09 09:00:00 UTC/)
  assert.equal(JSON.stringify(value), before)
})

test("daily alerts explain the recorded result and its distance from the historical range before the next step", () => {
  const value = report()
  const finding = value.intelligence.findings[0]
  finding.evidence.assessment_grain = "daily"
  finding.evidence.unusual_periods = [
    { period: "2026-11-07", value: 78, lower: 23.81, upper: 70.44, expected: 47.13, deviation: 30.87, direction: "high" },
    { period: "2026-11-08", value: 19, lower: 24, upper: 50, expected: 37, deviation: -18, direction: "low" },
  ]
  value.anomaly_analysis = { metrics: [{ anomalies: finding.evidence.unusual_periods }] }
  value.weekly_anomaly_analysis = { metrics: [{ anomalies: [], evaluated_observations: 1 }] }
  const html = render(value)
  assert.match(html, /2 unusual days, with 2 metric flags across 1 metric/)
  assert.match(html, /None detected in the weeks assessed/)
  assert.match(html, /2026-11-07:<\/strong> Recorded 78\. The expected daily range was 23\.81 to 70\.44\. The result was 7\.56 above the upper end/)
  assert.match(html, /2026-11-08:<\/strong> Recorded 19\. The expected daily range was 24 to 50\. The result was 5 below the lower end/)
  assert.match(html, /The range is based on earlier records\. It is not a target/)
  assert.ok(html.indexOf("Why it was flagged") < html.indexOf("Next step"))
  assert.ok(html.indexOf("Recorded 78") < html.indexOf("Supporting evidence"))
})

test("whole-week alerts use the full report week and do not round a small gap to zero", () => {
  const value = report()
  const { evidence } = value.intelligence.findings[0]
  evidence.assessment_grain = "weekly"
  evidence.unusual_periods = [{ period: window.start, value: 90, lower: 90.004, upper: 120, direction: "low" }]
  const html = render(value)
  assert.match(html, /2026-11-02 to 2026-11-08:<\/strong> Recorded 90\. The expected weekly range was 90 to 120\. The result was slightly below the lower end of that range before rounding/)
  assert.doesNotMatch(html, /0 below the lower end/)
})

test("read-only, limited coverage and active-decision reports do not invite duplicate adoption", () => {
  assert.doesNotMatch(render(report()), /Create decision/)
  const limited = render({ ...report(), status: "limited_coverage" }, () => {})
  assert.doesNotMatch(limited, /Create decision/)
  assert.ok(limited.indexOf("usable results from at least two datasets") < limited.indexOf("What deserves attention"))
  const value = report(); value.intelligence.recommendations[0].related_decision_id = 42
  const html = render(value, () => {})
  assert.doesNotMatch(html, /Create decision/); assert.match(html, /href="\/decisions\/42"/)
  value.intelligence.findings[0].related_decision_id = 42
  assert.equal((render(value, () => {}).match(/href="\/decisions\/42"/g) || []).length, 1)
})

test("older recommendations without a matching finding remain readable but cannot create a broken draft", () => {
  const value = report(); value.intelligence.findings = []
  const html = render(value, () => {})
  assert.match(html, /Other recorded next steps/)
  assert.match(html, /Review the store records/)
  assert.doesNotMatch(html, /Create decision|href="#finding-1"/)
})

test("central draft prefill carries the finding scope but leaves success criteria and approval to the user", () => {
  const value = report(), before = JSON.stringify(value), draft = intelligenceDraft(value, "finding-1")
  assert.equal(draft.action, "Review the store records.")
  assert.equal(draft.outcome, "1:sales")
  assert.match(draft.reasoning, /Sales fell/); assert.match(draft.reasoning, /No attribution/)
  assert.equal(draft.expected_outcome, undefined); assert.equal(draft.status, undefined)
  assert.equal(intelligenceDraft(value, "missing"), null)
  assert.equal(JSON.stringify(value), before)
  const source = read("../app/dashboard/decisions/new/page.tsx")
  assert.match(source, /finding_id: selectedFindingId/)
  assert.match(source, /outcomeLocked=\{Boolean\(selectedFindingId\)\}/)
  assert.match(read("../features/reports/report-workspace.tsx"), /query.set\("finding", findingId\)/)
})

test("source labels and evidence text are escaped and an empty report remains useful", () => {
  const value = report(); value.intelligence.summary = "<script>alert(1)</script>"
  assert.doesNotMatch(render(value), /<script>/)
  value.intelligence.findings = []; value.intelligence.recommendations = []
  assert.match(render(value), /No supported priority change/)
  assert.match(render(value), /No supported action/)
})

test("timezone selection respects local Monday boundaries and DST", () => {
  const instant = new Date("2026-11-09T01:00:00Z")
  assert.equal(completedWeek("UTC", instant).end, "2026-11-08")
  assert.equal(completedWeek("America/Halifax", instant).end, "2026-11-01")
  assert.equal(completedWeek("America/Halifax", new Date("2026-11-09T05:00:00Z")).start, "2026-11-02")
  assert.equal(completedWeek("America/Halifax", new Date("2026-03-09T05:00:00Z")).end, "2026-03-08")
  assert.equal(completedWeek("America/Halifax", new Date("2026-07-06T03:30:00Z")).end, "2026-07-05")
  assert.equal(completedWeek("America/Halifax", new Date("2026-12-21T03:30:00Z")).end, "2026-12-13")
})

test("new weekly setups detect supported browser zones without overriding saved schedules", t => {
  let local = "America/Halifax"
  const original = Intl.DateTimeFormat.prototype.resolvedOptions
  t.mock.method(Intl.DateTimeFormat.prototype, "resolvedOptions", function () {
    if (local === null) throw new Error("Timezone unavailable")
    return { ...original.call(this), timeZone: local }
  })
  const settings = { definition: null, reporting_timezone: "UTC",
    available_timezones: ["UTC", "America/Halifax", "America/Toronto", "Asia/Kolkata"] }
  assert.equal(initialReportingTimezone(settings), "America/Halifax")
  assert.equal(initialReportingTimezone({ ...settings, workspace_timezone: "America/Toronto" }), "America/Toronto")
  assert.equal(initialReportingTimezone({ ...settings, definition: { reporting_timezone: "UTC" } }), "UTC")
  assert.equal(initialReportingTimezone({ ...settings, definition: {}, reporting_timezone: "America/Toronto" }), "America/Toronto")
  local = "Asia/Calcutta"
  assert.equal(initialReportingTimezone(settings), "Asia/Kolkata")
  assert.equal(initialReportingTimezone({ ...settings, available_timezones: undefined }), "Asia/Kolkata")
  local = "America/Montreal"
  assert.equal(initialReportingTimezone(settings), "America/Toronto")
  local = "Europe/London"
  assert.equal(initialReportingTimezone(settings), "UTC")
  local = null
  assert.equal(initialReportingTimezone({ ...settings, reporting_timezone: "America/Toronto" }), "America/Toronto")
})

test("Atlantic Time is discoverable and retains the canonical Halifax timezone", () => {
  const html = renderToStaticMarkup(React.createElement(zones.TimezoneSelect, { label: "Workspace time zone", zone: "America/Halifax", onChange() {} }))
  assert.match(html, /<option value="America\/Halifax" selected="">Halifax, NS - Atlantic Time \(AST\/ADT\)<\/option>/)
  assert.equal(html.match(/value="America\/Halifax"/g).length, 1)
})

test("timezones use recognizable names, modern server IDs, and separate fixed offsets", () => {
  const available = ["UTC", "America/Halifax", "America/St_Johns", "America/Toronto", "America/Winnipeg",
    "America/Edmonton", "America/Vancouver", "America/Regina", "America/Whitehorse", "America/Anchorage",
    "Pacific/Honolulu", "Asia/Calcutta", "Asia/Kolkata", "Europe/Kyiv", "Asia/Kathmandu",
    "Africa/Lagos", "Europe/London", "Australia/Adelaide", "Australia/Darwin", "Pacific/Chatham",
    "Etc/GMT+4", "Etc/GMT-5", "Unknown/Timezone"]
  const groups = timezoneGroups(available)
  const options = groups.flatMap(group => group.options)
  const labels = new Map(options.filter(option => !option.cityChoice).map(option => [option.value, option.label]))
  for (const [zone, expected] of [
    ["America/Toronto", "Toronto, ON - Eastern Time"],
    ["America/Winnipeg", "Winnipeg, MB - Manitoba Standard Time"],
    ["America/Edmonton", "Edmonton, AB - Alberta Time"],
    ["America/Vancouver", "Vancouver, BC - Pacific Time"],
    ["America/St_Johns", "St. John's, NL - Newfoundland Time"],
    ["America/Regina", "Regina, SK - Central Standard Time"],
    ["Asia/Kolkata", "India Standard Time (Kolkata)"],
    ["Australia/Adelaide", "Australian Central Time (Adelaide)"],
    ["Etc/GMT+4", "UTC-04:00 (fixed)"],
    ["Etc/GMT-5", "UTC+05:00 (fixed)"],
  ]) assert.equal(labels.get(zone), expected)
  assert.equal(labels.has("Asia/Calcutta"), false)
  assert.equal(labels.has("Unknown/Timezone"), false)
  assert.ok(options.every(option => available.includes(option.value)))
  assert.equal(options.length, new Set(options.map(option => option.cityChoice ?? option.value)).size)
  assert.equal(groups.at(-1).label, "Fixed UTC offsets (no daylight saving)")
  assert.equal(groups.at(-1).options.length, 2)
  assert.equal(completedWeek("Etc/GMT+4", new Date("2026-07-06T03:30:00Z")).end, "2026-06-28")
  const fallback = timezoneGroups().flatMap(group => group.options)
  assert.ok(fallback.some(option => option.value === "Asia/Kolkata"))
  assert.ok(fallback.some(option => option.value === "Etc/GMT-14"))
})

test("Canada lists every official timezone location and major cities, with accurate regional exceptions", () => {
  // Canadian rows of IANA zone.tab, plus backward aliases where available.
  const official = ["St_Johns", "Halifax", "Glace_Bay", "Moncton", "Goose_Bay", "Blanc-Sablon", "Toronto",
    "Iqaluit", "Atikokan", "Winnipeg", "Resolute", "Rankin_Inlet", "Regina", "Swift_Current", "Edmonton",
    "Cambridge_Bay", "Inuvik", "Vancouver", "Creston", "Dawson_Creek", "Fort_Nelson", "Whitehorse", "Dawson"]
    .map(city => "America/" + city)
  const legacy = ["America/Montreal", "America/Thunder_Bay", "America/Yellowknife", "America/Rainy_River", "America/Coral_Harbour"]
  const group = timezoneGroups(["UTC", ...official, ...legacy]).find(item => item.label === "Canada - cities")
  assert.ok(group)
  const choices = group.options
  for (const value of official) assert.ok(choices.some(option => option.value === value && !option.cityChoice), value)
  const city = name => choices.find(option => option.label.startsWith(name + ","))
  for (const [name, zone] of [
    ["Charlottetown", "Halifax"], ["Fredericton", "Moncton"], ["Saint John", "Moncton"], ["St. John's", "St_Johns"],
    ["Ottawa", "Toronto"], ["Quebec City", "Toronto"], ["Gatineau", "Toronto"], ["Montreal", "Montreal"],
    ["Calgary", "Edmonton"], ["Saskatoon", "Regina"], ["Victoria", "Vancouver"], ["Whitehorse", "Whitehorse"],
    ["Yellowknife", "Yellowknife"], ["Iqaluit", "Iqaluit"], ["Creston", "Creston"], ["Fort St. John", "Dawson_Creek"],
    ["Kenora", "Winnipeg"], ["Coral Harbour", "Coral_Harbour"], ["Happy Valley-Goose Bay", "Goose_Bay"],
  ]) assert.equal(city(name)?.value, "America/" + zone, name)
  for (const name of ["Saguenay", "Sherbrooke", "Trois-Rivieres", "Drummondville", "Kingston", "Belleville",
    "Quinte West", "Peterborough", "Oshawa", "Hamilton", "St. Catharines", "Niagara Falls", "Kitchener",
    "Cambridge", "Waterloo", "Brantford", "Guelph", "London", "Windsor", "Barrie", "Greater Sudbury",
    "Thunder Bay", "Lethbridge", "Red Deer", "Kelowna", "Kamloops", "Chilliwack", "Abbotsford", "Mission", "Nanaimo"]) {
    assert.ok(city(name), name)
  }
  assert.equal(choices.length, new Set(choices.map(option => option.cityChoice ?? option.value)).size)
  assert.ok(choices.every(option => official.includes(option.value) || legacy.includes(option.value)))
})

test("reporting week uses server timezone rules even when browser dates differ", () => {
  const settings = { reporting_timezone: "UTC", window: { start: "2026-12-14", end: "2026-12-20" },
    available_timezones: ["UTC", "America/Winnipeg", "America/Edmonton"],
    timezone_week_ends: { "America/Edmonton": "2026-12-13" } }
  assert.deepEqual(JSON.parse(JSON.stringify(reportingWeek("America/Winnipeg", settings))), settings.window)
  assert.deepEqual(JSON.parse(JSON.stringify(reportingWeek("America/Edmonton", settings))), {
    start: "2026-12-07", end: "2026-12-13",
  })
})

test("previously saved timezones remain visible and use server dates when the browser cannot resolve them", () => {
  const html = renderToStaticMarkup(React.createElement(WeeklyTimezone, {
    zone: "Unknown/Timezone", onChange() {},
    settings: { available_timezones: ["UTC"], reporting_timezone: "Unknown/Timezone", window },
  }))
  assert.ok(html.includes("Unknown/Timezone"))
  assert.ok(html.includes("/settings#regional-settings"))
  assert.ok(!html.includes("<select"))
  assert.ok(html.includes("2026-11-02 to 2026-11-08 / Monday-Sunday"))
})

test("filtered scope stays visible and unsupported timing is not presented as a delay", () => {
  const value = report()
  value.definition.dimension_filters = [{ dataset_id: 1, column: "region", values: ["West"] }]
  value.intelligence.investigations = [{ relationship_id: "pair", metric_ids: ["1:sales"], finding_ids: ["finding-1"],
    status: "not_established", summary: "Not enough matched history.", coefficient: null, lag: 0,
    lag_unit: "calendar weekly periods", observations: 12, history_window: window, limitations: ["insufficient_overlap"] }]
  const html = render(value)
  assert.match(html, /region: West/)
  assert.match(html, /No reliable delay established/)
  assert.doesNotMatch(html, /Observed delay: 0/)
  assert.match(html, /insufficient overlap/)
})
