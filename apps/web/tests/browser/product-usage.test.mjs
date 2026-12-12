import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"
import { chromium } from "playwright-core"

const web = fileURLToPath(new URL("../../", import.meta.url))
const app = "https://app.decisionate.ca"
const fixtures = {
  "@clerk/nextjs": 'export const useUser = () => ({ user: { id: "private-user" } })',
  "@/lib/api": `export async function correlationRequest(_userId, path, init) {
    if (path.endsWith("/status")) {
      window.statusCalls = (window.statusCalls ?? 0) + 1;
      if (window.usageAvailability === "offline") throw new Error("Request unavailable");
      return { enabled: window.usageAvailability !== "disabled" };
    }
    window.events.push(JSON.parse(init.body));
    return { accepted: true };
  }`,
}

test("product analytics is opt-in, private by construction, and limited to the primary app", { timeout: 30_000 }, async () => {
  const bundle = await build({
    bundle: true, write: false, platform: "browser", jsx: "automatic", tsconfig: web + "tsconfig.json",
    define: { "process.env": JSON.stringify({ NODE_ENV: "production" }) },
    plugins: [{ name: "mock-product-transport", setup(builder) {
      builder.onResolve({ filter: /.*/ }, args => Object.hasOwn(fixtures, args.path) ? { path: args.path, namespace: "fixture" } : null)
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ contents: fixtures[args.path], loader: "js" }))
    } }],
    stdin: { resolveDir: web, loader: "tsx", contents: `
      import { useState } from "react";
      import { createRoot } from "react-dom/client";
      import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
      import { ProductUsage, ProductUsagePreferences } from "./features/product-usage/product-usage";
      import { trackProductAction } from "./features/product-usage/events";
      window.events = [];
      function Fixture() {
        const [path, setPath] = useState(location.pathname);
        const [drawerOpen, setDrawerOpen] = useState(false);
        function go(url) { history.pushState(null, "", url); setPath(location.pathname); }
        return <PathnameContext.Provider value={path}>
          <ProductUsage>
            <button className="mobile-menu" onClick={() => setDrawerOpen(true)}>Open navigation</button>
            <nav aria-label="Workspace navigation" className="fixture-drawer" data-open={drawerOpen}>
              <ProductUsagePreferences onOpen={() => setDrawerOpen(false)} />
            </nav>
            <button onClick={() => go("/decisions/413?name=private")}>Decision details</button>
            <button onClick={() => go("/share/report?token=private")}>Private share</button>
            <button onClick={() => trackProductAction("dataset_imported")}>Fake completed import</button>
          </ProductUsage>
        </PathnameContext.Provider>;
      }
      createRoot(document.querySelector("#root")).render(<Fixture />);
    ` },
  })
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined })
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    page.setDefaultTimeout(5_000)
    const outside = []
    await page.route("**/*", route => {
      const url = new URL(route.request().url())
      if (![app, "https://agency.decisionate.app"].includes(url.origin)) {
        outside.push(url.origin)
        return route.abort()
      }
      return url.pathname === "/fixture.js"
        ? route.fulfill({ contentType: "application/javascript", body: bundle.outputFiles[0].text })
        : route.fulfill({ contentType: "text/html", body: `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
            <style>
              @media (max-width: 1279px) {
                .fixture-drawer { position: fixed; inset: 0 auto 0 0; width: 16rem; z-index: 40; background: white; }
                .fixture-drawer[data-open="false"] { display: none; }
              }
              @media (min-width: 1280px) { .mobile-menu { display: none; } }
            </style><main id="root"></main><script src="/fixture.js"></script>` })
    })
    await page.goto(`${app}/datasets?workspace_id=private`)
    const prompt = page.getByRole("complementary", { name: "Usage analytics" })
    const choice = page.getByRole("dialog", { name: "Usage analytics" })
    const trigger = page.getByRole("button", { name: "Usage analytics", exact: true })
    await prompt.waitFor()
    await page.getByRole("button", { name: "Open navigation" }).click()
    await trigger.click()
    await choice.waitFor()
    assert.equal(await choice.evaluate(element => element.matches(":modal")), true)
    assert.equal(await page.locator(".fixture-drawer").getAttribute("data-open"), "false")
    assert.equal(await prompt.count(), 0)
    await page.keyboard.press("Escape")
    await choice.waitFor({ state: "hidden" })
    await prompt.getByRole("button", { name: "Decline analytics" }).click()
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.getByRole("button", { name: "Fake completed import" }).click()
    assert.deepEqual(await page.evaluate(() => window.events), [])
    await trigger.press("Enter")
    await choice.waitFor()
    await choice.getByRole("button", { name: "Close", exact: true }).click()
    await choice.waitFor({ state: "hidden" })
    assert.equal(await trigger.evaluate(element => element === document.activeElement), true)
    await trigger.click()
    await choice.getByRole("button", { name: "Allow analytics" }).click()
    await page.waitForFunction(() => window.events.length === 1)
    await page.getByRole("button", { name: "Fake completed import" }).click()
    await page.getByRole("button", { name: "Decision details" }).click()
    await page.waitForFunction(() => window.events.length === 3)
    const events = await page.evaluate(() => window.events)
    assert.deepEqual(events.map(event => [event.event, event.screen]), [
      ["product_screen_view", "datasets"], ["dataset_imported", "datasets"], ["product_screen_view", "decision_detail"],
    ])
    assert.ok(events.every(event => event.browser_id === events[0].browser_id && event.session_id === events[0].session_id))
    for (const event of events) assert.deepEqual(Object.keys(event).sort(), ["browser_id", "engagement_ms", "event", "screen", "session_id"])
    await trigger.click()
    await choice.getByRole("button", { name: "Decline analytics" }).click()
    await page.getByRole("button", { name: "Fake completed import" }).click()
    assert.equal(await page.evaluate(() => localStorage.getItem("decisionate.product-analytics.browser")), null)
    assert.equal(await page.evaluate(() => window.events.length), 3)
    await page.getByRole("button", { name: "Private share" }).click()
    assert.equal(await trigger.count(), 0)

    await page.addInitScript(() => { window.usageAvailability = "disabled" })
    await page.goto(`${app}/datasets`)
    await trigger.click()
    await choice.getByText("Usage analytics is not configured for this app.").waitFor()
    assert.equal(await choice.getByRole("button", { name: "Allow analytics" }).count(), 0)
    assert.deepEqual(await page.evaluate(() => window.events), [])
    await page.evaluate(() => { window.usageAvailability = "offline" })
    await choice.getByRole("button", { name: "Check again" }).click()
    await choice.getByText("Could not check usage analytics. Please try again.").waitFor()
    await page.evaluate(() => { window.usageAvailability = "enabled" })
    await choice.getByRole("button", { name: "Check again" }).click()
    await choice.getByRole("button", { name: "Allow analytics" }).waitFor()
    assert.deepEqual(await page.evaluate(() => window.events), [])
    await choice.getByRole("button", { name: "Allow analytics" }).click()
    await page.waitForFunction(() => window.events.length === 1)

    await page.goto("https://agency.decisionate.app/datasets")
    await page.getByRole("button", { name: "Fake completed import" }).click()
    assert.equal(await page.evaluate(() => window.statusCalls), undefined)
    assert.deepEqual(outside, [])
  } finally {
    await browser.close()
  }
})
