"use client"

import Link from "next/link"
import { Download, LoaderCircle, Plus } from "lucide-react"
import { useState } from "react"

import { useDecisionateText } from "@/app/use-decisionate-language"
import { canImportSample, getSampleFile, sampleFileUrl, sampleWorkspaceFilename, type SampleFile } from "@/features/datasets/lib/sample-files"
import library from "@/features/support/practice-library.generated.json"
import type { DatasetSummary } from "@/lib/api"

const actionClass = "inline-flex min-h-9 items-center gap-2 rounded-md border border-gray-300 px-3 text-sm font-medium hover:bg-gray-100 disabled:opacity-60"
const groups = library.guides.flatMap(guide => {
  const files: SampleFile[] = [
    ...("files" in guide ? (guide.files ?? []).map(name => ({ name, rolling: false })) : []),
    ...("rolling" in guide ? (guide.rolling ?? []).map(name => ({ name, rolling: true })) : []),
  ]
  return files.length ? [{ id: guide.id, title: guide.title, files, pack: "samples" in guide ? guide.samples : undefined }] : []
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
  const [downloading, setDownloading] = useState("")
  const [downloadError, setDownloadError] = useState("")
  const [weekReference, setWeekReference] = useState<Date | null>(null)
  const byName = new Map(datasets.map(dataset => [dataset.file_name, dataset.id]))

  async function downloadRolling(sample: SampleFile) {
    setDownloading(sample.name)
    setDownloadError("")
    try {
      const file = await getSampleFile(sample, new Date())
      const url = URL.createObjectURL(file)
      const link = document.createElement("a")
      link.href = url
      link.download = file.name
      document.body.append(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch {
      setDownloadError(t("The sample could not be downloaded. Please try again."))
    } finally {
      setDownloading("")
    }
  }

  return (
    <section id="sample-datasets" aria-labelledby="sample-datasets-title" className="scroll-mt-24 border-y border-gray-200 py-3">
      <details onToggle={event => {
        if (event.currentTarget.open) setWeekReference(new Date())
      }}>
        <summary className="min-h-9 cursor-pointer py-2 font-semibold">
          <h2 id="sample-datasets-title" className="inline">{t("Sample datasets")}</h2>
        </summary>
        <ul className="divide-y divide-gray-200">
          {groups.map(group => (
            <li key={group.id}>
              <details>
                <summary className="min-h-9 cursor-pointer py-2 text-sm font-medium">{group.title}</summary>
                {group.pack && (
                  <a href={sampleFileUrl(group.pack)} download className={`${actionClass} my-2`}>
                    <Download size={16} aria-hidden="true" /> {t("Download ZIP")}
                  </a>
                )}
                <ul className="divide-y divide-gray-200">
                  {group.files.map(file => {
                    const targetName = weekReference ? sampleWorkspaceFilename(file, weekReference) : file.name
                    const existing = byName.get(targetName)
                    const adding = addingFile === targetName
                    const AddIcon = adding ? LoaderCircle : Plus
                    return (
                      <li key={file.name} className="flex flex-wrap items-center justify-between gap-2 py-2">
                        <span className="min-w-0 break-all text-sm">{file.name}</span>
                        <div className="flex flex-wrap gap-2">
                          {file.rolling ? (
                            <button type="button" className={actionClass} disabled={Boolean(downloading)} onClick={() => void downloadRolling(file)}
                              aria-label={`${t("Download")} ${file.name}`} aria-busy={downloading === file.name}>
                              <Download size={16} aria-hidden="true" /> {t(downloading === file.name ? "Downloading..." : "Download")}
                            </button>
                          ) : (
                            <a href={sampleFileUrl(file.name)} download className={actionClass} aria-label={`${t("Download")} ${file.name}`}>
                              <Download size={16} aria-hidden="true" /> {t("Download")}
                            </a>
                          )}
                          {existing ? (
                            <Link href={`/datasets/${existing}`} className={actionClass} aria-label={`${t("Open dataset")} ${file.name}`}>{t("Open dataset")}</Link>
                          ) : canAdd && canImportSample(file) && (
                            <button type="button" className={`${actionClass} min-w-36 justify-center`} disabled={busy} onClick={() => {
                              setWeekReference(new Date())
                              void onAdd(file)
                            }}
                              aria-label={`${t("Add to workspace")} ${file.name}`} aria-busy={adding}>
                              <AddIcon size={16} className={adding ? "animate-spin motion-reduce:animate-none" : undefined} aria-hidden="true" />
                              {t(adding ? "Adding..." : "Add to workspace")}
                            </button>
                          )}
                        </div>
                      </li>
                    )
                  })}
                </ul>
              </details>
            </li>
          ))}
        </ul>
        {downloadError && <p role="alert" className="mt-2 text-sm text-red-700">{downloadError}</p>}
      </details>
    </section>
  )
}
