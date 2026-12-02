import assert from "node:assert/strict"
import test from "node:test"
import { sameDashboardPreferences } from "../features/dashboard/lib/preference-equality.ts"

test("autosave ignores property ordering in saved dashboard preferences", () => {
  const saved = { chartType: "line", groupComparison: { active: true, filter: { column: "region", values: ["A", "B"] } } }
  const displayed = { groupComparison: { filter: { values: ["A", "B"], column: "region" }, active: true }, chartType: "line" }
  assert.ok(sameDashboardPreferences(saved, displayed))
  assert.ok(!sameDashboardPreferences(saved, { ...displayed, chartType: "bar" }))
  displayed.groupComparison.filter.values.reverse()
  assert.ok(!sameDashboardPreferences(saved, displayed))
})
