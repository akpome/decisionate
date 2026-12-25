"use client"

import { useState } from "react"
import { Save } from "lucide-react"
import { browserTimezone, TimezoneSelect } from "@/components/timezone-select"
import { saveRegionalSettings, type OrganizationWorkspaceRecord } from "@/lib/api"
import { currencyOptions, workspaceCurrency } from "@/lib/currency"

export function RegionalSettings({ userId, workspace }: { userId: string; workspace: OrganizationWorkspaceRecord }) {
  const [zone, setZone] = useState(() => workspace.workspace_timezone || browserTimezone())
  const [currency, setCurrency] = useState(workspace.default_currency || "")
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState("")
  const [error, setError] = useState("")
  const detected = workspaceCurrency({ country: workspace.country, workspace_timezone: zone })

  return <section id="regional-settings" className="space-y-4 border-y border-gray-200 py-5">
    <h2 className="text-lg font-semibold">Regional settings</h2>
    <fieldset disabled={saving} className="grid max-w-3xl gap-4 sm:grid-cols-2" onChange={() => { setMessage(""); setError("") }}>
      <div className="min-w-0">
        <TimezoneSelect label="Workspace time zone" zone={zone} onChange={setZone} />
        <p className="mt-2 text-xs text-gray-600">Weekly Reports and connection schedules use this time zone.</p>
      </div>
      <div className="min-w-0">
        <label className="block text-xs text-gray-600">Default currency
          <select className="mt-1 h-10 w-full rounded-md border border-gray-300 bg-white px-3 text-sm text-gray-950"
            value={currency} onChange={event => setCurrency(event.target.value)}>
            <option value="">{detected ? `Automatic (${detected})` : "Automatic"}</option>
            {currencyOptions(currency).map(code => <option key={code}>{code}</option>)}
          </select>
        </label>
        <p className="mt-2 text-xs text-gray-600">New analyses use the currency in your records first. Amounts are never converted.</p>
      </div>
    </fieldset>
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" disabled={saving} className="inline-flex items-center gap-2 rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
        onClick={async () => {
          setSaving(true); setError(""); setMessage("")
          try {
            await saveRegionalSettings(userId, workspace.owner_user_id, { workspace_timezone: zone, default_currency: currency || null })
            setMessage("Regional settings saved.")
          } catch (failure) {
            setError(failure instanceof Error ? failure.message : "Could not save regional settings.")
          } finally { setSaving(false) }
        }}><Save size={16} />{saving ? "Saving..." : "Save regional settings"}</button>
      {message && <p role="status" className="text-sm text-green-700">{message}</p>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
  </section>
}
