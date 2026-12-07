import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"
import { chromium } from "playwright-core"

const web = fileURLToPath(new URL("../../", import.meta.url))

async function decisionPageBundle() {
  const unexpectedCommands = [
    "archiveDecision", "deleteDecision", "getDecisionOutcomeAnalysis", "measureDecisionOutcome", "restoreDecision",
    "updateDecisionNotes", "updateDecisionLearning", "updateDecisionAssignee",
  ]
  const stubs = {
    "@clerk/nextjs": 'export const useUser = () => ({ user: { id: "owner" } })',
    "next/link": "export default function Link(props) { return <a {...props} /> }",
    "next/navigation": `const router = { push() {}, replace() {} }
      export const useParams = () => ({ id: "7" })
      export const useSearchParams = () => new URLSearchParams(location.search)
      export const useRouter = () => router`,
    "@/app/use-decisionate-language": "export const useDecisionateText = () => ({ t: value => value })",
    "@/lib/use-active-workspace": 'export const useActiveWorkspace = () => ({ activeWorkspaceId: "workspace", workspaceVersion: "workspace" })',
    "@/lib/use-workspace-access": "export const useWorkspaceAccess = () => ({ canManageWorkspaceData: true, loadingWorkspaceAccess: false })",
    "@/lib/api": `
      export class ApiError extends Error {}
      async function request(path, init) {
        const response = await fetch("/fixture-api/" + path, init)
        if (!response.ok) throw new ApiError("Fixture request failed")
        return response.json()
      }
      export const getDecision = id => request("decisions/" + id)
      export const getDecisionActivities = id => request("decisions/" + id + "/activities")
      export const getDecisionLifecycleAccess = async () => ({ can_archive: true, can_delete: true })
      export const getDecisionMetricOptions = async () => ({ metrics: [] })
      export const getOrganizationMembers = async () => []
      export const getDataset = async id => ({ id, file_name: "orders.csv", source_type: "csv", row_count: 31, column_count: 2 })
      export const correlationRequest = async () => ({ reviews: [], next_offset: null })
      export function updateDecisionDetails(id, payload, userId, workspaceId) {
        return request("decisions/" + id, {
          method: "PATCH", body: JSON.stringify(payload),
          headers: { "Content-Type": "application/json", "X-User-Id": userId, "X-Workspace-Id": workspaceId },
        })
      }
      export const updateDecisionOverview = updateDecisionDetails, updateDecisionOutcome = updateDecisionDetails
      ${unexpectedCommands.map(name => `export const ${name} = () => { throw Error("Unexpected command: ${name}") }`).join("\n")}`,
  }
  const { outputFiles } = await build({
    bundle: true, write: false, platform: "browser", jsx: "automatic", tsconfig: web + "tsconfig.json",
    stdin: { resolveDir: web, loader: "tsx", contents: `
      import { createRoot } from "react-dom/client";
      import DecisionPage from "./app/dashboard/decisions/[id]/page";
      createRoot(document.querySelector("#root")).render(<DecisionPage />);
    ` },
    plugins: [{ name: "decision-fixture", setup(builder) {
      builder.onResolve({ filter: /.*/ }, args => stubs[args.path] ? { path: args.path, namespace: "fixture" } : null)
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ contents: stubs[args.path], loader: "tsx", resolveDir: web }))
    } }],
  })
  return outputFiles[0].text
}

test("a decision can be opened, edited, saved and reopened without overwriting its notes", { timeout: 30_000 }, async () => {
  const bundle = await decisionPageBundle()
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined })
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 850 } })
    page.setDefaultTimeout(5_000)
    const errors = [], writes = [], timeline = []
    page.on("pageerror", error => errors.push(error.message))
    let record = {
      id: 7, dataset_id: 1, owner_user_id: "owner", workspace_id: "workspace",
      status: "planned", title: "Test weekday opening hours", action: "Open at nine on weekdays",
      expected_outcome: "More morning orders", notes: "Keep the same prices during the test.",
      review_date: "2026-12-21T12:00:00Z", created_at: "2026-11-20T12:00:00Z",
    }
    await page.route("https://decisionate.test/**", async route => {
      const request = route.request(), path = new URL(request.url()).pathname
      if (path === "/decisions/7") return route.fulfill({ contentType: "text/html", body: '<!doctype html><main id="root"></main><script src="/fixture.js"></script>' })
      if (path === "/fixture.js") return route.fulfill({ contentType: "application/javascript", body: bundle })
      if (path === "/fixture-api/decisions/7/activities") return route.fulfill({ json: timeline })
      if (path !== "/fixture-api/decisions/7") return route.fulfill({ status: 404 })
      if (request.method() === "PATCH") {
        const payload = request.postDataJSON()
        writes.push({ payload, workspace: request.headers()["x-workspace-id"] })
        record = { ...record, ...payload }
        const overview = "priority" in payload
        timeline.unshift({ id: writes.length, decision_id: 7, message: overview ? "Decision overview updated" : "Decision details updated", activity_type: overview ? "overview" : "details", created_at: "2026-11-30T12:00:00Z" })
      }
      return route.fulfill({ json: record })
    })

    await page.goto("https://decisionate.test/decisions/7")
    const action = page.getByRole("textbox", { name: "Decision action" })
    const notes = page.getByRole("textbox", { name: "Decision notes" })
    const save = page.getByRole("button", { name: "Save Details", exact: true })
    assert.equal(await action.inputValue(), record.action)
    await page.getByText("Review checklist", { exact: true }).click()
    await page.getByText("2 of 4 requirements completed", { exact: true }).waitFor()
    await action.fill("Open at eight on weekdays")
    await page.getByLabel("Planned start", { exact: true }).fill("2026-12-07")
    const updated = page.waitForResponse(response => response.request().method() === "PATCH" && response.url().endsWith("/fixture-api/decisions/7"))
    await save.click()
    assert.equal((await updated).ok(), true)
    await page.getByText("Decision details updated", { exact: true }).waitFor()
    assert.deepEqual(writes, [{ workspace: "workspace", payload: { action: "Open at eight on weekdays", planned_start_date: "2026-12-07" } }])

    const expected = page.getByLabel("Expected outcome", { exact: true })
    const priority = page.getByLabel("Decision priority", { exact: true })
    await expected.fill("Ten more morning orders")
    await priority.selectOption("high")
    await page.getByRole("button", { name: "Save Overview", exact: true }).click()
    await page.waitForFunction(() => [...document.querySelectorAll("button")].some(b => b.textContent.includes("Save Overview") && b.disabled))
    assert.deepEqual(writes.at(-1).payload, { priority: "high" })
    assert.equal(await expected.inputValue(), "Ten more morning orders")
    assert.equal(record.expected_outcome, "More morning orders")

    await page.reload()
    assert.equal(await action.inputValue(), "Open at eight on weekdays")
    assert.equal(await page.getByLabel("Planned start", { exact: true }).inputValue(), "2026-12-07")
    assert.equal(await notes.inputValue(), "Keep the same prices during the test.")
    assert.equal(await priority.inputValue(), "high")
    assert.equal(await expected.inputValue(), "More morning orders")
    await page.getByText("Decision overview updated", { exact: true }).waitFor()
    await page.getByText("Decision details updated", { exact: true }).waitFor()
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
})
