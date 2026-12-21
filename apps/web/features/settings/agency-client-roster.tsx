"use client"

import { useEffect, useState } from "react"
import { RefreshCw } from "lucide-react"
import { getAgencyClientRoster, type AgencyClientRoster as Roster } from "@/lib/api"

export function AgencyClientRoster({ userId, workspaceId, workspaceVersion }: {
  userId: string
  workspaceId: string
  workspaceVersion: string
}) {
  const [roster, setRoster] = useState<Roster[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [search, setSearch] = useState("")
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    let current = true
    setLoading(true)
    setError("")
    void getAgencyClientRoster(userId, workspaceId).then(rows => {
      if (current) setRoster(rows)
    }).catch(failure => {
      if (current) {
        setRoster([])
        setError(failure instanceof Error ? failure.message : "Unable to load client owners and users.")
      }
    }).finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [userId, workspaceId, workspaceVersion, revision])

  const query = search.trim().toLowerCase().replaceAll("_", " ")
  const rows = roster.flatMap(workspace => (workspace.people.length ? workspace.people : [null]).map((person, index) => ({ workspace, person, index })))
  const filtered = rows.filter(({ workspace, person }) => !query || [workspace.workspace_name, person?.email, person?.name, person?.role, person?.status,
    workspace.is_paused ? "paused" : "active"].some(value => value?.toLowerCase().replaceAll("_", " ").includes(query)))
  const owners = rows.filter(({ person }) => person?.role === "client_owner" && person.status !== "invited").length
  const users = rows.filter(({ person }) => person?.role === "client_user" && person.status !== "invited").length
  const pending = rows.filter(({ person }) => person?.status === "invited").length

  return <section className="mt-5 space-y-3 border-t border-gray-100 pt-5" aria-labelledby="client-roster-heading">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h3 id="client-roster-heading" className="text-sm font-semibold">Client owners and users</h3>
        {!loading && !error && <p className="mt-1 text-xs text-gray-600">{owners} owners / {users} users / {pending} pending invitations</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input aria-label="Search client owners and users" value={search} onChange={event => setSearch(event.target.value)}
          placeholder="Search clients or users" className="h-9 w-full rounded-md border border-gray-300 px-3 text-sm sm:w-60" />
        <button type="button" onClick={() => setRevision(value => value + 1)} disabled={loading}
          className="inline-flex h-9 items-center gap-2 rounded-md border border-gray-300 px-3 text-sm disabled:opacity-50" aria-label="Refresh client directory">
          <RefreshCw size={15} className={loading ? "animate-spin" : undefined} /> Refresh
        </button>
      </div>
    </div>
    {loading ? <p role="status" className="text-sm text-gray-600">Loading client owners and users...</p>
      : error ? <p role="alert" className="text-sm text-red-700">{error}</p>
      : filtered.length === 0 ? <p className="text-sm text-gray-600">{roster.length ? "No client owners or users match this search." : "No client workspaces are linked to this agency."}</p>
      : <div className="max-h-96 overflow-auto" role="region" aria-label="Client owners and users table" tabIndex={0}>
        <table className="min-w-[560px] w-full divide-y divide-gray-200 text-left text-sm">
          <thead className="sticky top-0 bg-gray-50 text-xs font-medium text-gray-600"><tr>
            <th scope="col" className="px-3 py-2">Workspace</th><th scope="col" className="px-3 py-2">User</th>
            <th scope="col" className="px-3 py-2">Role</th><th scope="col" className="px-3 py-2">Status</th>
          </tr></thead>
          <tbody className="divide-y divide-gray-100">{filtered.map(({ workspace, person, index }) => <tr key={`${workspace.workspace_id}:${index}`}>
            <td className="max-w-60 break-words px-3 py-2 font-medium">{workspace.workspace_name}{workspace.is_paused && <span className="block text-xs text-amber-700">Workspace paused</span>}</td>
            <td className="max-w-72 break-all px-3 py-2 text-gray-700">{person ? <>{person.name && <span className="block font-medium">{person.name}</span>}{person.email || "Email unavailable"}</> : "No owner or users assigned"}</td>
            <td className="whitespace-nowrap px-3 py-2 text-gray-700">{person ? person.role === "client_owner" ? "Client Owner" : person.role === "client_user" ? "Client User" : person.role.replaceAll("_", " ") : "—"}</td>
            <td className="whitespace-nowrap px-3 py-2 text-gray-600">{person ? person.status === "invited" ? "Invitation pending" : person.status === "paused" ? "Account paused" : "Joined" : "—"}</td>
          </tr>)}</tbody>
        </table>
      </div>}
  </section>
}
