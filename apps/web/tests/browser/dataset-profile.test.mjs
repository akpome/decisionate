import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"
import { chromium } from "playwright-core"

const web = fileURLToPath(new URL("../../", import.meta.url))
const base = "https://decisionate.test"
const fixtures = {
  "@clerk/nextjs": `
    const user = { id: "owner", primaryEmailAddress: { emailAddress: "owner@example.test" } }
    export const useUser = () => ({ user, isLoaded: true })
    export const useAuth = () => ({ userId: user.id, isLoaded: true, isSignedIn: true })`,
  "next/link": "export default function Link(props) { return <a {...props} /> }",
  "next/navigation": "const router = {}; export const useParams = () => ({ id: '1' }); export const useRouter = () => router",
}

test("linked dataset details open with an older metric profile and still show rows and column counts", { timeout: 20_000 }, async () => {
  const bundle = await build({
    bundle: true, write: false, platform: "browser", jsx: "automatic", tsconfig: web + "tsconfig.json",
    define: { "process.env": JSON.stringify({ NEXT_PUBLIC_API_URL: `${base}/api` }) },
    stdin: { resolveDir: web, loader: "tsx", contents: `
      import { createRoot } from "react-dom/client";
      import DatasetDetailsPage from "./app/dashboard/datasets/[id]/page";
      createRoot(document.querySelector("#root")).render(<DatasetDetailsPage />);
    ` },
    plugins: [{ name: "dataset-fixtures", setup(builder) {
      builder.onResolve({ filter: /.*/ }, args => args.path in fixtures ? { path: args.path, namespace: "fixture" } : null)
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ contents: fixtures[args.path], loader: "tsx", resolveDir: web }))
    } }],
  })
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(5_000)
    const errors = []
    page.on("pageerror", error => errors.push(error.message))
    const dataset = { id: 1, file_name: "linked-products.parquet", source_type: "entity_matching", row_count: 1, column_count: 4 }
    const preview = { record_date: "2026-11-12", canonical_name: "Desk lamp", source_revenue: 29, metric_revenue: 29 }
    await page.route(`${base}/**`, route => {
      switch (new URL(route.request().url()).pathname) {
        case "/fixture.js": return route.fulfill({ contentType: "application/javascript", body: bundle.outputFiles[0].text })
        case "/datasets/1": return route.fulfill({ contentType: "text/html", body: '<!doctype html><main id="root"></main><script src="/fixture.js"></script>' })
        case "/api/organizations/workspaces": return route.fulfill({ json: [{ owner_user_id: "owner", role: "owner" }] })
        case "/api/datasets/": return route.fulfill({ json: [dataset] })
        case "/api/datasets/1/details": return route.fulfill({ json: {
          ...dataset, columns: Object.keys(preview), preview: [preview],
          selected_metric_columns: ["metric_revenue"], metrics: [{ column: "metric_revenue", total: 29, average: 29 }],
          metric_profile: { available_metric_columns: ["metric_revenue"], recommended_metric_columns: ["metric_revenue"], fields: [
            { column: "record_date", role: "time", status: "available" },
            { column: "canonical_name", role: "dimension", status: "available" },
            { column: "source_revenue", role: "technical", status: "excluded" },
            { column: "metric_revenue", role: "metric", status: "recommended" },
          ] },
        } })
        default: return route.fulfill({ status: 404, json: { detail: "No fixture for this request" } })
      }
    })
    await page.goto(`${base}/datasets/1`)
    await page.getByRole("heading", { name: /linked-products/ }).waitFor()
    await page.getByText(/1 dimension\(s\), 1 time field\(s\), and 1 excluded field\(s\)/).waitFor()
    await page.getByRole("cell", { name: "Desk lamp", exact: true }).waitFor()
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
})
