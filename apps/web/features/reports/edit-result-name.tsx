"use client"

import { useState } from "react"
import { Pencil, Save } from "lucide-react"

const command = "inline-flex min-h-9 items-center gap-2 rounded-md border border-gray-300 bg-white px-3 py-2 text-sm disabled:opacity-50"

/** Name-only editing for previews and saved results; callers own persistence. */
export function EditResultName({ name, disabled, onSave, label = "Report name" }: {
  name: string; disabled?: boolean; label?: string; onSave: (name: string) => Promise<void> | void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  if (draft === null) return <button type="button" className={command + " print:hidden"} disabled={disabled}
    onClick={() => { setDraft(name); setError("") }}><Pencil size={15} />Edit name</button>
  return <form className="flex min-w-0 flex-wrap items-end gap-2 print:hidden" onSubmit={async event => {
    event.preventDefault()
    const next = draft.trim()
    if (saving || disabled || !next || next === name) return
    setSaving(true); setError("")
    try { await onSave(next); setDraft(null) }
    catch (failure) { setError(failure instanceof Error ? failure.message : "The name could not be updated.") }
    finally { setSaving(false) }
  }}>
    <label className="block min-w-0 flex-1 text-xs text-gray-600">{label}<input autoFocus required maxLength={120}
      className="mt-1 min-h-9 w-full min-w-0 rounded-md border border-gray-300 bg-white px-3 text-sm"
      value={draft} onChange={event => setDraft(event.target.value)} disabled={disabled || saving} /></label>
    <button type="submit" className={command} disabled={disabled || saving || !draft.trim() || draft.trim() === name}><Save size={15} />Save name</button>
    <button type="button" className={command} disabled={saving} onClick={() => { setDraft(null); setError("") }}>Cancel</button>
    {error && <p role="alert" className="basis-full break-words text-sm text-red-800">{error}</p>}
  </form>
}
