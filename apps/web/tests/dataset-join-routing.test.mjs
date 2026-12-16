import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import test from "node:test"
import vm from "node:vm"

const require = createRequire(import.meta.url), ts = require("typescript")
const read = path => readFileSync(new URL(path, import.meta.url), "utf8")

test("join and identity matching are dataset tools, not dashboard mutation controls", () => {
  const index = read("../app/dashboard/datasets/page.tsx")
  assert.match(index, /canManageWorkspaceData && !loadingWorkspaceAccess/)
  assert.match(index, /href="\/datasets\/join"/)
  assert.match(index, /href="\/datasets\/entity-matching"/)
  assert.doesNotMatch(read("../app/dashboard/dashboard-shell.tsx"), /href: "\/entity-matching"/)
  const dashboard = read("../app/dashboard/page.tsx")
  assert.doesNotMatch(dashboard, /<DatasetJoinPanel|joinDatasets\(|saveJoinedDataset\(|createFilteredJoinCopy\(|"Compare data"/)
  assert.match(dashboard, /getDatasetJoinCache/)
  assert.match(dashboard, /dataset\?\.source_type === "joined"/)
})

test("legacy matching URLs resolve to the protected Datasets route", () => {
  const module = { exports: {} }
  vm.runInNewContext(ts.transpileModule(read("../lib/application-routes.ts"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText,
    { module, exports: module.exports })
  const { canonicalWorkspacePathname, internalWorkspacePathname, isWorkspacePathname } = module.exports
  for (const legacy of ["/entity-matching", "/dashboard/entity-matching"]) {
    assert.equal(canonicalWorkspacePathname(legacy), "/datasets/entity-matching")
  }
  for (const path of ["/datasets/join", "/datasets/entity-matching", "/datasets/120"]) {
    assert.equal(isWorkspacePathname(path), true)
    assert.equal(internalWorkspacePathname(path), "/dashboard" + path)
  }
  assert.match(read("../features/performance/linked-analysis-setup.tsx"), /\/datasets\/entity-matching\?for=/)
})
