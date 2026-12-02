function orderedJson(_key: string, value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return value
  }
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0
  ))
}

export function sameDashboardPreferences(a: unknown, b: unknown) {
  return JSON.stringify(a, orderedJson) === JSON.stringify(b, orderedJson)
}
