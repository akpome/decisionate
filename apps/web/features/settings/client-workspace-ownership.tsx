"use client"

import { useClerk } from "@clerk/nextjs"
import { useEffect, useId, useRef, useState } from "react"
import { Check, Mail, Play, RefreshCw, Trash2, Unlink, X } from "lucide-react"
import { getHostedWorkspaceReturnUrl } from "@/features/hosted-subdomains/types"

import {
  deleteOwnedWorkspace, getAgencyClientInvitations, inviteExistingAgencyClient,
  respondToAgencyClientInvitation, startIndependentWorkspaceTrial, unlinkOwnedWorkspaceAgency, updateAgencyOwnerAccess,
  type AgencyClientInvitation, type OrganizationWorkspaceRecord,
} from "@/lib/api"
import { clearActiveWorkspaceId, notifyWorkspaceAccessChanged } from "@/lib/workspace-context"
import { isAgencyManagedWorkspace } from "@/lib/workspace-ownership"

const button = "inline-flex min-h-10 items-center justify-center gap-2 rounded-md border border-gray-200 bg-white px-3 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
const message = (error: unknown) => error instanceof Error ? error.message : "The workspace could not be updated. Please try again."

function refreshAccess() {
  notifyWorkspaceAccessChanged()
  window.dispatchEvent(new Event("decisionate:billing-updated"))
}

export function ExistingClientInvitation({ userId }: { userId: string }) {
  const [email, setEmail] = useState("")
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState("")
  const [error, setError] = useState("")
  const pending = useRef(false)

  async function invite() {
    if (pending.current || !email.trim()) return
    pending.current = true; setBusy(true); setError(""); setNotice("")
    try {
      const result = await inviteExistingAgencyClient(email.trim(), userId)
      if (result.email_status === "sent") { setNotice("Invitation sent. The workspace owner must approve it before joining your agency."); setEmail("") }
      else setError(result.email_error || "The invitation was saved, but its email was not confirmed.")
    } catch (failure) { setError(message(failure)) }
    finally { pending.current = false; setBusy(false) }
  }

  return <details className="mt-5 border-t border-gray-100 pt-5">
    <summary className="cursor-pointer text-sm font-semibold">Link an existing workspace</summary>
    <p className="mt-2 text-xs text-gray-600">Use the current owner email to reinvite a client who has unlinked. The existing workspace and its data are retained.</p>
    <form onSubmit={event => { event.preventDefault(); void invite() }}>
    <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end">
      <label className="min-w-0 flex-1 text-xs text-gray-600">Existing workspace owner email<input type="email" required value={email} onChange={event => setEmail(event.target.value)} disabled={busy} className="mt-1 h-10 w-full rounded-md border border-gray-200 bg-white px-3 text-sm" /></label>
      <button type="submit" disabled={busy || !email.trim()} className={button}><Mail size={16} />{busy ? "Sending..." : "Invite to agency"}</button>
    </div>
    {notice && <p role="status" className="mt-3 text-sm text-green-700">{notice}</p>}
    {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
    </form>
  </details>
}

export function ClientWorkspaceOwnership({ userId, workspace, view = "settings" }: { userId: string; workspace: OrganizationWorkspaceRecord; view?: "settings" | "recovery" }) {
  const recovery = view === "recovery" && workspace.agency_removed === true
  const canReviewInvitations = view === "settings" && workspace.agency_removed === true && workspace.role === "owner"
  const canDelete = view === "settings" && (workspace.agency_removed || workspace.is_paused === false)
  const canChangeAgencyAccess = view === "settings" && workspace.is_paused === false && !workspace.agency_removed &&
    isAgencyManagedWorkspace(workspace) && ["client", "client_owner", "owner"].includes(workspace.role)
  const { signOut } = useClerk()
  const [invitations, setInvitations] = useState<AgencyClientInvitation[]>([])
  const [loadedInvitationKey, setLoadedInvitationKey] = useState("")
  const [retry, setRetry] = useState(0)
  const invitationKey = `${userId}:${workspace.owner_user_id}:${retry}`
  const loading = canReviewInvitations && loadedInvitationKey !== invitationKey
  const [busy, setBusy] = useState("")
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [deleting, setDeleting] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [deleted, setDeleted] = useState(false)
  const [confirmation, setConfirmation] = useState("")
  const [agencyAccessUpdate, setAgencyAccessUpdate] = useState<{ previous: boolean; enabled: boolean } | null>(null)
  const persistedAgencyAccess = workspace.agency_owner_access_enabled === true
  const agencyAccessEnabled = agencyAccessUpdate?.previous === persistedAgencyAccess ? agencyAccessUpdate.enabled : persistedAgencyAccess
  const agencyAccessDescriptionId = useId()
  const pending = useRef(false)
  const deleteDialog = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    if (!deleting || !canDelete) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    deleteDialog.current?.showModal()
    return () => { opener?.focus() }
  }, [canDelete, deleting])

  useEffect(() => {
    if (!canReviewInvitations) return
    let cancelled = false
    void getAgencyClientInvitations(userId, workspace.owner_user_id).then(items => {
      if (!cancelled) setInvitations(items)
    }).catch(failure => { if (!cancelled) setError(message(failure)) }).finally(() => { if (!cancelled) setLoadedInvitationKey(invitationKey) })
    return () => { cancelled = true }
  }, [userId, workspace.owner_user_id, canReviewInvitations, invitationKey])

  async function changeAgencyAccess(enabled: boolean) {
    if (!canChangeAgencyAccess || pending.current || enabled === agencyAccessEnabled) return
    pending.current = true; setBusy("agency-access"); setError(""); setNotice("")
    try {
      const result = await updateAgencyOwnerAccess(enabled, userId, workspace.owner_user_id)
      setAgencyAccessUpdate({ previous: persistedAgencyAccess, enabled: result.agency_owner_access_enabled })
    } catch (failure) { setError(message(failure)) }
    finally { pending.current = false; setBusy("") }
  }

  async function act(action: string, invitation?: AgencyClientInvitation) {
    if (pending.current) return
    if (action === "trial" && !workspace.agency_removed) return
    if (action === "delete" && (!canDelete || confirmation.trim() !== workspace.name)) return
    pending.current = true; setBusy(action); setError(""); setNotice("")
    try {
      if (action === "leave") {
        await unlinkOwnedWorkspaceAgency(userId, workspace.owner_user_id)
        setLeaving(false)
        refreshAccess()
      } else if (action === "trial") {
        const result = await startIndependentWorkspaceTrial(userId, workspace.owner_user_id)
        setNotice(`Your ${result.trial_days}-day trial has started. Your existing workspace is ready.`)
        refreshAccess()
      } else if (action === "delete") {
        await deleteOwnedWorkspace(confirmation.trim(), userId, workspace.owner_user_id)
        setDeleted(true)
        clearActiveWorkspaceId(userId)
        await signOut({ redirectUrl: "/sign-in" })
      } else if (action === "sign-out") {
        await signOut({ redirectUrl: "/sign-in" })
      } else if (canReviewInvitations && invitation) {
        const result = await respondToAgencyClientInvitation(invitation.id, action === "accept", userId, workspace.owner_user_id)
        setInvitations(items => items.filter(item => item.id !== invitation.id))
        if (action === "accept" && "accepted" in result && result.accepted && result.workspace_id === workspace.owner_user_id) {
          const hostedWorkspace = getHostedWorkspaceReturnUrl(result.portal_origin, result.workspace_id)
          if (hostedWorkspace) {
            window.location.replace(hostedWorkspace)
            return
          }
        }
        setNotice(action === "accept" ? `Your workspace has joined ${invitation.agency_name}. Agency data access remains off until you enable it.` : "Agency invitation declined.")
        refreshAccess()
      }
    } catch (failure) { setError(message(failure)) }
    finally { pending.current = false; setBusy("") }
  }

  if (deleted) return <section role="status" className="py-5">
    <h2 className="text-lg font-semibold">Workspace deleted</h2>
    <p className="mt-2 text-sm text-gray-600">Sign out to finish. Any other workspaces you belong to are unchanged.</p>
    <button type="button" disabled={Boolean(busy)} onClick={() => void act("sign-out")} className={`${button} mt-4`}>Sign out</button>
    {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
  </section>

  return <section className="border-t border-gray-200 py-5">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <h2 className="text-lg font-semibold">{recovery ? "Continue with Decisionate" : workspace.agency_removed ? "Client account unlinked" : "Agency connection"}</h2>
        <p className="mt-2 text-sm text-gray-600">{recovery ? "Your data is preserved. Choose how to continue independently." : workspace.agency_removed ? "Your agency is no longer linked. Your data is preserved." : "Unlink your agency to manage this workspace independently. Your workspace and data will be kept."}</p>
      </div>
      {view === "settings" && !workspace.agency_removed && (
        <button type="button" disabled={Boolean(busy)} onClick={() => setLeaving(true)} className={button}><Unlink size={16} />Unlink agency</button>
      )}
    </div>
    {canChangeAgencyAccess && (
      <div className="mt-5 border-t border-gray-200 pt-4">
        <label className="flex min-h-10 w-fit items-center gap-3 text-sm font-medium">
          <input type="checkbox" checked={agencyAccessEnabled} disabled={Boolean(busy)} aria-describedby={agencyAccessDescriptionId}
            onChange={event => void changeAgencyAccess(event.target.checked)}
            className="h-4 w-4 accent-[var(--decisionate-brand-primary)] disabled:opacity-60" />
          Allow agency access
        </label>
        <p id={agencyAccessDescriptionId} className="max-w-xl text-sm text-gray-600">Lets the managing agency owner open this workspace and view its data. Billing and ownership stay the same.</p>
        {busy === "agency-access" && <p role="status" className="mt-2 text-sm text-gray-600">Updating agency access...</p>}
      </div>
    )}
    {recovery && <div className="mt-4 flex flex-wrap items-center gap-3">
      {!workspace.independent_trial_started && workspace.is_paused !== false && <button type="button" disabled={Boolean(busy)} onClick={() => void act("trial")} className={`${button} text-blue-700`}><Play size={16} />{busy === "trial" ? "Starting..." : "Start free trial"}</button>}
    </div>}
    {canReviewInvitations && <div id="agency-invitations" className="mt-5 border-t border-gray-200 pt-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold">Agency invitations</h3>
        <button type="button" disabled={loading || Boolean(busy)} title="Refresh invitations" aria-label="Refresh invitations" onClick={() => { setError(""); setRetry(value => value + 1) }} className={`${button} px-2`}><RefreshCw size={16} aria-hidden="true" /></button>
      </div>
      {loading ? <p role="status" className="mt-2 text-sm text-gray-500">Loading invitations...</p> : invitations.length === 0 ? !error && <p className="mt-2 text-sm text-gray-500">No pending agency invitations.</p> : invitations.map(invitation => <div key={invitation.id} className="mt-3 flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 py-3">
        <span className="min-w-0 break-words text-sm font-medium">{invitation.agency_name}</span>
        <div className="flex flex-wrap gap-2"><button type="button" disabled={Boolean(busy)} onClick={() => void act("accept", invitation)} className={button}><Check size={16} />{busy === "accept" ? "Joining..." : "Join agency"}</button><button type="button" disabled={Boolean(busy)} onClick={() => void act("decline", invitation)} className={button}><X size={16} />Decline</button></div>
      </div>)}
    </div>}
    {notice && <p role="status" className="mt-3 text-sm text-green-700">{notice}</p>}
    {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
    {canDelete && <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-red-200 pt-5">
      <p className="text-sm text-gray-600">Deleting this workspace permanently removes its data.</p>
      <button type="button" disabled={Boolean(busy)} onClick={() => { setDeleting(true); setConfirmation("") }} className={`${button} text-red-600`}><Trash2 size={16} />Delete workspace</button>
    </div>}
    {leaving && !workspace.agency_removed && <div role="dialog" aria-modal="true" aria-labelledby="owned-workspace-unlink" className="fixed inset-0 z-[100] flex items-center justify-center bg-gray-950/60 p-4">
      <form className="max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-lg bg-white p-5" onSubmit={event => { event.preventDefault(); void act("leave") }}>
        <h2 id="owned-workspace-unlink" className="text-lg font-semibold">Unlink your agency?</h2>
        <p className="mt-3 text-sm text-gray-600">Your agency will lose access to {workspace.name} and will no longer pay for it. Your data will stay in this workspace.</p>
        <p className="mt-2 text-sm text-gray-600">After unlinking, use Billing to start a Decisionate trial or choose a plan. You can delete the workspace in Settings.</p>
        {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
        <div className="mt-5 flex justify-end gap-3"><button type="button" disabled={Boolean(busy)} onClick={() => setLeaving(false)} className={button}>Cancel</button><button type="submit" disabled={Boolean(busy)} className={button}><Unlink size={16} />{busy === "leave" ? "Unlinking..." : "Unlink agency"}</button></div>
      </form>
    </div>}
    {deleting && canDelete && <dialog ref={deleteDialog} aria-labelledby="owned-workspace-delete"
      onCancel={event => { if (busy) event.preventDefault(); else setDeleting(false) }}
      className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-lg border border-gray-200 bg-white p-5 text-gray-950 shadow-xl backdrop:bg-gray-950/60">
      <form onSubmit={event => { event.preventDefault(); void act("delete") }}>
        <h2 id="owned-workspace-delete" className="text-lg font-semibold">Delete your workspace?</h2>
        <p className="mt-3 text-sm text-gray-600">This permanently deletes {workspace.name}, its datasets, reports, connections and decisions.</p>
        {!workspace.agency_removed && <p className="mt-2 text-sm text-gray-600">This also removes the workspace from your agency and ends access for anyone you invited.</p>}
        <p className="mt-2 text-sm text-gray-600">You will be signed out. Your app account is removed if it has no other workspaces. Other members&apos; shared accounts and your sign-in provider account are not deleted.</p>
        <label className="mt-4 block text-sm">Type {workspace.name} to confirm<input autoFocus value={confirmation} onChange={event => setConfirmation(event.target.value)} disabled={Boolean(busy)} className="mt-2 h-10 w-full rounded-md border border-gray-200 px-3" /></label>
        {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
        <div className="mt-5 flex flex-wrap justify-end gap-3"><button type="button" disabled={Boolean(busy)} onClick={() => setDeleting(false)} className={button}>Cancel</button><button type="submit" disabled={Boolean(busy) || confirmation.trim() !== workspace.name} className={`${button} text-red-600`}><Trash2 size={16} />{busy === "delete" ? "Deleting..." : "Permanently delete"}</button></div>
      </form>
    </dialog>}
  </section>
}
