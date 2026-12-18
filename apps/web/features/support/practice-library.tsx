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
        <a href={library.assetBase + start.pdf} download className={actionClass}>
          <FileText size={16} aria-hidden="true" /> {start.title} (PDF, {start.pageCount} pages)
        </a>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-y border-gray-200 py-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">{workbook.title}</h3>
          <p className="mt-0.5 text-sm text-gray-600">{workbook.summary}</p>
        </div>
        <a href={library.assetBase + workbook.pdf} download className={actionClass} aria-label={`Download ${workbook.title} PDF`}>
          <FileText size={16} aria-hidden="true" /> Download workbook PDF
        </a>
      </div>
      <details open>
        <summary className="min-h-9 cursor-pointer py-2 text-sm font-medium text-[var(--decisionate-brand-primary-text)]">Guides by business and connected tools</summary>
        <ul className="divide-y divide-gray-200 border-y border-gray-200">
          {library.businessPacks.map(pack => (
            <li key={pack.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-semibold">{pack.title}</h3>
                <p className="mt-0.5 text-sm text-gray-600">{pack.summary}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <a href={library.assetBase + pack.pdf} download className={actionClass} aria-label={`Download ${pack.title} PDF`}>
                  <FileText size={16} aria-hidden="true" /> Download PDF
                </a>
                <a href={library.assetBase + pack.samples} download className={actionClass} aria-label={`Download ${pack.title} datasets`}>Download datasets</a>
              </div>
            </li>
          ))}
        </ul>
      </details>
      <details>
        <summary className="min-h-9 cursor-pointer py-2 text-sm font-medium text-[var(--decisionate-brand-primary-text)]">Browse chapter guides</summary>
        <ul className="divide-y divide-gray-200 border-y border-gray-200">
          {chapters.map(chapter => (
            <li key={chapter.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold">{chapter.title}</h3>
                <p className="mt-0.5 text-sm text-gray-600">{chapter.summary}</p>
              </div>
              <a href={library.assetBase + chapter.pdf} download className={actionClass} aria-label={`Download ${chapter.title} PDF`}>
                <FileText size={16} aria-hidden="true" /> Download PDF
              </a>
            </li>
          ))}
        </ul>
      </details>
    </section>
  )
}
