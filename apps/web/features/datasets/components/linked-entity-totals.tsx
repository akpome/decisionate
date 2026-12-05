"use client"

import { useDecisionateText } from "@/app/use-decisionate-language"
import type { LinkedEntityTotals as Totals } from "@/lib/api"

export function LinkedEntityTotals({ totals }: { totals: Totals }) {
  const { t } = useDecisionateText()
  return (
    <section aria-label={t("Combined totals by match")} className="min-w-0 border-t border-gray-200 pt-4">
      <h3 className="font-semibold">{t("Combined totals by match")}</h3>
      {totals.rows.length ? (
        <>
          <div className="mt-3 max-h-96 overflow-auto" tabIndex={0} role="region" aria-label={t("Combined totals table")}>
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0"><tr className="border-b bg-gray-50">
                <th scope="col" className="p-2">{t("Matched name")}</th>
                {totals.metrics.map(metric => <th key={metric.name} scope="col" className="p-2">{metric.name}{metric.currency && ` (${metric.currency})`}</th>)}
              </tr></thead>
              <tbody>{totals.rows.map(row => <tr key={row.canonical_key} className="border-b">
                <th scope="row" className="p-2 font-medium">{row.name}</th>
                {totals.metrics.map((metric, index) => <td key={metric.name} className="p-2 tabular-nums">
                  {row.values[index] == null
                    ? <span className="text-gray-600">{t("Missing source data")}</span>
                    : row.values[index].toLocaleString(undefined, { maximumFractionDigits: 2 })}
                </td>)}
              </tr>)}</tbody>
            </table>
          </div>
          {totals.limited && <p className="mt-2 text-xs text-gray-600">{t("Showing the first 100 matches.")}</p>}
        </>
      ) : <p className="mt-2 text-sm text-gray-600">{t("No cross-source matches to total.")}</p>}
    </section>
  )
}
