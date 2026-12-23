"use client"

import { useMemo } from "react"
import type { WeeklySettings } from "./weekly-settings"

// Older browser registries can return aliases unavailable in the server's tzdata.
const modernZones: Record<string, string> = {
  "Africa/Asmera": "Africa/Asmara",
  "America/Buenos_Aires": "America/Argentina/Buenos_Aires",
  "America/Catamarca": "America/Argentina/Catamarca",
  "America/Cordoba": "America/Argentina/Cordoba",
  "America/Godthab": "America/Nuuk",
  "America/Indianapolis": "America/Indiana/Indianapolis",
  "America/Jujuy": "America/Argentina/Jujuy",
  "America/Louisville": "America/Kentucky/Louisville",
  "America/Mendoza": "America/Argentina/Mendoza",
  "Asia/Calcutta": "Asia/Kolkata",
  "Asia/Katmandu": "Asia/Kathmandu",
  "Asia/Rangoon": "Asia/Yangon",
  "Asia/Saigon": "Asia/Ho_Chi_Minh",
  "Atlantic/Faeroe": "Atlantic/Faroe",
  "Europe/Kiev": "Europe/Kyiv",
  "Pacific/Enderbury": "Pacific/Kanton",
  "Pacific/Ponape": "Pacific/Pohnpei",
  "Pacific/Truk": "Pacific/Chuuk",
}

const commonZones = [
  "America/Halifax", "America/St_Johns", "America/Toronto", "America/New_York",
  "America/Winnipeg", "America/Chicago", "America/Regina", "America/Edmonton",
  "America/Denver", "America/Phoenix", "America/Vancouver", "America/Los_Angeles",
  "America/Whitehorse", "America/Anchorage", "Pacific/Honolulu", "America/Mexico_City",
  "America/Sao_Paulo", "Europe/London", "Europe/Paris", "Europe/Berlin", "Europe/Kyiv",
  "Africa/Lagos", "Africa/Johannesburg", "Africa/Cairo", "Asia/Dubai", "Asia/Kolkata",
  "Asia/Kathmandu", "Asia/Singapore", "Asia/Shanghai", "Asia/Tokyo", "Asia/Seoul",
  "Australia/Perth", "Australia/Darwin", "Australia/Adelaide", "Australia/Brisbane",
  "Australia/Sydney", "Pacific/Auckland", "Pacific/Chatham",
]
const fixedZones = Array.from({ length: 27 }, (_, i) => i - 12).filter(Boolean)
  .map(hours => `Etc/GMT${hours > 0 ? "-" : "+"}${Math.abs(hours)}`)
const regionNames: Record<string, string> = {
  Africa: "Africa", America: "Americas", Antarctica: "Antarctica", Arctic: "Arctic",
  Asia: "Asia", Atlantic: "Atlantic Ocean", Australia: "Australia",
  Europe: "Europe", Indian: "Indian Ocean", Pacific: "Pacific",
}

type ZoneOption = { value: string; label: string }
type ZoneGroup = { label: string; options: ZoneOption[] }

function zoneLabel(value: string): string | undefined {
  try {
    // Validate the ID in the browser too; its timezone rules calculate the preview dates.
    const formatter = new Intl.DateTimeFormat("en-CA", { timeZone: value, timeZoneName: "longGeneric" })
    if (value === "UTC") return "UTC"
    if (value === "America/Halifax") return "Atlantic Time (Halifax, AST/ADT)"
    if (value === "America/St_Johns") return "Newfoundland Time (St. John's)"
    // IANA's Etc/GMT identifiers use the opposite sign to their UTC offset.
    const offset = value.match(/^Etc\/GMT([+-])(\d+)$/)
    if (offset) return `UTC${offset[1] === "+" ? "-" : "+"}${offset[2].padStart(2, "0")}:00 (fixed)`
    const name = formatter.formatToParts(new Date()).find(part => part.type === "timeZoneName")?.value.replace(/\s*\([^)]*\)$/, "")
    const city = value.split("/").at(-1)!.replaceAll("_", " ")
    return name ? `${name} (${city})` : value.replaceAll("_", " ")
  } catch {
    return undefined
  }
}

export function timezoneGroups(available?: string[]): ZoneGroup[] {
  // Fall back to the browser registry during rolling deployments of the API.
  const fallback = [...(Intl.supportedValuesOf?.("timeZone") || []), ...commonZones, ...fixedZones, "UTC"]
  const allowed = new Set(available ?? fallback.map(zone => modernZones[zone] && zoneLabel(modernZones[zone]) ? modernZones[zone] : zone))
  const options = new Map<string, ZoneOption>()
  for (const zone of allowed) {
    const modern = modernZones[zone]
    const value = modern && allowed.has(modern) && zoneLabel(modern) ? modern : zone
    const label = zoneLabel(value)
    if (label && (value === "UTC" || value.startsWith("Etc/GMT") || regionNames[value.split("/")[0]])) {
      options.set(value, { value, label })
    }
  }
  const group = (label: string, values: string[]) => ({
    label, options: values.flatMap(value => {
      const option = options.get(value)
      if (!option) return []
      options.delete(value)
      return [option]
    }),
  })
  const groups = [group("Common time zones", ["UTC", ...commonZones])]
  for (const [region, label] of Object.entries(regionNames)) {
    groups.push(group(label, [...options.values()].filter(option => option.value.startsWith(region + "/"))
      .sort((a, b) => a.label.localeCompare(b.label)).map(option => option.value)))
  }
  groups.push(group("Fixed UTC offsets (no daylight saving)", fixedZones))
  return groups.filter(item => item.options.length > 0)
}

export function completedWeek(zone: string, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now)
  const part = (type: string) => Number(parts.find(item => item.type === type)?.value)
  const day = new Date(Date.UTC(part("year"), part("month") - 1, part("day")))
  day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7 - 1)
  const end = day.toISOString().slice(0, 10)
  day.setUTCDate(day.getUTCDate() - 6)
  return { start: day.toISOString().slice(0, 10), end }
}

export function WeeklyTimezone({ zone, onChange, settings }: {
  zone: string; onChange: (zone: string) => void; settings?: WeeklySettings | null
}) {
  const groups = useMemo(() => timezoneGroups(settings?.available_timezones), [settings?.available_timezones])
  const offered = groups.some(group => group.options.some(option => option.value === zone))
  // Retain existing settings even if an older browser cannot resolve a newer ID.
  let window = settings?.reporting_timezone === zone ? settings.window : undefined
  try { window = completedWeek(zone) } catch { /* Use the server's dates for the saved timezone. */ }
  return <div className="shrink-0 space-y-2 text-sm">
    <p className="font-medium">Last completed week</p><p>{window ? `${window.start} to ${window.end} / Monday-Sunday` : "Choose a supported reporting timezone."}</p>
    <label className="block text-xs text-gray-600">Reporting timezone<select className="mt-1 min-h-10 w-full min-w-0 rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-950" value={zone} onChange={event => onChange(event.target.value)}>
      {!offered && <option value={zone}>{zoneLabel(zone) ?? zone}</option>}
      {groups.map(group => <optgroup key={group.label} label={group.label}>{group.options.map(option =>
        <option key={option.value} value={option.value}>{option.label}</option>)}</optgroup>)}
    </select></label>
  </div>
}
