"use client"

import { useCallback, useState } from "react"
import { currencyOptions, sourceCurrency, type CurrencyCatalog } from "@/lib/currency"
import type { CatalogDataset } from "@/features/relationships/types"

// Reuse the metric metadata already loaded by the pickers. Look up only active
// selections so removing a dataset also removes its currency from consideration.
export function useAnalysisCurrency() {
  const [catalog, setCatalog] = useState<CurrencyCatalog>({})
  const rememberCurrency = useCallback((dataset: CatalogDataset) => {
    const codes = Object.fromEntries(dataset.metrics.map(metric => [metric.metric_key, metric.currency]))
    setCatalog(current => ({ ...current, [dataset.dataset_id]: codes }))
  }, [])
  return { rememberCurrency, detect: (sources: Parameters<typeof sourceCurrency>[1]) => sourceCurrency(catalog, sources) }
}

export type DetectedCurrency = ReturnType<typeof sourceCurrency>

export function AnalysisCurrency({ value, detected, onChange, className }: {
  value: string; detected?: DetectedCurrency; onChange: (code: string) => void; className?: string
}) {
  const code = detected?.issue ? "" : detected?.code || value
  return <label className="text-xs font-medium text-gray-600">Currency
    <select aria-label="Currency" required className={className} disabled={Boolean(detected?.code || detected?.issue)}
      value={code} onChange={event => onChange(event.target.value)}>
      {!code && <option value="">{detected?.issue ? "Mixed currencies" : "Choose currency"}</option>}
      {currencyOptions(code).map(option => <option key={option}>{option}</option>)}
    </select>
  </label>
}
