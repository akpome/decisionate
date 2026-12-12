import { FileText } from "lucide-react"

import library from "./practice-library.generated.json"

const actionClass = "inline-flex min-h-9 items-center gap-2 rounded-md border border-gray-300 px-3 text-sm font-medium hover:bg-gray-100"

export function PracticeLibrary() {
  const [start, ...chapters] = library.guides
  const workbook = library.ownerWorkbook

  return (
    <section id="practice-library" aria-labelledby="practice-library-title" className="space-y-3 border-b border-gray-200 pb-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="practice-library-title" className="text-lg font-semibold">Step-by-step product guides</h2>
        <a href={library.assetBase + start.slides} download className={actionClass}>
          <FileText size={16} aria-hidden="true" /> {start.title} ({start.slideCount} slides)
        </a>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-y border-gray-200 py-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">{workbook.title}</h3>
          <p className="mt-0.5 text-sm text-gray-600">{workbook.summary}</p>
        </div>
        <a href={library.assetBase + workbook.slides} download className={actionClass} aria-label={`Download ${workbook.title} PowerPoint`}>
          <FileText size={16} aria-hidden="true" /> Download workbook
        </a>
      </div>
      <details>
        <summary className="min-h-9 cursor-pointer py-2 text-sm font-medium text-[var(--decisionate-brand-primary-text)]">Browse chapter guides</summary>
        <ul className="divide-y divide-gray-200 border-y border-gray-200">
          {chapters.map(chapter => (
            <li key={chapter.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold">{chapter.title}</h3>
                <p className="mt-0.5 text-sm text-gray-600">{chapter.summary}</p>
              </div>
              <a href={library.assetBase + chapter.slides} download className={actionClass} aria-label={`Download ${chapter.title} PowerPoint`}>
                <FileText size={16} aria-hidden="true" /> PowerPoint
              </a>
            </li>
          ))}
        </ul>
      </details>
    </section>
  )
}
