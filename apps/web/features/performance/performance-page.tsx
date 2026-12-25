"use client"

import { useUser } from "@clerk/nextjs"
import { useWorkspaceAccess } from "@/lib/use-workspace-access"
import { workspaceCurrency } from "@/lib/currency"
import { PerformanceWorkspace } from "./performance-workspace"
import type { ToolKind } from "./types"

export default function PerformancePage({ kind }: { kind: ToolKind }) {
  const { user, isLoaded } = useUser()
  const access = useWorkspaceAccess(user?.id, { backgroundRefresh: true })
  const { activeWorkspaceId } = access
  if (!isLoaded || access.loadingWorkspaceAccess) return <p role="status">Loading workspace...</p>
  if (!user?.id) return <p role="status">Sign in to view analyses.</p>
  return <PerformanceWorkspace key={`${user.id}:${activeWorkspaceId}:${kind}`} kind={kind} userId={user.id} workspaceId={activeWorkspaceId}
    defaultCurrency={workspaceCurrency(access.activeWorkspace)}
    canSave={access.canManageWorkspaceData || access.canCreateDecisions} canManage={access.canManageWorkspaceData} canDecide={access.canCreateDecisions} />
}
