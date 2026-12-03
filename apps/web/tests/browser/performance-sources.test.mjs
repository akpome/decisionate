import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"
import { chromium } from "playwright-core"

const web = fileURLToPath(new URL("../../", import.meta.url))

async function sourceBundle() {
  const stubs = {
    "@/app/use-decisionate-language": "export const useDecisionateText = () => ({ t: value => value })",
    "@/lib/api": `
      export class ApiError extends Error {}
      export const getDatasetDimensions = async () => ({ columns: [], values: [], next_offset: null })
      export const getDatasetJoinMetadata = async () => ({ datasets: [] })
      export async function correlationRequest(user, path) {
        const id = Number(new URL(path, "https://decisionate.test").searchParams.get("dataset_id"))
        return {
          datasets: (id ? [id] : [1, 2, 3, 4]).map(dataset_id => ({
            dataset_id, dataset_label: "Dataset " + dataset_id, date_columns: ["date"],
            metrics: [{ metric_key: "amount", label: "Amount", unit: "currency", aggregation: "sum" }],
          })), next_offset: null,
        }
      }`,
  }
  const result = await build({
    bundle: true, write: false, platform: "browser", jsx: "automatic", tsconfig: web + "tsconfig.json",
    stdin: { resolveDir: web, loader: "tsx", contents: `
      import { useState } from "react";
      import { createRoot } from "react-dom/client";
      import { SeparateDatasetSetup } from "./features/performance/performance-setup";
      import { GrowthSetup } from "./features/performance/growth-setup";
      import { newPerformance } from "./features/performance/types";
      const kind = new URLSearchParams(location.search).get("kind");
      function App() {
        const [value, setValue] = useState(() => {
          const base = newPerformance(kind);
          const first = { dataset_id: 1, date_column: "date" };
          const second = { dataset_id: 2, date_column: "date" };
          if (base.kind === "cashflow") return { ...base, source: first, outgoing_source: second, incoming_metric: "amount", outgoing_metric: "amount" };
          return { ...base, items: [{ name: "Business", revenue: { ...first, metric_key: "amount", records: "daily" },
            costs: [{ ...second, metric_key: "amount", records: "daily" }] }] };
        });
        return <>
          {value.kind === "cashflow"
            ? <GrowthSetup definition={value} onChange={setValue} context={{ userId: "owner" }} />
            : <SeparateDatasetSetup definition={value} onChange={setValue} context={{ userId: "owner" }} />}
          <script id="selection" type="application/json">{JSON.stringify(value)}</script>
        </>;
      }
      createRoot(document.querySelector("#root")).render(<App />);
    ` },
    plugins: [{ name: "source-fixtures", setup(builder) {
      builder.onResolve({ filter: /.*/ }, args => stubs[args.path] ? { path: args.path, namespace: "fixture" } : null)
      builder.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ contents: stubs[args.path], loader: "tsx", resolveDir: web }))
    } }],
  })
  return result.outputFiles[0].text
}

test("each side can add and remove independently selected datasets in all three tools", { timeout: 45_000 }, async () => {
  const bundle = await sourceBundle()
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(5_000)
    const errors = []
    page.on("pageerror", error => errors.push(error.message))
    await page.route("https://decisionate.test/**", route =>
      new URL(route.request().url()).pathname === "/fixture.js"
        ? route.fulfill({ contentType: "application/javascript", body: bundle })
        : route.fulfill({ contentType: "text/html", body: '<!doctype html><main id="root"></main><script src="/fixture.js"></script>' }))
    const selection = () => page.locator("#selection").evaluate(node => JSON.parse(node.textContent))
    for (const [kind, labels] of [["return", ["Revenue", "Spending"]], ["profit", ["Revenue", "Cost"]], ["cashflow", ["Money in", "Money out"]]]) {
      await page.goto(`https://decisionate.test/?kind=${kind}`)
      for (const [index, label] of labels.entries()) {
        await page.getByRole("button", { name: `Add ${label.toLowerCase()} source`, exact: true }).click()
        await page.getByRole("combobox", { name: `${label} dataset 2`, exact: true }).click()
        await page.getByRole("option", { name: `Dataset ${index + 3}`, exact: true }).click()
        await page.getByRole("combobox", { name: `${label} column 2`, exact: true }).selectOption("amount")
      }
      let value = await selection()
      const primary = kind === "cashflow" ? value.additional_incoming[0] : value.items[0].additional_revenue[0]
      const secondary = kind === "cashflow" ? value.additional_outgoing[0] : value.items[0].costs[1]
      assert.deepEqual([primary.dataset_id, secondary.dataset_id], [3, 4])
      assert.deepEqual([primary.date_column, secondary.date_column], ["date", "date"])
      if (kind === "cashflow") assert.equal(secondary.records, "transactions")
      await page.getByRole("button", { name: `Remove ${labels[0].toLowerCase()} source 2`, exact: true }).click()
      value = await selection()
      assert.equal(kind === "cashflow" ? value.additional_incoming.length : value.items[0].additional_revenue.length, 0)
      assert.equal(kind === "cashflow" ? value.additional_outgoing[0].dataset_id : value.items[0].costs[1].dataset_id, 4)
    }
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
})
