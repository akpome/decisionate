"use client"

import { useMemo, useState } from "react"
import { canadianLocations } from "./canadian-timezones"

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

type ZoneOption = { value: string; label: string; cityChoice?: string }
type ZoneGroup = { label: string; options: ZoneOption[] }
const choiceKey = (option: ZoneOption) => option.cityChoice ?? option.value

export function browserTimezone(available?: string[], fallback = "UTC"): string {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
    if (!zone) return fallback
    const modern = modernZones[zone]
    if (available) {
      if (modern && available.includes(modern)) return modern
      if (available.includes(zone)) return zone
      const regional = canadianLocations.find(location => location.zone === zone)?.fallback
      return regional && available.includes(regional) ? regional : fallback
    }
    // Older API versions may not send the timezone list.
    if (modern && zoneLabel(modern)) return modern
    return zone === "UTC" || fixedZones.includes(zone) || (regionNames[zone.split("/")[0]] && zoneLabel(zone))
      ? zone : fallback
  } catch {
    return fallback
  }
}

function zoneLabel(value: string): string | undefined {
  try {
    // Intl provides a recognizable display name when it knows this zone.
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
  const fallback = [...(Intl.supportedValuesOf?.("timeZone") || []), ...commonZones, ...fixedZones, "UTC",
    ...canadianLocations.map(location => location.fallback ?? location.zone)]
  const allowed = new Set(available ?? fallback.map(zone => modernZones[zone] && zoneLabel(modernZones[zone]) ? modernZones[zone] : zone))
  const options = new Map<string, ZoneOption>()
  for (const zone of allowed) {
    const modern = modernZones[zone]
    const value = modern && allowed.has(modern) ? modern : zone
    const label = zoneLabel(value) ?? (available ? value.replaceAll("_", " ") : undefined)
    if (label && (value === "UTC" || value.startsWith("Etc/GMT") || regionNames[value.split("/")[0]])) {
      options.set(value, { value, label })
    }
  }
  // Distinct city choices can share a zone. Their UI-only keys let the selected
  // city remain visible without sending non-IANA values to the API.
  const canada: ZoneOption[] = []
  const canadianZones = new Set<string>()
  for (const location of canadianLocations) {
    const value = options.has(location.zone) ? location.zone : location.fallback
    if (!value || !options.has(value)) continue
    for (const [province, cities] of location.cities) {
      for (const city of cities) {
        canada.push({ value, label: `${city}, ${province} - ${location.name}`,
          ...(canadianZones.has(value) ? { cityChoice: `canada:${province}:${city}` } : {}) })
        canadianZones.add(value)
      }
    }
  }
  for (const zone of canadianZones) options.delete(zone)
  const group = (label: string, values: string[]) => ({
    label, options: values.flatMap(value => {
      const option = options.get(value)
      if (!option) return []
      options.delete(value)
      return [option]
    }),
  })
  const groups = [group("UTC", ["UTC"]),
    { label: "Canada - cities", options: canada.sort((a, b) => a.label.localeCompare(b.label)) },
    group("Common time zones", commonZones)]
  for (const [region, label] of Object.entries(regionNames)) {
    groups.push(group(label, [...options.values()].filter(option => option.value.startsWith(region + "/"))
      .sort((a, b) => a.label.localeCompare(b.label)).map(option => option.value)))
  }
  groups.push(group("Fixed UTC offsets (no daylight saving)", fixedZones))
  return groups.filter(item => item.options.length > 0)
}

export function TimezoneSelect({ zone, onChange, available, label }: {
  zone: string; onChange: (zone: string) => void; available?: string[]; label: string
}) {
  const groups = useMemo(() => timezoneGroups(available), [available])
  const [city, setCity] = useState<{ zone: string; choice: string } | null>(null)
  const offered = groups.some(group => group.options.some(option => option.value === zone))
  const selected = city?.zone === zone && groups.some(group => group.options.some(option => choiceKey(option) === city.choice))
    ? city.choice : zone
  return <label className="block text-xs text-gray-600">{label}<select className="mt-1 min-h-10 w-full min-w-0 rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-950" value={selected} onChange={event => {
      const option = groups.flatMap(group => group.options).find(item => choiceKey(item) === event.target.value)
      if (!option) return
      setCity(option.cityChoice ? { zone: option.value, choice: option.cityChoice } : null)
      if (option.value !== zone) onChange(option.value)
    }}>
      {!offered && <option value={zone}>{zoneLabel(zone) ?? zone}</option>}
      {groups.map(group => <optgroup key={group.label} label={group.label}>{group.options.map(option =>
        <option key={choiceKey(option)} value={choiceKey(option)}>{option.label}</option>)}</optgroup>)}
    </select></label>
}
