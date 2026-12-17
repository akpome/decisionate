import type { DatasetMergeValuePair } from "@/lib/api"

export type MergeValueDraft = { left?: string; right?: string; name?: string }
export const maxMappedValueNameLength = 200

function suggestedName(left: string, right: string) {
  const first = left.trim(), second = right.trim()
  const budget = maxMappedValueNameLength - 1
  if (first.length + second.length <= budget) return `${first}_${second}`
  // Keep both source values in long labels without splitting a surrogate pair.
  const prefix = first.slice(0, Math.max(Math.floor(budget / 2), budget - second.length)).replace(/[\uD800-\uDBFF]$/, "")
  return `${prefix}_${second.slice(0, budget - prefix.length).replace(/[\uD800-\uDBFF]$/, "")}`
}

export function resolveMergeValueDraft(entries: DatasetMergeValuePair[], draft?: MergeValueDraft) {
  const { left, right, name } = draft ?? {}
  if (left === undefined || right === undefined) return {
    entries, active: left !== undefined || right !== undefined, complete: false, existing: -1, suggested: "", conflict: false, tooLong: false,
  }
  const existing = entries.findIndex(entry => entry.left_value === left && entry.right_value === right)
  const suggested = suggestedName(left, right)
  const output_value = name?.trim() || suggested
  const conflict = entries.some((entry, index) => index !== existing && entry.output_value !== output_value &&
    (entry.left_value === left || entry.right_value === right))
  const tooLong = left.length > 1000 || right.length > 1000
  if (conflict || tooLong) return { entries, active: true, complete: false, existing, suggested, conflict, tooLong }
  const entry = { left_value: left, right_value: right, output_value }
  return {
    entries: existing === -1 ? [...entries, entry] : entries.map((previous, index) => index === existing ? entry : previous),
    active: true, complete: true, existing, suggested, conflict, tooLong,
  }
}
