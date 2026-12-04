"use client"

import { Download, FileText, LoaderCircle } from "lucide-react"
import { useState } from "react"

import library from "./practice-library.generated.json"

const actionClass = "inline-flex min-h-9 items-center gap-2 rounded-md border border-gray-300 px-3 text-sm font-medium hover:bg-gray-100 disabled:opacity-60"
const rollingLabels: Record<string, string> = {
  "service-budget-weekly.csv": "Budget Planner CSV",
  "weekly-shop-targets.csv": "Weekly targets CSV",
  "weekly-shop-operations.csv": "Weekly operations CSV",
}

export function PracticeLibrary() {
  const [loading, setLoading] = useState("")
  const [downloadError, setDownloadError] = useState("")
  const [start, ...exercises] = library.guides

  async function downloadCurrent(filename: string) {
    setDownloadError("")
    setLoading(filename)
    try {
      const [response, { refreshPracticeDates }] = await Promise.all([
        fetch(library.assetBase + filename),
        import("./practice-dates"),
      ])
      if (!response.ok) throw new Error("Download unavailable")
      const csv = refreshPracticeDates(await response.text(), library.mondayAnchor, new Date())
      const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }))
      const link = document.createElement("a")
      link.href = url
      link.download = filename
      document.body.append(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch {
      setDownloadError("The sample could not be downloaded. Please try again.")
    } finally {
      setLoading("")
    }
  }

  return (
    <section id="practice-library" aria-labelledby="practice-library-title" className="space-y-3 border-b border-gray-200 pb-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="practice-library-title" className="text-lg font-semibold">Practice library</h2>
          <p className="mt-1 text-sm text-gray-600">PowerPoint guides and synthetic datasets for every workspace.</p>
        </div>
        <a href={library.assetBase + start.slides} download className={actionClass}>
          <FileText size={16} aria-hidden="true" /> {start.title} ({start.slideCount} slides)
        </a>
      </div>
      <details className="group">
        <summary className="min-h-9 cursor-pointer py-2 text-sm font-medium text-[var(--decisionate-brand-primary-text)]">
          Guided exercises and sample files
        </summary>
        <ul className="divide-y divide-gray-200 border-y border-gray-200">
          {exercises.map(exercise => (
            <li key={exercise.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold">{exercise.title}</h3>
                <p className="mt-0.5 text-sm text-gray-600">{exercise.summary}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <a href={library.assetBase + exercise.slides} download className={actionClass} aria-label={`Download ${exercise.title} PowerPoint`}>
                  <FileText size={16} aria-hidden="true" /> PowerPoint
                </a>
                {"samples" in exercise && exercise.samples && (
                  <a href={library.assetBase + exercise.samples} download className={actionClass} aria-label={`Download ${exercise.title} sample files`}>
                    <Download size={16} aria-hidden="true" /> Sample files ({exercise.sampleCount})
                  </a>
                )}
                {"rolling" in exercise && exercise.rolling?.map(filename => {
                  const Icon = loading === filename ? LoaderCircle : Download
                  return (
                    <button key={filename} type="button" onClick={() => void downloadCurrent(filename)} disabled={Boolean(loading)}
                      aria-busy={loading === filename} className={actionClass}>
                      <Icon size={16} aria-hidden="true" className={loading === filename ? "animate-spin" : undefined} />
                      {rollingLabels[filename] ?? filename}
                    </button>
                  )
                })}
              </div>
            </li>
          ))}
        </ul>
        {downloadError && <p role="alert" className="mt-2 text-sm text-red-700">{downloadError}</p>}
      </details>
    </section>
  )
}
