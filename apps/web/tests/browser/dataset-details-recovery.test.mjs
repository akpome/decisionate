import assert from "node:assert/strict"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { build } from "esbuild"
import { chromium } from "playwright-core"

const web = fileURLToPath(new URL("../../", import.meta.url))
const origin = "https://decisionate.test"
const fixtures = {
  "@clerk/nextjs": `
    const user = { id: "owner" }
    export const useUser = () => ({ user })
    export const useAuth = () => ({ isLoaded: true, isSignedIn: true, userId: user.id })
  `,
  "next/navigation": `
    export const useParams = () => ({ id: location.pathname.split("/").pop() })
    export const useRouter = () => ({})
  `,
  "next/link": `
    export default function Link({ href, ...props }) {
      return <a href={href} {...props} onClick={event => {
        event.preventDefault()
        history.pushState(null, "", href)
        window.dispatchEvent(new Event("fixture-navigation"))
      }} />
    }
  `,
}

test("a stale dataset link after sign-in returns to a fresh list; missing files can be retried", { timeout: 30_000 }, async () => {
  const bundle = await build({
    bundle: true, write: false, platform: "browser", jsx: "automatic", tsconfig: web + "tsconfig.json",
    define: {
      "process.env.NEXT_PUBLIC_API_URL": JSON.stringify(origin),
      "process.env.NEXT_PUBLIC_ENABLE_API_BEARER_AUTH": "false",
      "process.env.NEXT_PUBLIC_PORTAL_ID": "undefined",
    },
    stdin: { resolveDir: web, loader: "tsx", contents: `
      import { createRoot } from "react-dom/client"
      import DatasetDetails from "./app/dashboard/datasets/[id]/page"
      import { getAuthenticatedDestination } from "./features/auth/lib/auth-workspaces"
      import { getDatasets } from "./lib/api"
      import { setActiveWorkspaceId } from "./lib/workspace-context"
      const workspace = { owner_user_id: "workspace", role: "member" }
      setActiveWorkspaceId("owner", workspace.owner_user_id)
      const returnTo = new URLSearchParams(location.search).get("redirect_url")
      if (returnTo) history.replaceState(null, "", getAuthenticatedDestination(false, workspace, returnTo))
      const root = createRoot(document.querySelector("#root"))
      window.addEventListener("fixture-navigation", async () => {
        const datasets = await getDatasets("owner", workspace.owner_user_id)
        root.render(<ul>{datasets.map(dataset => <li key={dataset.id}>{dataset.file_name}</li>)}</ul>)
      })
      getDatasets("owner", workspace.owner_user_id).then(() => root.render(<DatasetDetails />))
    ` },
    plugins: [{ name: "dataset-details-fixtures", setup(builder) {
      builder.onResolve({ filter: /.*/ }, args => Object.hasOwn(fixtures, args.path) ? { path: args.path, namespace: "fixture" } : null)
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ contents: fixtures[args.path], loader: "tsx", resolveDir: web }))
    } }],
  })
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(5000)
    let listLoads = 0, missedLoads = 0, fileLoads = 0
    await page.route(`${origin}/**`, route => {
      const request = route.request()
      switch (new URL(request.url()).pathname) {
        case "/fixture.js": return route.fulfill({ contentType: "application/javascript", body: bundle.outputFiles[0].text })
        case "/organizations/workspaces":
          return route.fulfill({ json: [{ owner_user_id: "workspace", role: "member" }] })
        case "/datasets/":
          assert.equal(request.headers()["x-workspace-id"], "workspace")
          listLoads++
          return route.fulfill({ json: listLoads === 1 ? [{ id: 156, file_name: "Removed.csv" }] : [{ id: 157, file_name: "Sales.csv" }] })
        case "/datasets/156/details":
          assert.equal(request.headers()["x-workspace-id"], "workspace")
          missedLoads++
          return route.fulfill({ status: 404, json: { detail: "Dataset not found" } })
        case "/datasets/157/details":
          fileLoads++
          return fileLoads === 1
            ? route.fulfill({ status: 404, json: { detail: "Dataset file not found" } })
            : route.fulfill({ json: { id: 157, file_name: "Sales.csv", row_count: 0, column_count: 0 } })
        default:
          return route.fulfill({ contentType: "text/html", body: '<!doctype html><main id="root"></main><script src="/fixture.js"></script>' })
      }
    })

    await page.goto(`${origin}/auth/redirect?redirect_url=%2Fdashboard%2Fdatasets%2F156`)
    await page.getByText("This dataset isn't available in your current workspace.").waitFor()
    assert.equal(new URL(page.url()).pathname, "/datasets/156")
    assert.equal(await page.getByRole("button", { name: "Retry dataset load" }).count(), 0)
    await page.getByRole("link", { name: "Back to Datasets" }).click()
    await page.getByRole("listitem").getByText("Sales.csv").waitFor()
    assert.equal(listLoads, 2)
    assert.equal(missedLoads, 1)

    await page.goto(`${origin}/datasets/157`)
    await page.getByText("Dataset file not found", { exact: true }).waitFor()
    await page.getByRole("button", { name: "Retry dataset load" }).click()
    await page.getByRole("heading", { name: "Sales.csv" }).waitFor()
    assert.equal(fileLoads, 2)
  } finally {
    await browser.close()
  }
})
