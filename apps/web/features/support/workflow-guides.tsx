"use client"

import { ArrowUpRight, ChevronDown, Search } from "lucide-react"
import Link from "next/link"
import { useState } from "react"
import { canonicalWorkspacePathname } from "@/lib/application-routes"
import { guidanceCopy, safeGuidanceRoute } from "./guidance-copy"
import guideData from "./workflow-guides.generated.json"

export function filterWorkflowGuides(query: string, category: string) {
  const terms = query.trim().toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
  return guideData.flatMap(group => {
    if (category && group.id !== category) return []
    const articles = group.articles.flatMap(article => {
      if (!terms.length) return [article]
      const sections = article.sections.filter(section => {
        const text = [group.label, article.title, section.title, ...section.questions, section.body].join(" ").toLowerCase()
        return terms.every(term => text.includes(term))
      })
      return sections.length ? [{ ...article, sections }] : []
    })
    return articles.length ? [{ ...group, articles }] : []
  })
}

type GuideArticle = (typeof guideData)[number]["articles"][number]

function GuideSection({ section, showTitle = true, openLabel = "Open page" }: {
  section: GuideArticle["sections"][number]; showTitle?: boolean; openLabel?: string | null
}) {
  return <section className="max-w-3xl border-l border-gray-200 pl-4">
    {showTitle && <h4 className="text-sm font-semibold">{section.title}</h4>}
    <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-gray-600">{guidanceCopy(section.body)}</p>
    {openLabel && safeGuidanceRoute(section.route) && section.route !== "/help" && <Link href={canonicalWorkspacePathname(section.route)} prefetch={false}
      className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-blue-700 underline">
      {openLabel} <ArrowUpRight size={13} aria-hidden="true" />
    </Link>}
  </section>
}

function ArticleGuide({ article, expanded }: { article: GuideArticle; expanded: boolean }) {
  const [opened, setOpened] = useState(false)
  return <details open={expanded || undefined} onToggle={event => setOpened(event.currentTarget.open)} className="group/guide border-b border-gray-200">
    <summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-3 text-sm font-medium">
      <span className="min-w-0 break-words">{article.title}</span>
      <ChevronDown size={16} aria-hidden="true" className="shrink-0 group-open/guide:rotate-180" />
    </summary>
    {(opened || expanded) && <div className="space-y-5 pb-4">
      {article.sections.map(section => <GuideSection key={section.id} section={section} />)}
    </div>}
  </details>
}

const datasetGuideSections = [
  ["when-should-i-use-merge-join-or-entity-matching", "Which tool should I use?"],
  ["create-name-and-reopen-a-combined-dataset", "Create, name and edit datasets"],
  ["join-datasets-by-month-or-day", "Join datasets"],
  ["which-dates-does-a-join-include-by-default", "Full history or custom join dates"],
  ["how-do-i-join-datasets-by-sku-order-id-or-another-column", "Join by SKU or order ID"],
  ["merge-datasets-by-stacking-rows", "Merge datasets"],
  ["match-customer-or-product-identities", "Entity Matching"],
] as const

export function DatasetCombinationGuides() {
  const article = guideData.find(group => group.id === "data")?.articles.find(item => item.id === "joins-entities")
  return <div className="max-w-3xl divide-y divide-gray-200">
    {datasetGuideSections.map(([id, title], index) => {
      const section = article?.sections.find(item => item.id === `joins-entities:${id}`)
      return section && <details key={id} open={index === 0 || undefined} className="group/tool py-2">
        <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-3 text-sm font-medium">
          {title}<ChevronDown size={16} aria-hidden="true" className="shrink-0 group-open/tool:rotate-180" />
        </summary>
        <GuideSection section={section} showTitle={false} openLabel={index === 0 ? null : section.route === "/datasets" ? "Open Datasets" : `Open ${title}`} />
      </details>
    })}
  </div>
}

export default function WorkflowGuides() {
  const [query, setQuery] = useState("")
  const [category, setCategory] = useState("")
  const groups = filterWorkflowGuides(query, category)
  return <div className="mt-4 space-y-5">
    <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,16rem)]">
      <label className="min-w-0 text-xs font-medium text-gray-600">
        Search workflow guides
        <span className="relative mt-1 block">
          <Search size={15} aria-hidden="true" className="pointer-events-none absolute left-3 top-3 text-gray-500" />
          <input type="search" value={query} maxLength={120} onChange={event => setQuery(event.target.value)}
            className="h-10 w-full min-w-0 rounded-md border border-gray-300 bg-transparent pl-9 pr-3 text-sm text-gray-950" />
        </span>
      </label>
      <label className="min-w-0 text-xs font-medium text-gray-600">
        Topic
        <select value={category} onChange={event => setCategory(event.target.value)}
          className="mt-1 h-10 w-full min-w-0 rounded-md border border-gray-300 bg-white px-3 text-sm text-gray-950">
          <option value="">All topics</option>
          {guideData.map(group => <option key={group.id} value={group.id}>{group.label}</option>)}
        </select>
      </label>
    </div>
    {!groups.length && <p role="status" className="text-sm text-gray-600">No workflow guides match your search.</p>}
    {groups.map(group => <section key={group.id} aria-labelledby={`workflow-topic-${group.id}`}>
      <h3 id={`workflow-topic-${group.id}`} className="border-b border-gray-200 pb-2 text-sm font-semibold">{group.label}</h3>
      {group.articles.map(article => <ArticleGuide key={article.id} article={article} expanded={Boolean(query.trim())} />)}
    </section>)}
  </div>
}
