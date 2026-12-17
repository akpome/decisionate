"use client"

import { useState } from "react"
import dynamic from "next/dynamic"
import { BookOpen, ChevronDown } from "lucide-react"

const DatasetCombinationGuides = dynamic(() => import("@/features/support/workflow-guides").then(module => module.DatasetCombinationGuides), {
  loading: () => <p role="status" className="py-2 text-sm text-gray-600">Loading product guidance...</p>,
})

export function DatasetProductGuidance() {
  const [open, setOpen] = useState(false)
  return <details onToggle={event => setOpen(event.currentTarget.open)} className="group/dataset-guide border-b border-gray-200 pb-2">
    <summary className="flex min-h-10 w-fit cursor-pointer list-none items-center gap-2 text-sm font-medium">
      <BookOpen size={16} aria-hidden="true" className="shrink-0" />
      Product guidance
      <ChevronDown size={16} aria-hidden="true" className="shrink-0 group-open/dataset-guide:rotate-180" />
    </summary>
    {open && <DatasetCombinationGuides />}
  </details>
}
