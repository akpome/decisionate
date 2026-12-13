import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"
import { chromium } from "playwright-core"
import postcss from "postcss"
import tailwind from "@tailwindcss/postcss"

const web = fileURLToPath(new URL("../../", import.meta.url))

test("guidance and related answers open working links without submitting another chat question", { timeout: 25_000 }, async () => {
  const styles = await postcss([tailwind()]).process(
    '@import "tailwindcss" source(none); @source "./features/support/product-guidance.tsx";',
    { from: web + "guidance-test.css" },
  )
  const fixtures = {
    "next/link": "export default function Link({ prefetch, ...props }) { return <a {...props} /> }",
    "@/lib/api": "export const askProductGuidance = async () => (await fetch('/chat')).json()",
  }
  const bundle = await build({
    bundle: true, write: false, platform: "browser", jsx: "automatic", tsconfig: web + "tsconfig.json",
    stdin: { resolveDir: web, loader: "tsx", contents: `
      import { createRoot } from "react-dom/client"
      import { ProductGuidance } from "./features/support/product-guidance"
      createRoot(document.querySelector("#root")).render(<ProductGuidance userId="user" workspaceId="workspace" onContactSupport={() => {}} />)
    ` },
    plugins: [{ name: "guidance-fixtures", setup(builder) {
      builder.onResolve({ filter: /.*/ }, args => args.path in fixtures ? { path: args.path, namespace: "fixture" } : null)
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ contents: fixtures[args.path], loader: "tsx", resolveDir: web }))
    } }],
  })
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined })
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 820 } })
    const base = "https://decisionate.test"
    const primary = { chunk_id: "overview:choose", title: "Product guide", section: "Choose a tool", route: "/business-analysis", reviewed_on: "2026-12-12",
      content: "Open [Return on spend](/dashboard/reports/returns) to compare recorded returns. [Admin](/platform-admin) and [external](https://bad.test) are not approved." }
    const related = { chunk_id: "budget-planner:future", title: "Budget guide", section: "Plan future spending", route: "/budget-planner", reviewed_on: "2026-12-12", content: "Use Budget Allocation to compare two future splits at the same total budget." }
    let requests = 0
    await page.route(base + "/**", async route => {
      const { pathname } = new URL(route.request().url())
      if (pathname === "/bundle.js") return route.fulfill({ contentType: "application/javascript", body: bundle.outputFiles[0].text })
      if (pathname === "/guide.css") return route.fulfill({ contentType: "text/css", body: styles.css })
      if (pathname === "/chat") {
        requests++
        return route.fulfill({ json: { answer: primary.content, mode: "documentation", sources: [primary], contact_support: false,
          related_answers: [{ question: "How do I plan my future spending?", source: related }],
        } })
      }
      if (pathname === "/help") return route.fulfill({ contentType: "text/html", body: '<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/guide.css"><div id="root"></div><script src="/bundle.js"></script>' })
      return route.fulfill({ contentType: "text/html", body: `<h1>${pathname}</h1>` })
    })
    await page.goto(base + "/help")
    const lastStarter = page.getByRole("button", { name: "Where is Business impact and how do I use it?" })
    const questionLabel = page.getByText("Your question", { exact: true })
    await lastStarter.waitFor()
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 820 })
      const starterBox = await lastStarter.boundingBox()
      const labelBox = await questionLabel.boundingBox()
      const gap = labelBox.y - (starterBox.y + starterBox.height)
      assert.ok(gap > 0 && gap <= 32, `Expected a compact gap at ${width}px, got ${gap}px`)
    }
    assert.equal(await page.getByRole("checkbox").count(), 0)
    await page.getByRole("button", { name: "Which analysis tool should I use?" }).click()
    const inline = page.getByRole("link", { name: "Return on spend", exact: true })
    // The source citation is collapsed, so only the link in the actual answer is visible.
    await inline.waitFor()
    assert.equal(await inline.getAttribute("href"), "/business-analysis/returns")
    assert.equal(await page.getByRole("link", { name: /Admin|external/ }).count(), 0)
    assert.equal(await page.getByRole("link", { name: "Open page: Choose a tool" }).getAttribute("href"), "/business-analysis")

    await page.getByText("How do I plan my future spending?", { exact: true }).click()
    await page.getByText(related.content, { exact: true }).waitFor()
    assert.equal(requests, 1)
    await Promise.all([
      page.waitForURL(base + "/budget-planner"),
      page.getByRole("link", { name: "Open page: Plan future spending" }).click(),
    ])
    await page.goto(base + "/help")
    await page.getByRole("button", { name: "Which analysis tool should I use?" }).click()
    await Promise.all([page.waitForURL(base + "/business-analysis/returns"), inline.click()])
    assert.equal(requests, 2)
  } finally {
    await browser.close()
  }
})
