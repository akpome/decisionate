import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import test from "node:test"
import vm from "node:vm"

const require = createRequire(import.meta.url)
const ts = require("typescript")
const { parse } = require("papaparse")
const { createElement } = require("react")
const { renderToStaticMarkup } = require("react-dom/server")
const read = path => readFileSync(new URL(path, import.meta.url), "utf8")
const library = JSON.parse(read("../features/support/practice-library.generated.json"))
const catalog = JSON.parse(read("../../../docs/knowledge-base/connector-catalog.json"))
const asset = filename => new URL("../public" + library.assetBase + filename, import.meta.url)

const compiled = { exports: {} }
vm.runInNewContext(ts.transpileModule(read("../features/support/practice-dates.ts"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { module: compiled, exports: compiled.exports, require })

const { refreshPracticeDates } = compiled.exports

test("the published practice library has a pack or format example for every catalog source", () => {
  assert.deepEqual(Object.keys(library.sources).sort(), catalog.sources.map(source => source.type).sort())
  for (const { pack, file } of Object.values(library.sources)) {
    const chapter = library.guides.find(guide => guide.id === pack)
    assert.ok(chapter?.samples, pack)
    assert.ok(chapter.files?.includes(file), file)
    assert.ok(readFileSync(asset(file)).length > 0, file)
    // ZIP entry names are stored as plain text in its directory.
    assert.ok(readFileSync(asset(chapter.samples)).includes(Buffer.from(file)), file)
  }
  for (const guide of library.guides) {
    for (const sample of guide.rolling ?? []) assert.ok(readFileSync(asset(sample)).length > 100)
  }
  assert.match(read("../app/dashboard/help/page.tsx"), /<PracticeLibrary\s*\/>/)
})

test("the Connections example keeps Halifax local time fixed across daylight saving", () => {
  const file = "halifax-sync-times.csv"
  assert.ok(library.guides.find(guide => guide.id === "source-formats").files.includes(file))
  const { data } = parse(readFileSync(asset(file), "utf8"), { header: true, skipEmptyLines: true })
  assert.equal(data.length, 12)
  assert.ok(data.every(row => row.local_time === "08:00" && row.time_zone === "America/Halifax"))
  assert.equal(data[0].utc_time, "12:00")
  assert.equal(data[6].utc_time, "11:00")
})

test("Help opens every guide and workbook directly in the browser", () => {
  for (const guide of [...library.guides, ...library.businessPacks, library.ownerWorkbook]) {
    assert.match(guide.pdf, /\.pdf$/)
    assert.ok(guide.pageCount > 0)
    assert.equal(readFileSync(asset(guide.pdf)).subarray(0, 5).toString(), "%PDF-")
  }
  const guide = read("../features/support/practice-library.tsx")
  const guideModule = { exports: {} }
  vm.runInNewContext(ts.transpileModule(guide, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, {
    module: guideModule, exports: guideModule.exports,
    require: name => name === "./practice-library.generated.json" ? { default: library } : require(name),
  })
  const markup = renderToStaticMarkup(createElement(guideModule.exports.PracticeLibrary))
  for (const entry of [...library.guides, ...library.businessPacks, library.ownerWorkbook]) {
    assert.ok(markup.includes(`href="${library.assetBase + entry.pdf}" target="_blank" rel="noopener noreferrer"`), entry.title)
  }
  assert.doesNotMatch(markup, /\sdownload(?:\s|=|>)/i)
  assert.doesNotMatch(markup, /href="[^"]+\.zip"/)
  assert.doesNotMatch(guide, /PowerPoint|\.slides/)
  assert.doesNotMatch(guide, /sampleFileUrl|chapter\.samples|getSampleFile/)
})

test("connected-business packs have matching datasets available for direct import", () => {
  assert.deepEqual(library.businessPacks.map(pack => pack.id), ["online-retail", "local-retail", "service-retail"])
  assert.match(read("../features/datasets/components/sample-datasets.tsx"), /\.\.\.library\.businessPacks/)
  assert.doesNotMatch(read("../features/support/practice-library.tsx"), /pack\.samples|Download datasets/)
  const names = new Set(library.guides.flatMap(guide => [...(guide.files ?? []), ...(guide.rolling ?? [])]))
  for (const pack of library.businessPacks) {
    for (const file of pack.files) {
      assert.ok(!names.has(file), file)
      names.add(file)
      assert.ok(readFileSync(asset(file)).length > 100, file)
      assert.ok(readFileSync(asset(pack.samples)).includes(Buffer.from(file)), file)
    }
    assert.equal(pack.rolling, undefined)
  }
})

test("Datasets carries the sample import controls", () => {
  const datasetPage = read("../app/dashboard/datasets/page.tsx")
  assert.match(datasetPage, /<SampleDatasets[\s\S]*?canAdd=\{canConfigureWorkspace\}[\s\S]*?onAdd=\{addSample\}/)
  assert.match(read("../features/datasets/components/sample-datasets.tsx"), /id="sample-datasets"/)
})

test("the latest finished week is selectable even after archived exercise dates are stale", () => {
  for (const [filename, expectedLast] of [
    ["service-budget-allocation-weekly.csv", "2028-03-13"],
    ["repair-shop-overtime-weekly.csv", "2028-03-13"],
    ["weekly-shop-targets.csv", "2028-03-19"],
    ["weekly-shop-forecast.csv", "2028-03-13"],
    ["weekly-shop-operations.csv", "2028-03-19"],
    ["weekly-shop-economics-history.csv", "2028-03-19"],
    ["weekly-shop-members.csv", "2028-03-19"],
    ["weekly-shop-counter.csv", "2028-03-19"],
    ["weekly-shop-web.csv", "2028-03-19"],
    ["weekly-shop-cash.csv", "2028-04-17"],
    ["attribution-sales.csv", "2028-03-19"],
    ["attribution-spend.csv", "2028-03-19"],
  ]) {
    const input = readFileSync(asset(filename), "utf8")
    const now = new Date("2028-03-20T00:00:00Z")
    const shifted = refreshPracticeDates(input, library.mondayAnchor, now)
    const rows = data => parse(data, { skipEmptyLines: true }).data
    const before = rows(input)
    const after = rows(shifted)
    assert.deepEqual(after[0], before[0])
    assert.equal(after.at(-1)[0], expectedLast)
    if (filename === "weekly-shop-cash.csv") assert.equal(after[1][0], "2028-03-27")
    assert.deepEqual(before.slice(1).map(row => row.slice(1)), after.slice(1).map(row => row.slice(1)))
    assert.equal(new Date(after[1][0]).getUTCDay(), new Date(before[1][0]).getUTCDay())
  }
})

test("date refresh keeps quoted values and rejects malformed source rows", () => {
  const date = new Date("2026-12-07T00:00:00Z")
  assert.equal(refreshPracticeDates('date,label\n2026-11-23,"Shop, North"\n', "2026-11-30", date),
    'date,label\r\n2026-11-30,"Shop, North"')
  assert.throws(() => refreshPracticeDates("date,value\n2026-02-30,1", "2026-11-30", date), /Invalid practice date/)
  assert.throws(() => refreshPracticeDates("date,value\n2026-11-23", "2026-11-30", date), /Invalid practice sample/)
})
