"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useUser } from "@clerk/nextjs"
import { ArrowLeft, RefreshCw } from "lucide-react"
import { useDecisionateText } from "@/app/use-decisionate-language"
import { DashboardPageHeader } from "@/features/dashboard/components/dashboard-page-header"
import { WorkspaceAccessNotice } from "@/features/dashboard/components/workspace-access-notice"
import { savedMergeDefinition } from "@/features/datasets/lib/merge-definition"
import { getDatasets, type DatasetSummary } from "@/lib/api"
import { useActiveWorkspace } from "@/lib/use-active-workspace"
import { useWorkspaceAccess } from "@/lib/use-workspace-access"
import { DatasetJoinPanel, savedJoinDefinition } from "./dataset-join-panel"
import { DatasetMergePanel } from "./dataset-merge-panel"

export function DatasetJoinWorkspace({ fromId, mode = "join" }: { fromId?: number; mode?: "join" | "merge" }) {
  const { user } = useUser()
  const { activeWorkspaceId, workspaceVersion } = useActiveWorkspace(user?.id)
  const access = useWorkspaceAccess(user?.id, { backgroundRefresh: true })
  return <CombinationWorkspace key={JSON.stringify([user?.id, activeWorkspaceId, workspaceVersion, fromId, mode])} fromId={fromId} mode={mode}
    userId={user?.id} email={user?.primaryEmailAddress?.emailAddress} workspaceId={activeWorkspaceId}
    allowed={access.canManageWorkspaceData} checkingAccess={access.loadingWorkspaceAccess} />
}

function CombinationWorkspace({ fromId, mode, userId, email, workspaceId, allowed, checkingAccess }: {
  mode: "join" | "merge"
  fromId?: number; userId?: string; email?: string; workspaceId?: string; allowed: boolean; checkingAccess: boolean
}) {
  const { t } = useDecisionateText()
  const [datasets, setDatasets] = useState<DatasetSummary[]>([])
  const [error, setError] = useState("")
  const [loaded, setLoaded] = useState(false)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!userId || !allowed || checkingAccess) return
    let current = true
    void getDatasets(userId, workspaceId, email).then(result => {
      if (current) { setDatasets(result); setError("") }
    }).catch(failure => {
      if (current) setError(failure instanceof Error ? failure.message : t("Could not load datasets."))
    }).finally(() => { if (current) setLoaded(true) })
    return () => { current = false }
  }, [userId, workspaceId, email, allowed, checkingAccess, retry, t])

  const from = datasets.find(dataset => dataset.id === fromId)
  const merge = mode === "merge" ? savedMergeDefinition(from) : undefined
  const editableMerge = merge && [merge.left, merge.right].every(source => datasets.some(dataset => dataset.id !== fromId && dataset.id === source.dataset_id)) ? merge : undefined
  const editingJoin = mode === "join" && from?.source_type === "joined"
  const join = editingJoin ? savedJoinDefinition(from) : undefined
  const editableJoin = join && join.selections.every(source => datasets.some(dataset => dataset.source_type !== "joined" && dataset.id === source.dataset_id))
  const joinUnavailable = fromId && (!from || (editingJoin && !editableJoin))
  const backToDataset = from && (editingJoin || (mode === "merge" && from.source_type === "merged"))
  return <div className="space-y-6">
    <DashboardPageHeader title={mode === "merge" ? editableMerge ? "Edit merge" : "Merge datasets" : editingJoin ? "Edit join" : "Join datasets"}
      description={t(mode === "merge" ? editableMerge ? "Update this merged dataset. The source datasets are unchanged."
        : "Stack every row from two datasets into a new dataset. The originals are unchanged."
        : editingJoin ? "Update this joined dataset. The source datasets are unchanged." : "Match shared dates when all sources have daily records. Otherwise, match shared months.")}
      leading={<Link href={backToDataset ? `/datasets/${from.id}` : "/datasets"}
        className="inline-flex items-center gap-2 text-sm text-gray-600 hover:text-gray-900"><ArrowLeft size={16} aria-hidden="true" />
        {t(backToDataset ? editingJoin ? "Back to joined dataset" : "Back to merged dataset" : "Back to Datasets")}</Link>} />
    <WorkspaceAccessNotice loading={checkingAccess} canManageWorkspaceData={allowed}
      message={mode === "merge" ? "This shared workspace is read-only. Only workspace data managers can create merged datasets."
        : "This shared workspace is read-only. Only workspace data managers can create joined datasets."} />
    {userId && allowed && !checkingAccess && (!loaded ? <p role="status" className="text-sm text-gray-600">{t("Loading datasets...")}</p>
      : error ? <div className="flex flex-wrap items-center gap-3 text-sm text-red-700">
        <p role="alert">{error}</p><button type="button" className="inline-flex min-h-10 items-center gap-2 rounded-md border px-3" onClick={() => { setLoaded(false); setRetry(value => value + 1) }}><RefreshCw size={16} aria-hidden="true" />{t("Retry")}</button>
      </div> : mode === "merge" ? fromId && !editableMerge ? <div className="space-y-3">
        <p role="status" className="text-sm text-amber-800">{t("The original merge settings or sources are unavailable. This dataset has not changed.")}</p>
        <Link href="/datasets/merge" className="text-sm font-medium text-blue-700 underline">{t("Start a new merge")}</Link>
      </div> : <DatasetMergePanel datasets={datasets.filter(dataset => dataset.id !== fromId)} initial={editableMerge}
        editId={fromId} editFileName={editableMerge ? from?.file_name : undefined} userId={userId} workspaceId={workspaceId} /> : joinUnavailable ? <div className="space-y-3">
        <p role="status" className="text-sm text-amber-800">{t("The original join settings or sources are unavailable. This dataset has not changed.")}</p>
        <Link href="/datasets/join" className="text-sm font-medium text-blue-700 underline">{t("Start a new join")}</Link>
      </div> : <DatasetJoinPanel datasets={datasets} from={from} userId={userId} workspaceId={workspaceId} />)}
  </div>
}
