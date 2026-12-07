import { useCallback, useState } from "react"
import type { DecisionRecord } from "@/lib/api"

/**
 * Decision sections save independently. Keep a baseline beside each draft so a
 * save in another section cannot discard unsaved input here. Only accept() may
 * advance the baseline, using the record returned by the API (not the request).
 * Pass a module-level mapper: accept stays stable across keystrokes so the
 * decision loader can depend on it without re-fetching on focus or input.
 */
export function useDecisionSection<T extends object>(read: (record?: DecisionRecord) => T) {
  const [state, setState] = useState(() => {
    const saved = read()
    return { saved, draft: saved }
  })
  const accept = useCallback((record: DecisionRecord) => {
    const saved = read(record)
    setState({ saved, draft: saved })
  }, [read])
  function edit<K extends keyof T>(field: K, value: T[K]) {
    setState(previous => ({ ...previous, draft: { ...previous.draft, [field]: value } }))
  }
  return { ...state, edit, accept }
}
