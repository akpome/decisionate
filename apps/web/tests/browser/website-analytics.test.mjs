import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"
import { chromium } from "playwright-core"

const web = fileURLToPath(new URL("../../", import.meta.url))
const marketing = "https://decisionate.ca"

test("GA4 loads only if accepted and only tracks public pages and approved links", { timeout: 30_000 }, async () => {
  const bundle = await build({
    bundle: true, write: false, platform: "browser", jsx: "automatic", tsconfig: web + "tsconfig.json",
    define: { "process.env": JSON.stringify({ NODE_ENV: "production" }) },
    stdin: { resolveDir: web, loader: "tsx", contents: `
      import { useState } from "react";
      import { createRoot } from "react-dom/client";
      import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
      import { WebsiteAnalytics, CookieSettingsButton } from "./components/landing/website-analytics";
      function Fixture() {
        const [page, setPage] = useState(location.pathname);
        function visit(url) {
          history.pushState({}, "", url);
          setPage(location.pathname);
        }
        return <PathnameContext.Provider value={page}>
          <WebsiteAnalytics measurementId="G-PRACTICE">
            <a href="/demo" onClick={e => { e.preventDefault(); visit("/demo?view=spend&private=example"); }}>Live demo</a>
            <a href="https://app.decisionate.ca/sign-up" onClick={e => e.preventDefault()}>Start trial</a>
            <button onClick={() => visit("/share/dashboard?token=example")}>Private share</button>
            <CookieSettingsButton />
          </WebsiteAnalytics>
        </PathnameContext.Provider>;
      }
      createRoot(document.querySelector("#root")).render(<Fixture />);
    ` },
  })
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined })
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    page.setDefaultTimeout(5_000)
    let tagRequests = 0
    const errors = []
    page.on("pageerror", error => errors.push(error.message))
    await page.route("**/gtag/js?**", route => {
      tagRequests++
      return route.fulfill({
        contentType: "application/javascript",
        body: 'document.cookie = "_ga=fixture; Path=/; Secure"; document.cookie = "_ga_PRACTICE=fixture; Path=/; Secure";',
      })
    })
    for (const origin of [marketing, "https://app.decisionate.ca", "https://agency.decisionate.app"]) {
      await page.route(`${origin}/**`, route => new URL(route.request().url()).pathname === "/fixture.js"
        ? route.fulfill({ contentType: "application/javascript", body: bundle.outputFiles[0].text })
        : route.fulfill({ contentType: "text/html", body: '<!doctype html><main id="root"></main><script src="/fixture.js"></script>' }))
    }
    const events = () => page.evaluate(() => Array.from(window.dataLayer ?? [], entry => Array.from(entry)).filter(entry => entry[0] === "event"))
    await page.goto(`${marketing}/?token=private-initial`, { referer: "https://referrer.test/private?token=secret" })
    await page.getByRole("button", { name: "Decline analytics" }).click()
    assert.equal(tagRequests, 0)
    assert.deepEqual(await events(), [])
    await page.reload()
    await page.getByRole("button", { name: "Cookie settings" }).click()
    const requested = page.waitForRequest("**/gtag/js?**")
    await page.getByRole("button", { name: "Allow analytics" }).click()
    await requested
    await page.waitForFunction(() => document.cookie.includes("_ga_PRACTICE=fixture"))
    const commands = await page.evaluate(() => Array.from(window.dataLayer, entry => Array.from(entry)))
    const config = commands.find(entry => entry[0] === "config")[2]
    assert.equal(config.send_page_view, false)
    assert.equal(config.allow_google_signals, false)
    assert.match(config.page_referrer, /^(?:https:\/\/[^/]+\/)?$/)
    assert.equal(config.page_location, `${marketing}/`)
    await page.getByRole("link", { name: "Start trial" }).click()
    await page.getByRole("link", { name: "Live demo" }).click()
    await page.waitForFunction(() => Array.from(window.dataLayer).some(entry => entry[0] === "event" && entry[2].page_location === "https://decisionate.ca/demo"))
    const recorded = await events()
    assert.deepEqual(recorded.map(entry => [entry[1], entry[2].page_location]), [
      ["page_view", `${marketing}/`],
      ["start_trial_click", `${marketing}/`],
      ["live_demo_click", `${marketing}/`],
      ["page_view", `${marketing}/demo`],
    ])
    assert.equal(recorded[3][2].page_referrer, `${marketing}/`)
    await page.getByRole("button", { name: "Cookie settings" }).click()
    await page.getByRole("button", { name: "Decline analytics" }).click()
    assert.equal(await page.evaluate(() => window["ga-disable-G-PRACTICE"]), true)
    assert.doesNotMatch(await page.evaluate(() => document.cookie), /_ga=/)
    await page.getByRole("link", { name: "Start trial" }).click()
    assert.deepEqual(await events(), recorded)
    assert.equal(tagRequests, 1)

    await page.addInitScript(() => localStorage.setItem("decisionate.website-analytics.v1", "allowed"))
    for (const url of [
      `${marketing}/share/dashboard?token=example`,
      "https://app.decisionate.ca/sign-in",
      "https://app.decisionate.ca/dashboard",
      "https://agency.decisionate.app/dashboard",
    ]) {
      await page.goto(url)
      await page.getByRole("link", { name: "Start trial" }).click()
      assert.equal(await page.getByRole("button", { name: "Allow analytics" }).count(), 0)
      assert.deepEqual(await events(), [])
    }
    assert.equal(tagRequests, 1)
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
})
