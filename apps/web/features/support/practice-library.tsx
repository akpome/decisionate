import { FileText } from "lucide-react"

import library from "./practice-library.generated.json"

const actionClass = "inline-flex min-h-9 items-center gap-2 rounded-md border border-gray-300 px-3 text-sm font-medium hover:bg-gray-100"

// The browser's PDF viewer keeps guides readable without saving a local file.
function GuideLink({ guide, label = "Open PDF" }: { guide: { pdf: string; title: string }; label?: string }) {
  return (
    <a href={library.assetBase + guide.pdf} target="_blank" rel="noopener noreferrer" className={actionClass}
      aria-label={`Open ${guide.title} PDF in a new tab`}>
      <FileText size={16} aria-hidden="true" /> {label}
    </a>
  )
}

export function PracticeLibrary() {
  const [start, ...chapters] = library.guides
  const workbook = library.ownerWorkbook

  return (
    <section id="practice-library" aria-labelledby="practice-library-title" className="space-y-3 border-b border-gray-200 pb-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="practice-library-title" className="text-lg font-semibold">Step-by-step product guides</h2>
        <GuideLink guide={start} label={`${start.title} (PDF, ${start.pageCount} pages)`} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-y border-gray-200 py-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">{workbook.title}</h3>
          <p className="mt-0.5 text-sm text-gray-600">{workbook.summary}</p>
        </div>
        <GuideLink guide={workbook} label="Open workbook PDF" />
      </div>
      <div>
        <h3 className="py-2 text-sm font-semibold">Guides by business and connected tools</h3>
        <ul className="divide-y divide-gray-200 border-y border-gray-200">
          {library.businessPacks.map(pack => (
            <li key={pack.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0 flex-1 basis-64">
                <h4 className="text-sm font-semibold">{pack.title}</h4>
                <p className="mt-0.5 text-sm text-gray-600">{pack.summary}</p>
              </div>
              <GuideLink guide={pack} />
            </li>
          ))}
        </ul>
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
              <GuideLink guide={chapter} />
            </li>
          ))}
        </ul>
      </details>
    </section>
  )
}
