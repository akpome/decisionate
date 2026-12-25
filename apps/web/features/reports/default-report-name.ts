const draftIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const generatedWeeklyNamePattern = /^(?:Weekly )*Report \([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\)$/i

export function weeklyReportName(name?: string | null) {
  return !name?.trim() || generatedWeeklyNamePattern.test(name.trim()) ? "Weekly Business Report" : name
}

export function defaultReportName(identity: string = crypto.randomUUID()) {
  return `Performance Insights Report (${identity})`
}

export function isDefaultReportName(name: string) {
  // Older saved analyses used the same draft ID without the tool name.
  const identity = /^(?:Performance Insights )?Report \((.+)\)$/.exec(name)?.[1]
  return identity !== undefined && draftIdPattern.test(identity)
}

export function reportDraftName(newReportPath?: string) {
  const url = new URL(newReportPath ?? window.location.href, window.location.href)
  const existing = url.searchParams.get("draft")
  const identity = existing && draftIdPattern.test(existing) ? existing.toLowerCase() : crypto.randomUUID()
  if (existing !== identity) {
    url.searchParams.set("draft", identity)
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`)
  }
  return defaultReportName(identity)
}
