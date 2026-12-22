"use client"

import { useMemo, useState } from "react"
import { Users } from "lucide-react"
import type { PlatformAdminOrganization } from "@/lib/api"

type ConnectorUsage = {
  sourceType: string
  label: string
  workspaceCount: number
  configuredWorkspaceCount: number
  connected: number
  reconnect: number
  other: number
  total: number
}

type UsageSort = "workspaceCount" | "connected" | "reconnect" | "total" | "label"

export function summarizeConnectorUsage(organizations: PlatformAdminOrganization[]) {
  const bySource = new Map<string, ConnectorUsage>()
  let workspacesInUse = 0
  let reconnectCountsAvailable = true

  // The API groups connection records by workspace, source and status. Count
  // records by status, but count each workspace only once per source (and once
  // across all sources in the summary), even if it has several accounts.
  for (const organization of organizations) {
    const configured = new Set<string>()
    const inUse = new Set<string>()
    for (const connector of organization.connectors ?? []) {
      if (!connector.connection_count) continue
      if (connector.reconnect_required_count == null) reconnectCountsAvailable = false
      const reconnect = connector.reconnect_required_count ?? 0
      const connected = connector.status === "connected" ? connector.connection_count - reconnect : 0
      const usage = bySource.get(connector.source_type) ?? {
        sourceType: connector.source_type, label: connector.label, workspaceCount: 0, configuredWorkspaceCount: 0,
        connected: 0, reconnect: 0, other: 0, total: 0,
      }
      usage.connected += connected
      usage.reconnect += reconnect
      usage.other += connector.connection_count - connected - reconnect
      usage.total += connector.connection_count
      bySource.set(connector.source_type, usage)
      configured.add(connector.source_type)
      if (connected + reconnect > 0) inUse.add(connector.source_type)
    }
    for (const source of configured) bySource.get(source)!.configuredWorkspaceCount++
    for (const source of inUse) bySource.get(source)!.workspaceCount++
    if (inUse.size) workspacesInUse++
  }

  const rows = [...bySource.values()]
  return {
    rows,
    workspacesInUse,
    connectorsInUse: rows.filter(row => row.workspaceCount > 0).length,
    connected: rows.reduce((total, row) => total + row.connected, 0),
    reconnect: rows.reduce((total, row) => total + row.reconnect, 0),
    total: rows.reduce((total, row) => total + row.total, 0),
    reconnectCountsAvailable,
  }
}

export function ConnectorUsagePanel({ organizations, onViewWorkspaces }: {
  organizations: PlatformAdminOrganization[]
  onViewWorkspaces: (sourceType: string, label: string, inUseOnly: boolean) => void
}) {
  const [search, setSearch] = useState("")
  const [sort, setSort] = useState<UsageSort>("workspaceCount")
  const summary = useMemo(() => summarizeConnectorUsage(organizations), [organizations])
  const query = search.trim().toLowerCase()
  const rows = summary.rows.filter(row => row.label.toLowerCase().includes(query) || row.sourceType.includes(query))
    .sort((a, b) => sort === "label" ? a.label.localeCompare(b.label) : b[sort] - a[sort] || b.workspaceCount - a.workspaceCount || a.label.localeCompare(b.label))
  const formatCount = (value: number) => value.toLocaleString()

  return <section className="mt-6 border-t border-gray-200">
    <div className="flex flex-wrap items-end justify-between gap-4 border-b border-gray-200 px-5 py-4">
      <div>
        <h2 className="font-semibold">Connector usage</h2>
        <p className="mt-1 text-sm text-gray-500">Saved connections across all customer and client workspaces.</p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs font-medium text-gray-600">Search connectors
          <input value={search} onChange={event => setSearch(event.target.value)} placeholder="Connector name" className="mt-1 block w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm sm:w-48" />
        </label>
        <label className="text-xs font-medium text-gray-600">Sort by
          <select value={sort} onChange={event => setSort(event.target.value as UsageSort)} className="mt-1 block w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm">
            <option value="workspaceCount">Workspaces in use</option>
            <option value="connected">Connected</option>
            <option value="reconnect">Need reconnect</option>
            <option value="total">Total connections</option>
            <option value="label">Connector name</option>
          </select>
        </label>
      </div>
    </div>
    <dl className="grid grid-cols-2 gap-x-4 gap-y-5 border-b border-gray-200 px-5 py-4 md:grid-cols-5">
      {([
        ["Connector types in use", summary.connectorsInUse],
        ["Workspaces in use", summary.workspacesInUse],
        ["Connected", summary.connected],
        ["Need reconnect", summary.reconnectCountsAvailable ? summary.reconnect : null],
        ["Total connections", summary.total],
      ] as const).map(([label, value]) => <div key={label}>
        <dt className="text-xs font-medium text-gray-500">{label}</dt>
        <dd className="mt-1 text-2xl font-semibold tabular-nums text-gray-900">{typeof value === "number" ? formatCount(value) : "Not available"}</dd>
      </div>)}
    </dl>
    <p className="px-5 py-3 text-xs leading-relaxed text-gray-500">
      Workspaces in use have a connected record or one requiring reauthorization. Each workspace is counted once per connector. Setup-only records do not count as in use. Counts include saved connections in paused workspaces and are not a live API health check.
      {!summary.reconnectCountsAvailable && " Reconnection counts are unavailable from the current inventory; in-use totals include connected records and any reported reconnect requirements."}
    </p>
    {rows.length > 0 ? <div role="region" aria-label="Connector usage table" tabIndex={0} className="max-w-full overflow-x-auto">
      <table className="admin-data-table min-w-[1152px] divide-y divide-gray-200 text-left text-sm">
        <colgroup>
          <col style={{ width: 190 }} />
          <col style={{ width: 154 }} />
          <col style={{ width: 112 }} />
          <col style={{ width: 130 }} />
          <col style={{ width: 110 }} />
          <col style={{ width: 132 }} />
          <col style={{ width: 170 }} />
          <col style={{ width: 144 }} />
        </colgroup>
        <thead className="bg-gray-50 text-xs text-gray-500">
          <tr>
            <th scope="col" className="font-medium">Connector</th>
            <th scope="col" className="admin-numeric font-medium">Workspaces in use</th>
            <th scope="col" className="admin-numeric font-medium">Connected</th>
            <th scope="col" className="admin-numeric font-medium">Need reconnect</th>
            <th scope="col" className="admin-numeric font-medium">Setup / other</th>
            <th scope="col" className="admin-numeric font-medium">Total connections</th>
            <th scope="col" className="admin-numeric font-medium">Configured workspaces</th>
            <th scope="col" className="font-medium">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {rows.map(row => <tr key={row.sourceType}>
            <td className="font-medium text-gray-900"><span className="block break-words">{row.label}</span></td>
            <td className="admin-numeric font-semibold">{formatCount(row.workspaceCount)}</td>
            <td className="admin-numeric">{formatCount(row.connected)}</td>
            <td className={`admin-numeric ${row.reconnect > 0 ? "font-medium text-amber-700" : "text-gray-500"}`}>{summary.reconnectCountsAvailable ? formatCount(row.reconnect) : "N/A"}</td>
            <td className="admin-numeric text-gray-500">{formatCount(row.other)}</td>
            <td className="admin-numeric">{formatCount(row.total)}</td>
            <td className="admin-numeric">{formatCount(row.configuredWorkspaceCount)}</td>
            <td>
              <button type="button" aria-label={`View ${row.label} workspaces`} onClick={() => onViewWorkspaces(row.sourceType, row.label, row.workspaceCount > 0)} className="inline-flex min-h-8 items-center gap-1.5 rounded border border-gray-300 bg-white px-2 text-xs font-medium text-gray-700 hover:bg-gray-50">
                <Users size={14} aria-hidden="true" />Workspaces
              </button>
            </td>
          </tr>)}
        </tbody>
      </table>
    </div> : <p className="px-5 py-4 text-sm text-gray-500">{summary.rows.length ? "No connectors match this search." : "No saved connections yet."}</p>}
  </section>
}
