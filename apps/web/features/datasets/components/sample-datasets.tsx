"use client"

import { LineChart, LoaderCircle, Plus } from "lucide-react"
import Link from "next/link"
import { useState } from "react"

import { useDecisionateText } from "@/app/use-decisionate-language"
import { canImportSample, sampleWorkspaceFilename, type SampleFile } from "@/features/datasets/lib/sample-files"
import library from "@/features/support/practice-library.generated.json"
import type { DatasetSummary } from "@/lib/api"

const practiceTools = new Map([
  ["weekly-shop-forecast.csv", { label: "Forecasts", path: "/business-analysis/forecasts" }],
  ["repair-shop-overtime-weekly.csv", { label: "Forecasts", path: "/business-analysis/forecasts" }],
  ["weekly-shop-targets.csv", { label: "Performance Insights", path: "/business-analysis" }],
  ["shop-spending-timing.csv", { label: "Performance Insights", path: "/business-analysis" }],
  ["shop-sales-timing.csv", { label: "Performance Insights", path: "/business-analysis" }],
  ["weekly-shop-economics-history.csv", { label: "Performance Insights", path: "/business-analysis" }],
  ["north-shop-staff-hours.csv", { label: "Performance Insights", path: "/business-analysis" }],
  ["north-shop-staffing-orders.csv", { label: "Performance Insights", path: "/business-analysis" }],
  ["lightspeed-r-lake-orders.csv", { label: "Business Impact", path: "/business-impact" }],
])

const actionClass = "inline-flex min-h-9 items-center gap-2 rounded-md border border-gray-300 px-3 text-sm font-medium hover:bg-gray-100 disabled:opacity-60"
const groups = [...library.guides, ...library.businessPacks].flatMap(guide => {
  const files = [
    ...("files" in guide ? (guide.files ?? []).map(name => ({ name, rolling: false })) : []),
    ...("rolling" in guide ? (guide.rolling ?? []).map(name => ({ name, rolling: true })) : []),
  ].filter(canImportSample)
  return files.length ? [{ id: guide.id, title: guide.title, files }] : []
})

interface SampleDatasetsProps {
  datasets: DatasetSummary[]
  canAdd: boolean
  busy: boolean
  addingFile?: string
  onAdd: (file: SampleFile) => Promise<void>
}

export function SampleDatasets({ datasets, canAdd, busy, addingFile, onAdd }: SampleDatasetsProps) {
  const { t } = useDecisionateText()
  const [weekReference, setWeekReference] = useState<Date | null>(null)
  const imported = new Map(datasets.map(dataset => [dataset.file_name, dataset.id]))

  return (
    <section id="sample-datasets" aria-labelledby="sample-datasets-title" className="scroll-mt-24 border-y border-gray-200 py-3">
      <details onToggle={event => {
        if (event.currentTarget.open) setWeekReference(new Date())
      }}>
        <summary className="min-h-9 cursor-pointer py-2 font-semibold">
          <h2 id="sample-datasets-title" className="inline">{t("Sample datasets")}</h2>
        </summary>
        {canAdd ? <ul className="divide-y divide-gray-200">
          {groups.map(group => (
            <li key={group.id}>
              <details>
                <summary className="min-h-9 cursor-pointer py-2 text-sm font-medium">{group.title}</summary>
                <ul className="divide-y divide-gray-200">
                  {group.files.map(file => {
                    const targetName = weekReference ? sampleWorkspaceFilename(file, weekReference) : file.name
                    const datasetId = imported.get(targetName)
                    const shortcut = practiceTools.get(file.name)
                    const adding = addingFile === targetName
                    const AddIcon = adding ? LoaderCircle : Plus
                    return (
                      <li key={file.name} className="flex flex-wrap items-center justify-between gap-2 py-2">
                        <span className="min-w-0 break-words text-sm">{targetName}</span>
                        {datasetId != null ? (
                          <div className="inline-flex min-h-9 min-w-36 items-center justify-center gap-3 text-sm text-gray-600">
                            <span>{t("Added")}</span>
                            {shortcut && <Link className={actionClass} href={shortcut.path === "/business-impact" ? shortcut.path : `${shortcut.path}?dataset=${datasetId}`}>
                              <LineChart size={16} aria-hidden="true" />{t(shortcut.label)}
                            </Link>}
                          </div>
                        ) : (
                          <button type="button" className={`${actionClass} min-w-36 justify-center`} disabled={busy} onClick={() => {
                            setWeekReference(new Date())
                            void onAdd(file)
                          }}
                            aria-label={`${t("Add to workspace")} ${targetName}`} aria-busy={adding}>
                            <AddIcon size={16} className={adding ? "animate-spin motion-reduce:animate-none" : undefined} aria-hidden="true" />
                            {t(adding ? "Adding..." : "Add to workspace")}
                          </button>
                        )}
                      </li>
                    )
                  })}
                </ul>
              </details>
            </li>
          ))}
        </ul> : <p className="text-sm text-gray-600">{t("Adding samples requires permission to upload datasets.")}</p>}
      </details>
    </section>
  )
}
