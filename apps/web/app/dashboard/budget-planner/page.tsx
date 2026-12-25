"use client"

import { useUser } from "@clerk/nextjs"
import { useWorkspaceAccess } from "@/lib/use-workspace-access"
import { workspaceCurrency } from "@/lib/currency"
import { BudgetPlanner } from "@/features/budget-planner/budget-planner"

export default function BudgetPlannerPage() {
  const { user, isLoaded } = useUser()
  const access = useWorkspaceAccess(user?.id, { backgroundRefresh: true })
  const { activeWorkspaceId } = access
  if (!isLoaded || access.loadingWorkspaceAccess) return <p role="status">Loading workspace...</p>
  if (!user) return <p role="status">Sign in to view budget plans.</p>
  return <BudgetPlanner key={`${user.id}:${activeWorkspaceId}`} userId={user.id} workspaceId={activeWorkspaceId}
    defaultCurrency={workspaceCurrency(access.activeWorkspace)}
    canSave={access.canManageWorkspaceData || access.canCreateDecisions} canDecide={access.canCreateDecisions} />
}
