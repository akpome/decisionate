import { parse, unparse } from "papaparse"

const dayMs = 86_400_000
const weekMs = 7 * dayMs

function dateOnly(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("Invalid practice date")
  const timestamp = Date.parse(value + "T00:00:00Z")
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== value) {
    throw new Error("Invalid practice date")
  }
  return timestamp
}

export function refreshPracticeDates(csv: string, mondayAnchor: string, now: Date) {
  const anchor = dateOnly(mondayAnchor)
  const today = dateOnly(now.toISOString().slice(0, 10))
  const monday = today - ((now.getUTCDay() + 6) % 7) * dayMs
  const shift = monday - anchor
  if (shift % weekMs !== 0) throw new Error("Invalid practice week")
  const parsed = parse<string[]>(csv, { delimiter: ",", skipEmptyLines: true })
  const [header, ...rows] = parsed.data
  const dateIndex = header?.indexOf("date") ?? -1
  if (parsed.errors.length || dateIndex < 0 || !rows.length || rows.some(row => row.length !== header.length)) {
    throw new Error("Invalid practice sample")
  }
  return unparse([header, ...rows.map(row => row.map((value, column) =>
    column === dateIndex ? new Date(dateOnly(value) + shift).toISOString().slice(0, 10) : value,
  ))])
}
