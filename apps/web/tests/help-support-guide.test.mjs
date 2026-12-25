import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import test from "node:test"
import vm from "node:vm"

const require = createRequire(import.meta.url), ts = require("typescript")
const source = readFileSync(new URL("../app/dashboard/help/page.tsx", import.meta.url), "utf8")
const ast = ts.createSourceFile("help.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
const names = ["gettingStartedItems", "faqItems", "referenceChapters"]
const declarations = ast.statements.filter(node => ts.isVariableStatement(node)
  && node.declarationList.declarations.some(item => names.includes(item.name.getText(ast))))
const loaded = { exports: {} }
vm.runInNewContext(ts.transpileModule(`${declarations.map(node => node.getText(ast)).join("\n")}\nexport { ${names.join(", ")} }`, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { module: loaded, exports: loaded.exports })
const { gettingStartedItems, faqItems, referenceChapters } = loaded.exports
const chapter = id => JSON.stringify(referenceChapters.find(item => item.id === `reference-${id}`))
const read = path => readFileSync(new URL(path, import.meta.url), "utf8")

test("help updates retain checklist progress identities and all existing manual anchors", () => {
  assert.deepEqual(Array.from(gettingStartedItems, item => item.id), ["dataset", "metrics", "analysis", "decision", "learning"])
  assert.equal(referenceChapters.length, 13)
  assert.equal(new Set(referenceChapters.map(item => item.id)).size, 13)
  assert.equal(new Set(faqItems.map(item => item.question)).size, faqItems.length)
  for (const item of gettingStartedItems) assert.match(item.href, /^\/(?:dashboard|datasets|business-analysis|decisions)(?:[/?#]|$)/)
  assert.match(source, /href=\{`#\$\{chapter.id\}`\}/)
  assert.match(source, /id=\{chapter.id\}/)
  assert.doesNotMatch(source, /href: "\/dashboard\/insights|href: "\/relationships\/explorer/)
})

test("dashboard guidance documents the Filters tab and retained date and dimension selection", () => {
  const text = chapter("dashboards")
  for (const label of ["Filters", "Date column", "Dimension column", "Unique values", "Search values", "Clear dimension filter"]) assert.ok(text.includes(label), label)
  assert.match(text, /Closing Filters does not clear/)
  assert.match(text, /empty value selection is not treated as all rows/)
  assert.match(text, /Decision Performance uses decision records/)
  assert.match(text, /no longer have an Analysis panel/)
  const page = read("../app/dashboard/page.tsx")
  assert.match(page, /id="dashboard-filters-toggle"/)
  assert.match(page, /hidden=\{!showFiltersPanel\}/)
})

test("dashboard date guidance matches the explicit one-year-to-date range", () => {
  const text = chapter("dashboards"), page = read("../app/dashboard/page.tsx")
  assert.match(text, /Start date and End date normally default to the past year through today/)
  assert.match(text, /If that window misses all records, the dashboard uses the available historical dates/)
  assert.match(text, /Click Use available dates if a custom selection has no records/)
  assert.match(page, /useState\(\(\) => dashboardDateRange\(\)\)/)
  assert.doesNotMatch(page, /<option value="5y"|<option value="all"|\["5y", "5Y"\]|\["all", "All"\]/)
  assert.match(JSON.stringify(faqItems), /Start date and End date/)
})

test("Business Analysis is the documented analysis entry and date and dimension filtering is explained for each workflow", () => {
  assert.match(chapter("orientation"), /cross-dataset decision-intelligence/)
  assert.match(chapter("analysis"), /choose Add dataset, search by name/)
  assert.match(chapter("analysis"), /Outcome \/ revenue metric/)
  assert.match(chapter("analysis"), /Modeled input contributions/)
  assert.match(chapter("analysis"), /One dataset is enough for a report/)
  assert.match(chapter("analysis"), /Remove dataset clears just that source/)
  assert.match(chapter("analysis"), /old Insights links redirect to Business Analysis/)
  assert.match(chapter("analysis"), /choose its Dimension column and add Unique values/)
  assert.match(chapter("analysis"), /Each source's|each source's preselected Date column/)
  assert.match(chapter("relationships-alerts"), /independent Dimension column filter/)
  assert.match(chapter("joins"), /Each source has its own dimension filter/)
  assert.match(chapter("troubleshooting"), /Retry filtered dashboard/)
})

test("all business tools have focused setup guidance and current decision entry labels", () => {
  const text = chapter("analysis")
  for (const label of ["Analysis tool dropdown", "Return on spend", "Profitability", "Customer retention", "Sales conversion", "Cash flow planning", "Spending Tests", "Assess a recorded business change"]) assert.ok(text.includes(label), label)
  for (const limit of ["not automatically net profit", "Too early to tell", "same people or opportunities", "Week-end balances", "Only check that sales are credited once using the same method if true", "Without that confirmation, no leading channel is named"]) assert.ok(text.includes(limit), limit)
  assert.match(chapter("decisions"), /Create decision opens the form/)
  assert.match(chapter("decisions"), /Continue decision reopens an unfinished decision/)
  assert.doesNotMatch(source, /Decision draft link|Decision draft opens/)
  assert.match(JSON.stringify(faqItems), /Business Analysis in the sidebar, then select the Business impact tab near the top of the page/)
  assert.match(text, /Business impact tab near the top of the page\. On smaller screens, choose Business impact from the Analysis tool dropdown/)
})

test("entity matching saves directly and only pauses for uncertain identities", () => {
  const answer = faqItems.find(item => item.question === "Does Entity Matching create an analysis dataset?").answer
  assert.match(answer, /Click Create matched dataset to create and open the linked dataset/)
  assert.match(answer, /If uncertain identities need confirmation/)
  assert.doesNotMatch(answer, /Preview matches|Save linked history/)
})

test("report timing guidance matches the 30-observation daily default and pair-specific calendar lags", () => {
  const text = chapter("analysis")
  assert.match(text, /select at least one metric from another dataset in the Input \/ expense metrics dropdown/)
  assert.match(text, /Open Business Analysis in the sidebar and select the Business impact tab near the top of the page/)
  assert.match(text, /Assessment setup, Assessment preview and Saved assessments/)
  assert.match(text, /Edit decision pencil beside Decision to review/)
  assert.match(text, /Decision to review lists only active decisions with a recorded action and saved multi-dataset analysis evidence/)
  assert.match(text, /Business impact analysis derives its title and question from the selected decision/)
  assert.match(text, /Analyze business impact runs the assessment and opens its preview without saving or creating a decision/)
  assert.match(text, /no relationship shortcuts inside the assessment form/)
  assert.match(text, /Open the earlier analysis is retained only when a specific evidence report is linked/)
  assert.match(text, /Minimum historical observations defaults to 30/)
  assert.match(text, /limited to 12/)
  assert.match(text, /does not test lag zero, reverse order, or input against input/)
  assert.match(text, /Each input is tested against the later outcome/)
  assert.match(text, /Twelve monthly observations do not meet the default minimum of 30/)
  assert.match(read("../features/reports/types.ts"), /minimum_observations: Math.max\(MINIMUM_RELATIONSHIP_OBSERVATIONS/)
  assert.match(read("../features/relationships/direction-options.ts"), /Automatic \(recommended\)/)
  assert.match(text, /Below the datasets and settings, find Outcome and input metrics/)
  assert.match(text, /first input turns on correlation and reveals Relationship analysis directly below/)
  assert.doesNotMatch(text, /Minimum matching|Timing to test/)
  assert.match(text, /Business Analysis and Relationships share the same new-analysis defaults/)
  assert.match(chapter("relationships-alerts"), /Spearman, daily Group by, Sum aggregation, 30 Minimum historical observations and Maximum lag 12/)
  assert.match(chapter("relationships-alerts"), /Maximum lag tests zero through that limit/)
})

test("indexed comparisons and seasonality include their interpretation limits", () => {
  const text = chapter("analysis")
  assert.match(text, /shared positive baseline date as 100/)
  assert.match(text, /120 means 20 percent above/)
  assert.match(text, /original values and units/)
  assert.match(text, /does not force seasonal adjustment/)
  assert.match(text, /insufficient/)
  assert.match(text, /Seasonal forecasting validates/)
})

test("weekly delivery documents independent settings, fixed weekly grouping and safe removal", () => {
  const text = chapter("analysis")
  assert.match(text, /Under Saved reports, choose one saved report for each selected analysis/)
  assert.match(text, /New setups start with no analyses selected/)
  assert.match(text, /Existing weekly setups reopen with their saved selections/)
  assert.match(text, /review metrics, date columns, dimension filters/i)
  assert.match(text, /Weekly target under each selected metric/)
  assert.doesNotMatch(text, /Expand Weekly targets/)
  assert.doesNotMatch(text, /leave its saved report unselected|Performance Insights is selected by default/i)
  assert.match(text, /Previewing does not save or change the existing weekly setup/)
  assert.match(text, /After a successful preview, choose Save report for the first setup or Save changes/)
  assert.match(text, /Each workspace has one current weekly report/)
  assert.match(text, /Changing the setup requires another preview before saving/)
  assert.doesNotMatch(text, /Save and preview|Save weekly settings|Unsaved weekly settings are saved first/)
  assert.match(text, /latest completed week/)
  assert.match(text, /rolling three years/)
  assert.match(text, /enables automatic delivery to the workspace owner every Monday/)
  assert.match(text, /Existing explicitly paused schedules stay paused/)
  assert.match(text, /independent of Business Analysis/)
  assert.match(text, /last completed Monday-Sunday is analyzed daily/)
  assert.match(text, /daily and as a whole week/)
  assert.match(text, /Whole-week assessment compares each selected metric with its normal weekly range/)
  assert.match(text, /earlier relationship history is grouped into complete weeks/)
  assert.match(text, /Email workspace owner emails it only to the workspace owner/)
  assert.match(text, /Sending does not save unsaved changes/)
  assert.match(text, /daily lags are not interpreted as weeks/i)
  assert.match(text, /forecast-only report/)
  assert.match(text, /Weekly grouping shows four future weeks/)
  assert.match(text, /Linked decisions and datasets are kept/)
  assert.match(text, /Deleting a saved snapshot does not remove independent weekly settings or change delivery/)
})

test("connector guidance matches the current 90-day initial request and bounded three-year history", () => {
  const text = chapter("data-ingestion")
  assert.match(text, /latest 90 days first/)
  assert.match(text, /rolling three years/)
  assert.match(text, /at most 30 days/)
  assert.match(text, /Manual date ranges longer than 90 days/)
  assert.match(text, /Connector records older than three years are removed by source date where available, even after you disconnect/)
  assert.match(read("../../api/app/modules/datasets/router.py"), /INITIAL_CONNECTOR_SYNC_DAYS = 90/)
  assert.match(read("../../api/app/modules/datasets/router.py"), /INITIAL_CONNECTOR_BACKFILL_MONTHS = 36/)
})

test("decision guidance keeps creation central, report evidence scoped and drafts distinct from recorded actions", () => {
  const text = chapter("decisions")
  assert.match(text, /Open Decisions and choose Create decision/)
  assert.match(text, /only the selected report metrics/)
  assert.match(text, /unique generated decision name/)
  assert.match(text, /explicitly save the decision/)
  assert.match(text, /updating a decision edits that record/)
  assert.match(text, /separate archived-history section/)
})

test("support request types, workspace context and native diagnostic form remain available", () => {
  for (const type of ["support", "bug", "feature"]) assert.ok(source.includes(`openSupportForm("${type}")`))
  assert.match(source, /await submitSupportRequest\(/)
  assert.match(source, /page_url: window.location.href/)
  assert.match(source, /user.id,\s*activeWorkspaceId,/)
  assert.match(source, /onSubmit=\{handleSupportSubmit\}/)
  assert.match(source, /Never send passwords, API keys/)
})
